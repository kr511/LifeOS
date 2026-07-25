import { Badge, Button, cn, StatusDot, Tooltip, TooltipProvider } from '@lifeos/ui';
import { CloudOff, Cloud, HardDrive, Menu, Moon, Plus, Search, Sun, X } from 'lucide-react';
import * as React from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { MOBILE_NAV, NAV_GROUP_LABELS, NAV_ITEMS, type NavItem } from '../app/navigation.js';
import { useIsMobile, useOnlineStatus } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';
import { CommandPalette } from './command-palette.js';
import { QuickAddDialog } from './quick-add-dialog.js';

/**
 * Application shell.
 *
 * Desktop gets a persistent sidebar, mobile gets a five-slot bottom bar with a
 * central quick-add. Both share the same header, which carries the two status
 * signals that must never be hidden: where data lives (local vs. cloud) and
 * whether anything is currently broken.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [quickAddOpen, setQuickAddOpen] = React.useState(false);
  const location = useLocation();

  React.useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  return (
    <TooltipProvider delayDuration={300}>
      <a
        href="#main"
        className="sr-only-focusable fixed left-3 top-3 z-[60] rounded-lg bg-[var(--color-primary)] px-3 py-2 text-sm text-[var(--color-primary-foreground)]"
      >
        Zum Inhalt springen
      </a>

      <div className="flex min-h-dvh">
        {!isMobile ? <Sidebar /> : null}

        {isMobile && sidebarOpen ? (
          <div className="fixed inset-0 z-40 flex">
            <button
              type="button"
              aria-label="Menü schließen"
              className="absolute inset-0 bg-black/40"
              onClick={() => setSidebarOpen(false)}
            />
            <div className="relative z-10 h-full">
              <Sidebar onClose={() => setSidebarOpen(false)} />
            </div>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            onOpenMenu={() => setSidebarOpen(true)}
            onOpenPalette={() => setPaletteOpen(true)}
            showMenuButton={isMobile}
          />

          <main
            id="main"
            className={cn(
              'flex-1 px-4 pb-24 pt-4 md:px-6 md:pb-8',
              'mx-auto w-full max-w-[1600px]',
            )}
          >
            {children}
          </main>

          {isMobile ? <MobileNav onQuickAdd={() => setQuickAddOpen(true)} /> : null}
        </div>
      </div>

      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <QuickAddDialog open={quickAddOpen} onOpenChange={setQuickAddOpen} />
    </TooltipProvider>
  );
}

/* -------------------------------------------------------------------------- */
/* Sidebar                                                                     */
/* -------------------------------------------------------------------------- */

