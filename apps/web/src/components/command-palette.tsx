import type { SearchResult } from '@lifeos/schemas';
import { PrivacyBadge } from '@lifeos/ui';
import { Command } from 'cmdk';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { NAV_ITEMS } from '../app/navigation.js';
import { formatRelative, sourceLabel, splitHighlights } from '../lib/format.js';
import { useDebouncedValue } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Command palette.
 *
 * One box for both navigation and global search. Search runs against the
 * local index only, so it works offline and never leaks a query to a server.
 */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const { search, searchVersion, platform, enableDemoMode, refreshSearch, settings } = useLifeOs();
  const [query, setQuery] = React.useState('');
  const debounced = useDebouncedValue(query, 120);

  React.useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [onOpenChange, open]);

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const results = React.useMemo<SearchResult[]>(() => {
    if (!debounced.trim()) return [];
    // searchVersion changes whenever the index is rebuilt; it keeps this memo
    // honest without exposing the index as reactive state.
    void searchVersion;
    return search.search({ query: debounced, limit: 8, privacyScopes: undefined as never }).results;
  }, [debounced, search, searchVersion]);

  const commands = React.useMemo(
    () => [
      {
        id: 'refresh-index',
        label: 'Suchindex neu aufbauen',
        run: () => void refreshSearch(),
      },
      {
        id: 'demo',
        label: settings.demoMode ? 'Demo-Daten sind aktiv' : 'Demo-Daten laden',
        run: () => void enableDemoMode(),
        disabled: settings.demoMode,
      },
      {
        id: 'privacy',
        label: 'Datenschutz-Center öffnen',
        run: () => navigate('/privacy'),
      },
    ],
    [enableDemoMode, navigate, refreshSearch, settings.demoMode],
  );

  const close = () => onOpenChange(false);

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Befehle und Suche"
      className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]"
      shouldFilter={false}
    >
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={close}
        role="presentation"
      />
      <div className="glass glass-strong relative z-10 w-full max-w-xl overflow-hidden rounded-2xl shadow-2xl">
        <Command.Input
          value={query}
          onValueChange={setQuery}
          autoFocus
          placeholder="Suchen in Notizen, Aufgaben, Terminen, Code …"
          className="w-full border-b border-[var(--color-border)] bg-transparent px-4 py-3.5 text-sm outline-none placeholder:text-[var(--color-muted-foreground)]"
        />

        <Command.List className="max-h-[52vh] overflow-y-auto p-2">
          <Command.Empty className="px-3 py-6 text-center text-xs text-[var(--color-muted-foreground)]">
            {debounced.trim()
              ? 'Keine Treffer im lokalen Index.'
              : 'Tippe, um zu suchen — oder wähle einen Bereich.'}
          </Command.Empty>

          {results.length > 0 ? (
            <Command.Group
              heading="Ergebnisse"
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-[var(--color-muted-foreground)]"
            >
              {results.map((result) => (
                <Command.Item
                  key={result.id}
                  value={result.id}
                  onSelect={() => {
                    const action = result.actions[0];
                    if (action?.kind === 'navigate') navigate(action.target);
                    else if (action?.kind === 'open-external')
                      void platform.openExternal(action.target);
                    close();
                  }}
                  className="flex cursor-pointer flex-col gap-0.5 rounded-xl px-3 py-2 data-[selected=true]:bg-[var(--color-muted)]"
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{result.title}</span>
                    <PrivacyBadge scope={result.privacyScope} showLabel={false} />
                  </div>
                  <span className="truncate text-xs text-[var(--color-muted-foreground)]">
                    {splitHighlights(result.snippet, result.highlights).map((part, index) =>
                      part.highlighted ? (
                        <mark
                          key={index}
                          className="rounded bg-[var(--color-accent)] px-0.5 text-[var(--color-accent-foreground)]"
                        >
                          {part.text}
                        </mark>
                      ) : (
                        <React.Fragment key={index}>{part.text}</React.Fragment>
                      ),
                    )}
                  </span>
                  <span className="text-[10px] text-[var(--color-muted-foreground)]">
                    {sourceLabel(result.source)} · {result.entity}
                    {result.occurredAt ? ` · ${formatRelative(result.occurredAt)}` : ''}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          ) : null}

          {!debounced.trim() ? (
            <>
              <Command.Group
                heading="Navigation"
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-[var(--color-muted-foreground)]"
              >
                {NAV_ITEMS.map((item) => (
                  <Command.Item
                    key={item.to}
                    value={item.label}
                    onSelect={() => {
                      navigate(item.to);
                      close();
                    }}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm data-[selected=true]:bg-[var(--color-muted)]"
                  >
                    <item.icon className="size-4" aria-hidden="true" />
                    {item.label}
                  </Command.Item>
                ))}
              </Command.Group>

              <Command.Group
                heading="Befehle"
                className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-[var(--color-muted-foreground)]"
              >
                {commands.map((command) => (
                  <Command.Item
                    key={command.id}
                    value={command.label}
                    disabled={command.disabled}
                    onSelect={() => {
                      command.run();
                      close();
                    }}
                    className="cursor-pointer rounded-xl px-3 py-2 text-sm data-[selected=true]:bg-[var(--color-muted)] data-[disabled=true]:opacity-50"
                  >
                    {command.label}
                  </Command.Item>
                ))}
              </Command.Group>
            </>
          ) : null}
        </Command.List>

        <div className="flex items-center justify-between border-t border-[var(--color-border)] px-3 py-2 text-[10px] text-[var(--color-muted-foreground)]">
          <span>Suche läuft vollständig lokal.</span>
          <span>Esc zum Schließen</span>
        </div>
      </div>
    </Command.Dialog>
  );
}
