import { describe, expect, it } from 'vitest';
import type { CalendarEvent, MetricSample, Task } from '@lifeos/schemas';
import { bucketTasks, isOverdue, rankTasks, taskStats, topPriority } from './tasks.js';
import { aggregateDaily, dailyValue, series, trend } from './metrics.js';
import { buildDayAgenda, findConflicts, findFreeSlots, suggestsTask } from './calendar.js';
import { filterEvents, groupByDay, timelineFacets } from './timeline.js';
import {
  defaultWidgetLayout,
  moveWidget,
  reconcileWidgetLayout,
  setWidgetVisibility,
  widgetsWithoutData,
} from './dashboard.js';
import { buildDailySummary, renderDailyNote } from './summary.js';
import { rangeOfDays, toDayKey } from '../util/time.js';

const NOW = new Date('2026-03-10T12:00:00');

function task(overrides: Partial<Task>): Task {
  return {
    id: Math.random().toString(36).slice(2),
    userId: 'local',
    source: 'lifeos',
    sourceAccountId: null,
    externalId: null,
    importedAt: null,
    lastSyncedAt: null,
    rawPayloadHash: null,
    title: 'Aufgabe',
    notes: null,
    status: 'todo',
    priority: 'none',
    dueAt: null,
    scheduledFor: null,
    completedAt: null,
    estimateMinutes: null,
    projectId: null,
    tags: [],
    originEntity: null,
    originEntityId: null,
    privacyScope: 'cloud-synced',
    metadata: {},
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-01T09:00:00.000Z',
    ...overrides,
  };
}

function calendarEvent(overrides: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: Math.random().toString(36).slice(2),
    userId: 'local',
    source: 'google-calendar',
    sourceAccountId: null,
    externalId: null,
    importedAt: null,
    lastSyncedAt: null,
    rawPayloadHash: null,
    calendarId: 'primary',
    calendarName: 'Primär',
    title: 'Termin',
    description: null,
    location: null,
    startsAt: '2026-03-10T09:00:00',
    endsAt: '2026-03-10T10:00:00',
    allDay: false,
    timeZone: 'Europe/Berlin',
    status: 'confirmed',
    busy: true,
    recurringEventId: null,
    attendees: [],
    conferenceUrl: null,
    htmlLink: null,
    writable: true,
    tags: [],
    privacyScope: 'cloud-synced',
    metadata: {},
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-01T09:00:00.000Z',
    ...overrides,
  };
}

function metric(
  metricType: MetricSample['metricType'],
  value: number,
  measuredAt: string,
): MetricSample {
  return {
    id: Math.random().toString(36).slice(2),
    userId: 'local',
    source: 'lifeos',
    sourceAccountId: null,
    externalId: null,
    importedAt: null,
    lastSyncedAt: null,
    rawPayloadHash: null,
    metricType,
    value,
    unit: 'x',
    measuredAt,
    confidence: 'measured',
    privacyScope: 'local-only',
    metadata: {},
    createdAt: measuredAt,
    updatedAt: measuredAt,
  };
}

describe('task ranking', () => {
  it('puts overdue work above everything else', () => {
    const tasks = [
      task({ title: 'Kritisch, nicht fällig', priority: 'critical' }),
      task({ title: 'Niedrig, überfällig', priority: 'low', dueAt: '2026-03-05T17:00:00' }),
    ];
    expect(topPriority(tasks, NOW)!.task.title).toBe('Niedrig, überfällig');
  });

  it('explains why a task ranks where it does', () => {
    const ranked = rankTasks(
      [task({ title: 'Wichtig', priority: 'high', dueAt: '2026-03-05T17:00:00' })],
      NOW,
    );
    expect(ranked[0]!.reasons).toContain('Priorität high');
    expect(ranked[0]!.reasons.some((reason) => reason.includes('überfällig'))).toBe(true);
  });

  it('penalises blocked tasks', () => {
    const blocked = rankTasks([task({ priority: 'high', status: 'blocked' })], NOW)[0]!;
    const open = rankTasks([task({ priority: 'high', status: 'todo' })], NOW)[0]!;
    expect(blocked.score).toBeLessThan(open.score);
  });

  it('excludes completed tasks from the ranking', () => {
    expect(rankTasks([task({ status: 'done' }), task({ status: 'cancelled' })], NOW)).toHaveLength(
      0,
    );
  });

  it('never marks a completed task overdue', () => {
    expect(isOverdue(task({ status: 'done', dueAt: '2020-01-01T00:00:00' }), NOW)).toBe(false);
  });

  it('buckets by urgency', () => {
    const buckets = bucketTasks(
      [
        task({ title: 'alt', dueAt: '2026-03-01T17:00:00' }),
        task({ title: 'heute', scheduledFor: toDayKey(NOW) }),
        task({ title: 'später', dueAt: '2026-04-01T17:00:00' }),
        task({ title: 'irgendwann' }),
        task({ title: 'fertig', status: 'done' }),
      ],
      NOW,
    );
    expect(buckets.overdue.map((t) => t.title)).toEqual(['alt']);
    expect(buckets.today.map((t) => t.title)).toEqual(['heute']);
    expect(buckets.upcoming.map((t) => t.title)).toEqual(['später']);
    expect(buckets.someday.map((t) => t.title)).toEqual(['irgendwann']);
    expect(buckets.done.map((t) => t.title)).toEqual(['fertig']);
  });

  it('counts stats consistently', () => {
    const stats = taskStats(
      [
        task({ dueAt: '2026-03-01T17:00:00' }),
        task({ status: 'done', completedAt: '2026-03-10T09:00:00' }),
      ],
      NOW,
    );
    expect(stats.open).toBe(1);
    expect(stats.overdue).toBe(1);
    expect(stats.completedToday).toBe(1);
  });
});