function Sidebar({ onClose }: { onClose?: () => void }) {
  const { settings, connectorAccounts } = useLifeOs();
  const failing = connectorAccounts.filter(
    (account) => account.status === 'error' || account.status === 'expired',
  ).length;

  const groups = Object.keys(NAV_GROUP_LABELS) as Array<NavItem['group']>;

  return (
    <aside className="glass sticky top-0 flex h-dvh w-60 shrink-0 flex-col gap-1 overflow-y-auto rounded-none border-y-0 border-l-0 p-3">
      <div className="mb-2 flex items-center justify-between px-2 py-2">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="grid size-7 place-items-center rounded-lg bg-[var(--color-primary)] text-sm font-bold text-[var(--color-primary-foreground)]"
          >
            L
          </span>
          <span className="text-sm font-semibold tracking-tight">LifeOS</span>
        </div>
        {onClose ? (
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Menü schließen">
            <X />
          </Button>
        ) : null}
      </div>

      {settings.demoMode ? (
        <Badge tone="warning" className="mx-2 mb-2 justify-center">
          Demo-Modus aktiv
        </Badge>
      ) : null}

      <nav className="flex flex-col gap-4" aria-label="Hauptnavigation">
        {groups.map((group) => (
          <div key={group}>
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
              {NAV_GROUP_LABELS[group]}
            </p>
            <ul className="flex flex-col gap-0.5">
              {NAV_ITEMS.filter((item) => item.group === group).map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors',
                        isActive
                          ? 'bg-[var(--color-accent)] font-medium text-[var(--color-accent-foreground)]'
                          : 'text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]',
                      )
                    }
                  >
                    <item.icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.to === '/integrations' && failing > 0 ? (
                      <span className="ml-auto flex items-center gap-1 text-[10px] text-[var(--color-danger)]">
                        <StatusDot tone="danger" />
                        {failing}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="mt-auto px-2 pt-4">
        <StorageIndicator />
      </div>
    </aside>
  );
}

/* -------------------------------------------------------------------------- */
/* Header                                                                      */
/* -------------------------------------------------------------------------- */

function Header({
  onOpenMenu,
  onOpenPalette,
  showMenuButton,
}: {
  onOpenMenu: () => void;
  onOpenPalette: () => void;
  showMenuButton: boolean;
}) {
  const { settings, updateSettings } = useLifeOs();
  const navigate = useNavigate();
  const online = useOnlineStatus();

  const nextTheme = settings.theme === 'dark' ? 'light' : 'dark';

  return (
    <header className="glass glass-subtle sticky top-0 z-30 flex items-center gap-2 rounded-none border-x-0 border-t-0 px-4 py-2.5 md:px-6">
      {showMenuButton ? (
        <Button variant="ghost" size="icon-sm" onClick={onOpenMenu} aria-label="Menü öffnen">
          <Menu />
        </Button>
      ) : null}

      <button
        type="button"
        onClick={onOpenPalette}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3 py-1.5 text-left text-sm text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-muted)] md:max-w-md"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Suchen oder Befehl …</span>
        <kbd className="ml-auto hidden rounded border border-[var(--color-border)] px-1 font-mono text-[10px] md:inline">
          Strg K
        </kbd>
      </button>

      <div className="ml-auto flex items-center gap-1">
        <Tooltip content={online ? 'Online' : 'Offline — lokale Daten bleiben verfügbar'}>
          <span className="hidden items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--color-muted-foreground)] sm:flex">
            <StatusDot tone={online ? 'success' : 'warning'} />
            {online ? 'Online' : 'Offline'}
          </span>
        </Tooltip>

        <Tooltip content={`Zu ${nextTheme === 'dark' ? 'dunklem' : 'hellem'} Design wechseln`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Design wechseln"
            onClick={() => void updateSettings({ theme: nextTheme })}
          >
            {settings.theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </Tooltip>

        <Button
          variant="primary"
          size="sm"
          className="hidden md:inline-flex"
          onClick={() => navigate('/tasks?new=1')}
        >
          <Plus />
          Aufgabe
        </Button>
      </div>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/* Storage indicator                                                           */
/* -------------------------------------------------------------------------- */

function StorageIndicator() {
  const { store, isDesktop, cloudAvailable, settings } = useLifeOs();
  const syncing = cloudAvailable && settings.privacy.cloudSyncEnabled;

  const storeLabel =
    store.kind === 'sqlite'
      ? 'SQLite (lokal)'
      : store.kind === 'indexeddb'
        ? 'IndexedDB (lokal)'
        : 'Flüchtig';

  return (
    <div className="rounded-xl border border-[var(--color-border)] p-2.5 text-[11px] text-[var(--color-muted-foreground)]">
      <p className="mb-1 flex items-center gap-1.5 font-medium text-[var(--color-foreground)]">
        <HardDrive className="size-3.5" aria-hidden="true" />
        {isDesktop ? 'Desktop-App' : 'Web / PWA'}
      </p>
      <p>Speicher: {storeLabel}</p>
      <p className="mt-1 flex items-center gap-1.5">
        {syncing ? <Cloud className="size-3.5" /> : <CloudOff className="size-3.5" />}
        {syncing ? 'Cloud-Sync aktiv' : 'Nur lokal'}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Mobile navigation                                                           */
/* -------------------------------------------------------------------------- */

function MobileNav({ onQuickAdd }: { onQuickAdd: () => void }) {
  return (
    <nav
      className="glass fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around rounded-none border-x-0 border-b-0 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5"
      aria-label="Hauptnavigation"
    >
      {MOBILE_NAV.map((item) =>
        item.kind === 'action' ? (
          <button
            key="quick-add"
            type="button"
            onClick={onQuickAdd}
            className="flex flex-col items-center gap-0.5 px-3 py-1"
            aria-label="Schnell hinzufügen"
          >
            <span className="grid size-9 place-items-center rounded-full bg-[var(--color-primary)] text-[var(--color-primary-foreground)] shadow-lg">
              <Plus className="size-5" aria-hidden="true" />
            </span>
            <span className="text-[10px] text-[var(--color-muted-foreground)]">{item.label}</span>
          </button>
        ) : (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cn(
                'flex min-w-14 flex-col items-center gap-0.5 rounded-lg px-2 py-1.5 text-[10px] transition-colors',
                isActive ? 'text-[var(--color-primary)]' : 'text-[var(--color-muted-foreground)]',
              )
            }
          >
            <item.icon className="size-5" aria-hidden="true" />
            {item.label}
          </NavLink>
        ),
      )}
    </nav>
  );
}
