import type { Event, EventQuery, PrivacyScope } from '@lifeos/schemas';
import { isWithin, toDayKey, type DayKey } from '../util/time.js';

/**
 * Timeline assembly.
 *
 * The Timeline is a single chronological stream over every domain. Filtering
 * happens here rather than in each store adapter so the three backends cannot
 * drift apart in behaviour.
 */

export interface TimelineGroup {
  day: DayKey;
  label: string;
  events: Event[];
  sources: string[];
}

export function filterEvents(events: Event[], query: Partial<EventQuery> = {}): Event[] {
  const search = query.search?.trim().toLocaleLowerCase();
  return events.filter((event) => {
    if (
      !isWithin(event.occurredAt, {
        ...(query.from ? { from: query.from } : {}),
        ...(query.to ? { to: query.to } : {}),
      })
    ) {
      return false;
    }
    if (query.sources?.length && !query.sources.includes(event.source)) return false;
    if (query.eventTypes?.length && !query.eventTypes.includes(event.eventType)) return false;
    if (query.privacyScopes?.length && !query.privacyScopes.includes(event.privacyScope))
      return false;
    if (query.tags?.length && !query.tags.some((tag) => event.tags.includes(tag))) return false;
    if (search) {
      const haystack =
        `${event.title} ${event.description ?? ''} ${event.tags.join(' ')}`.toLocaleLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

export function sortEvents(events: Event[], direction: 'asc' | 'desc' = 'desc'): Event[] {
  const factor = direction === 'desc' ? -1 : 1;
  return [...events].sort((a, b) => (Date.parse(a.occurredAt) - Date.parse(b.occurredAt)) * factor);
}

export function groupByDay(events: Event[], locale = 'de-DE'): TimelineGroup[] {
  const groups = new Map<DayKey, Event[]>();
  for (const event of sortEvents(events, 'desc')) {
    const day = toDayKey(event.occurredAt);
    const bucket = groups.get(day);
    if (bucket) bucket.push(event);
    else groups.set(day, [event]);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, dayEvents]) => ({
      day,
      label: formatDayLabel(day, locale),
      events: dayEvents,
      sources: [...new Set(dayEvents.map((event) => event.source))].sort(),
    }));
}

export function formatDayLabel(day: DayKey, locale = 'de-DE'): string {
  const today = toDayKey(new Date());
  const yesterday = toDayKey(new Date(Date.now() - 86_400_000));
  if (day === today) return 'Heute';
  if (day === yesterday) return 'Gestern';
  const date = new Date(`${day}T12:00:00`);
  return date.toLocaleDateString(locale, {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export interface TimelineFacets {
  sources: Array<{ source: string; count: number }>;
  eventTypes: Array<{ eventType: string; count: number }>;
  privacyScopes: Array<{ scope: PrivacyScope; count: number }>;
}

/** Counts used by the timeline filter bar; computed from the unfiltered set. */
export function timelineFacets(events: Event[]): TimelineFacets {
  const bySource = new Map<string, number>();
  const byType = new Map<string, number>();
  const byScope = new Map<PrivacyScope, number>();
  for (const event of events) {
    bySource.set(event.source, (bySource.get(event.source) ?? 0) + 1);
    byType.set(event.eventType, (byType.get(event.eventType) ?? 0) + 1);
    byScope.set(event.privacyScope, (byScope.get(event.privacyScope) ?? 0) + 1);
  }
  const desc = <T>(entries: Array<[T, number]>) => entries.sort((a, b) => b[1] - a[1]);
  return {
    sources: desc([...bySource.entries()]).map(([source, count]) => ({ source, count })),
    eventTypes: desc([...byType.entries()]).map(([eventType, count]) => ({ eventType, count })),
    privacyScopes: desc([...byScope.entries()]).map(([scope, count]) => ({ scope, count })),
  };
}