describe('metric aggregation', () => {
  it('sums accumulating metrics and takes the last reading for point-in-time ones', () => {
    const samples = [
      metric('calories', 500, '2026-03-10T08:00:00'),
      metric('calories', 700, '2026-03-10T13:00:00'),
      metric('body-weight-kg', 79.5, '2026-03-10T07:00:00'),
      metric('body-weight-kg', 79.1, '2026-03-10T20:00:00'),
    ];

    expect(dailyValue(samples, 'calories', NOW)).toBe(1200);
    // Summing two weight readings would be nonsense — the latest one wins.
    expect(dailyValue(samples, 'body-weight-kg', NOW)).toBe(79.1);
  });

  it('returns null when a metric has no sample for the day', () => {
    expect(dailyValue([], 'steps', NOW)).toBeNull();
  });

  it('groups into one point per day and metric', () => {
    const points = aggregateDaily([
      metric('steps', 3000, '2026-03-09T10:00:00'),
      metric('steps', 4000, '2026-03-09T18:00:00'),
      metric('steps', 5000, '2026-03-10T10:00:00'),
    ]);
    expect(points).toHaveLength(2);
    expect(points[0]!.total).toBe(7000);
    expect(points[0]!.count).toBe(2);
  });

  it('produces a gap-free series with nulls for missing days', () => {
    const points = series(
      [metric('steps', 5000, '2026-03-10T10:00:00')],
      'steps',
      rangeOfDays(3, NOW),
    );
    expect(points).toHaveLength(3);
    expect(points.filter((point) => point.value === null)).toHaveLength(2);
  });

  it('compares a window against the one before it', () => {
    const samples = [
      metric('steps', 10_000, '2026-03-09T10:00:00'),
      metric('steps', 5000, '2026-03-01T10:00:00'),
    ];
    const result = trend(samples, 'steps', 7, NOW);
    expect(result.direction).toBe('up');
    expect(result.changePercent).toBeCloseTo(100);
  });
});

describe('calendar', () => {
  const day = new Date('2026-03-10T00:00:00');

  it('finds gaps between busy blocks inside the working window', () => {
    const slots = findFreeSlots(
      [
        calendarEvent({ startsAt: '2026-03-10T09:00:00', endsAt: '2026-03-10T10:00:00' }),
        calendarEvent({ startsAt: '2026-03-10T14:00:00', endsAt: '2026-03-10T15:00:00' }),
      ],
      day,
    );
    expect(slots).toHaveLength(3);
    expect(slots[0]!.durationMinutes).toBe(60); // 08:00–09:00
    expect(slots[1]!.durationMinutes).toBe(240); // 10:00–14:00
  });

  it('ignores non-busy events when computing free time', () => {
    const slots = findFreeSlots(
      [
        calendarEvent({
          startsAt: '2026-03-10T09:00:00',
          endsAt: '2026-03-10T17:00:00',
          busy: false,
        }),
      ],
      day,
    );
    expect(slots).toHaveLength(1);
    expect(slots[0]!.durationMinutes).toBe(720);
  });

  it('detects overlapping appointments', () => {
    const conflicts = findConflicts([
      calendarEvent({ id: 'a', startsAt: '2026-03-10T09:00:00', endsAt: '2026-03-10T10:00:00' }),
      calendarEvent({ id: 'b', startsAt: '2026-03-10T09:30:00', endsAt: '2026-03-10T10:30:00' }),
      calendarEvent({ id: 'c', startsAt: '2026-03-10T11:00:00', endsAt: '2026-03-10T12:00:00' }),
    ]);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.overlapMinutes).toBe(30);
  });

  it('builds a day agenda with busy minutes and the next event', () => {
    const agenda = buildDayAgenda(
      [
        calendarEvent({
          title: 'Vormittag',
          startsAt: '2026-03-10T09:00:00',
          endsAt: '2026-03-10T10:00:00',
        }),
        calendarEvent({
          title: 'Nachmittag',
          startsAt: '2026-03-10T15:00:00',
          endsAt: '2026-03-10T16:00:00',
        }),
      ],
      day,
      NOW,
    );
    expect(agenda.busyMinutes).toBe(120);
    expect(agenda.nextEvent?.title).toBe('Nachmittag');
  });

  it('recognises appointments that read like preparation work', () => {
    expect(suggestsTask(calendarEvent({ title: 'Präsentation vorbereiten' }))).toBe(true);
    expect(suggestsTask(calendarEvent({ title: 'Mittagessen' }))).toBe(false);
    expect(suggestsTask(calendarEvent({ title: 'Deadline', allDay: true }))).toBe(false);
  });
});

