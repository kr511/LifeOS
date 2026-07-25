import type { EventType, PrivacyScope } from '@lifeos/schemas';
import { filterEvents, formatDuration, groupByDay, timelineFacets } from '@lifeos/core';
import { Badge, Button, EmptyState, GlassPanel, PrivacyBadge, cn } from '@lifeos/ui';
import { Clock, Filter } from 'lucide-react';
import * as React from 'react';
import { formatTime, sourceLabel } from '../lib/format.js';
import { useCollection } from '../lib/hooks.js';

/**
 * Timeline.
 *
 * One chronological stream over every domain. Filters are computed from the
 * data actually present, so the bar never offers a source that would return
 * nothing.
 */
export function TimelineRoute() {
  const events = useCollection('events', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 2000,
  });

  const [sources, setSources] = React.useState<string[]>([]);
  const [types, setTypes] = React.useState<EventType[]>([]);
  const [scopes, setScopes] = React.useState<PrivacyScope[]>([]);
  const [query, setQuery] = React.useState('');

  const all = React.useMemo(() => events.data ?? [], [events.data]);
  const facets = React.useMemo(() => timelineFacets(all), [all]);

  const filtered = React.useMemo(
    () =>
      filterEvents(all, {
        ...(sources.length ? { sources } : {}),
        ...(types.length ? { eventTypes: types } : {}),
        ...(scopes.length ? { privacyScopes: scopes } : {}),
        ...(query ? { search: query } : {}),
      }),
    [all, sources, types, scopes, query],
  );

  const groups = React.useMemo(() => groupByDay(filtered), [filtered]);

  const toggle = <T,>(list: T[], value: T, setter: (next: T[]) => void) => {
    setter(list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]);
  };

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Timeline</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            {filtered.length} von {all.length} Ereignissen
          </p>
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Ereignisse durchsuchen …"
          aria-label="Ereignisse durchsuchen"
          className="h-9 w-full max-w-xs rounded-xl border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-sm"
        />
      </header>

      <GlassPanel className="space-y-3 p-3">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
          <Filter className="size-3" /> Filter
        </p>

        <FilterRow label="Quelle">
          {facets.sources.map((facet) => (
            <FilterChip
              key={facet.source}
              active={sources.includes(facet.source)}
              onClick={() => toggle(sources, facet.source, setSources)}
            >
              {sourceLabel(facet.source)} <span className="opacity-60">{facet.count}</span>
            </FilterChip>
          ))}
        </FilterRow>

        <FilterRow label="Typ">
          {facets.eventTypes.slice(0, 12).map((facet) => (
            <FilterChip
              key={facet.eventType}
              active={types.includes(facet.eventType as EventType)}
              onClick={() => toggle(types, facet.eventType as EventType, setTypes)}
            >
              {facet.eventType} <span className="opacity-60">{facet.count}</span>
            </FilterChip>
          ))}
        </FilterRow>

        <FilterRow label="Datenschutz">
          {facets.privacyScopes.map((facet) => (
            <FilterChip
              key={facet.scope}
              active={scopes.includes(facet.scope)}
              onClick={() => toggle(scopes, facet.scope, setScopes)}
            >
              <PrivacyBadge scope={facet.scope} showLabel />
              <span className="opacity-60">{facet.count}</span>
            </FilterChip>
          ))}
        </FilterRow>

        {sources.length + types.length + scopes.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSources([]);
              setTypes([]);
              setScopes([]);
            }}
          >
            Filter zurücksetzen
          </Button>
        ) : null}
      </GlassPanel>

      {groups.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<Clock className="size-5" />}
            title="Keine Ereignisse"
            description="Verbinde eine Quelle oder lade Demo-Daten, um die Timeline zu füllen."
          />
        </GlassPanel>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.day}>
              <div className="sticky top-14 z-10 mb-2 flex items-center gap-2 bg-[var(--color-background)]/80 py-1 backdrop-blur">
                <h2 className="text-sm font-semibold">{group.label}</h2>
                <span className="text-[11px] text-[var(--color-muted-foreground)]">
                  {group.events.length} Ereignisse · {group.sources.map(sourceLabel).join(', ')}
                </span>
              </div>

              <ol className="relative space-y-1.5 border-l border-[var(--color-border)] pl-4">
                {group.events.map((event) => (
                  <li key={event.id} className="relative">
                    <span
                      className="absolute -left-[1.35rem] top-2 size-2 rounded-full bg-[var(--color-primary)]"
                      aria-hidden="true"
                    />
                    <GlassPanel
                      intensity="subtle"
                      className="flex flex-wrap items-baseline gap-x-2 gap-y-1 p-2.5"
                    >
                      <span className="font-mono text-[11px] text-[var(--color-muted-foreground)]">
                        {formatTime(event.occurredAt)}
                      </span>
                      <span className="text-sm font-medium">{event.title}</span>
                      {event.durationSeconds ? (
                        <span className="text-[11px] text-[var(--color-muted-foreground)]">
                          {formatDuration(event.durationSeconds)}
                        </span>
                      ) : null}
                      <span className="ml-auto flex items-center gap-1.5">
                        <Badge tone="outline">{sourceLabel(event.source)}</Badge>
                        <PrivacyBadge
                          scope={event.privacyScope}
                          flags={event.privacyFlags}
                          showLabel={false}
                        />
                      </span>
                      {event.description ? (
                        <p className="w-full truncate text-[11px] text-[var(--color-muted-foreground)]">
                          {event.description}
                        </p>
                      ) : null}
                    </GlassPanel>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-20 shrink-0 text-[11px] text-[var(--color-muted-foreground)]">
        {label}
      </span>
      {children}
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors',
        active
          ? 'border-transparent bg-[var(--color-primary)] text-[var(--color-primary-foreground)]'
          : 'border-[var(--color-border)] text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)]',
      )}
    >
      {children}
    </button>
  );
}
