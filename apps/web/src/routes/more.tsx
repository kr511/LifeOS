import { GlassPanel } from '@lifeos/ui';
import { Link } from 'react-router-dom';
import { NAV_GROUP_LABELS, NAV_ITEMS, type NavItem } from '../app/navigation.js';

/** Mobile "Mehr" screen: everything that does not fit in the bottom bar. */
export function MoreRoute() {
  const groups = Object.keys(NAV_GROUP_LABELS) as Array<NavItem['group']>;

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Mehr</h1>
      </header>

      {groups.map((group) => (
        <section key={group}>
          <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
            {NAV_GROUP_LABELS[group]}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {NAV_ITEMS.filter((item) => item.group === group).map((item) => (
              <Link key={item.to} to={item.to}>
                <GlassPanel className="flex items-center gap-2.5 p-3 text-sm">
                  <item.icon className="size-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </GlassPanel>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