describe('timeline', () => {
  const events = [
    {
      id: 'a',
      userId: 'local',
      source: 'github',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      eventType: 'commit' as const,
      title: 'feat: Suche',
      description: null,
      occurredAt: '2026-03-10T09:00:00',
      durationSeconds: null,
      tags: ['code'],
      privacyScope: 'cloud-synced' as const,
      privacyFlags: [],
      relatedEntity: null,
      relatedEntityId: null,
      metadata: {},
      createdAt: '2026-03-10T09:00:00',
      updatedAt: '2026-03-10T09:00:00',
    },
    {
      id: 'b',
      userId: 'local',
      source: 'obsidian',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      eventType: 'note-updated' as const,
      title: 'Notiz geändert',
      description: null,
      occurredAt: '2026-03-09T15:00:00',
      durationSeconds: null,
      tags: ['notiz'],
      privacyScope: 'local-only' as const,
      privacyFlags: [],
      relatedEntity: null,
      relatedEntityId: null,
      metadata: {},
      createdAt: '2026-03-09T15:00:00',
      updatedAt: '2026-03-09T15:00:00',
    },
  ];

  it('filters by source, type, scope and free text', () => {
    expect(filterEvents(events, { sources: ['github'] })).toHaveLength(1);
    expect(filterEvents(events, { eventTypes: ['note-updated'] })).toHaveLength(1);
    expect(filterEvents(events, { privacyScopes: ['local-only'] })).toHaveLength(1);
    expect(filterEvents(events, { search: 'suche' })).toHaveLength(1);
    expect(filterEvents(events, { tags: ['code'] })).toHaveLength(1);
  });

  it('groups newest day first', () => {
    const groups = groupByDay(events);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.day).toBe('2026-03-10');
    expect(groups[0]!.sources).toEqual(['github']);
  });

  it('counts facets for the filter bar', () => {
    const facets = timelineFacets(events);
    expect(facets.sources).toHaveLength(2);
    expect(facets.privacyScopes.map((entry) => entry.scope).sort()).toEqual([
      'cloud-synced',
      'local-only',
    ]);
  });
});

describe('dashboard layout', () => {
  it('creates a default layout with a stable order', () => {
    const layout = defaultWidgetLayout();
    const visible = layout.filter((widget) => widget.visible);
    expect(visible.length).toBeGreaterThan(5);
    expect(visible[0]!.id).toBe('today-agenda');
  });

  it('adds newly shipped widgets to a stored layout', () => {
    const stored = defaultWidgetLayout().slice(0, 3);
    const merged = reconcileWidgetLayout(stored);
    expect(merged.length).toBe(defaultWidgetLayout().length);
  });

  it('moves a widget and renumbers the rest', () => {
    const layout = defaultWidgetLayout();
    const moved = moveWidget(layout, 'open-tasks', 0);
    const visible = moved.filter((widget) => widget.visible).sort((a, b) => a.order - b.order);
    expect(visible[0]!.id).toBe('open-tasks');
    expect(visible.map((widget) => widget.order)).toEqual(visible.map((_, index) => index));
  });

  it('hides and shows widgets', () => {
    const hidden = setWidgetVisibility(defaultWidgetLayout(), 'today-agenda', false);
    expect(hidden.find((widget) => widget.id === 'today-agenda')!.visible).toBe(false);
  });

  it('reports widgets whose connectors are all missing', () => {
    const missing = widgetsWithoutData(defaultWidgetLayout(), []);
    expect(missing).toContain('today-agenda');
    // Widgets fed by LifeOS itself always have a data source.
    expect(missing).not.toContain('open-tasks');

    const withCalendar = widgetsWithoutData(defaultWidgetLayout(), ['google-calendar']);
    expect(withCalendar).not.toContain('today-agenda');
  });
});

describe('daily summary', () => {
  it('builds a rule-based summary with no AI involved', () => {
    const summary = buildDailySummary({
      date: NOW,
      events: [],
      tasks: [
        task({ status: 'done', completedAt: '2026-03-10T09:00:00' }),
        task({ dueAt: '2026-03-01T17:00:00' }),
      ],
      metrics: [metric('calories', 2100, '2026-03-10T12:00:00')],
      calendarEvents: [calendarEvent({})],
    });

    expect(summary.narrativeSource).toBe('rules');
    expect(summary.narrative).toBeNull();
    expect(summary.headline).toContain('1 Termin');
    expect(summary.metrics.calories).toBe(2100);
    expect(summary.privacyScope).toBe('local-only');
  });

  it('renders a daily note with frontmatter', () => {
    const summary = buildDailySummary({
      date: NOW,
      events: [],
      tasks: [],
      metrics: [],
      calendarEvents: [],
    });
    const note = renderDailyNote(summary, [{ time: '09:00', title: 'Standup' }]);

    expect(note.startsWith('---')).toBe(true);
    expect(note).toContain(`date: ${summary.date}`);
    expect(note).toContain('- 09:00 — Standup');
    expect(note).toContain('## Notizen');
  });
});
