import type {
  CalendarEvent,
  ConnectorAccount,
  DevelopmentActivity,
  DocumentIndex,
  Event,
  GameActivity,
  Goal,
  Habit,
  HabitEntry,
  MediaActivity,
  Memory,
  MetricSample,
  MetricType,
  Project,
  Task,
} from '@lifeos/schemas';
import { hashPayload } from '../util/hash.js';
import { deterministicId } from '../util/id.js';
import { addDays, startOfDay, toDayKey } from '../util/time.js';
import type { LifeOsStore } from '../storage/types.js';

/**
 * Demo dataset.
 *
 * Everything produced here carries `source: 'demo'`, so the UI can label it
 * unmistakably and `purgeSource('demo')` removes every trace in one call.
 * The point is to make the app explorable without connecting anything — not
 * to fake a working integration.
 */

export const DEMO_SOURCE = 'demo';
const USER = 'local';

let counter = 0;
function id(kind: string): string {
  counter += 1;
  return deterministicId(kind, `demo-${kind}-${counter}`);
}

function iso(daysAgo: number, hour = 9, minute = 0): string {
  const date = startOfDay(addDays(new Date(), -daysAgo));
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

function base(createdAt: string) {
  return { userId: USER, createdAt, updatedAt: createdAt };
}

function external(externalId: string, payload: unknown = {}) {
  return {
    source: DEMO_SOURCE,
    sourceAccountId: 'demo-account',
    externalId,
    importedAt: new Date().toISOString(),
    lastSyncedAt: new Date().toISOString(),
    rawPayloadHash: hashPayload(payload),
  };
}

export interface DemoDataset {
  tasks: Task[];
  projects: Project[];
  events: Event[];
  metrics: MetricSample[];
  documents: DocumentIndex[];
  calendarEvents: CalendarEvent[];
  development: DevelopmentActivity[];
  media: MediaActivity[];
  games: GameActivity[];
  habits: Habit[];
  habitEntries: HabitEntry[];
  goals: Goal[];
  memories: Memory[];
  connectorAccounts: ConnectorAccount[];
}

export function buildDemoDataset(): DemoDataset {
  counter = 0;

  const projects: Project[] = [
    {
      ...base(iso(60)),
      ...external('project-lifeos'),
      id: id('projects'),
      name: 'LifeOS',
      description: 'Persönliches Betriebssystem über allen Diensten.',
      status: 'active',
      color: '#7c9cff',
      startedAt: iso(60),
      targetDate: toDayKey(addDays(new Date(), 45)),
      completedAt: null,
      tags: ['software', 'fokus'],
      repositoryUrl: 'https://github.com/example/lifeos',
      vaultFolder: 'LifeOS/Projects/LifeOS',
      privacyScope: 'cloud-synced',
      metadata: {},
    },
    {
      ...base(iso(120)),
      ...external('project-fitness'),
      id: id('projects'),
      name: 'Fitness 2026',
      description: 'Kraftaufbau mit 3 Einheiten pro Woche.',
      status: 'active',
      color: '#5fd0a6',
      startedAt: iso(120),
      targetDate: null,
      completedAt: null,
      tags: ['gesundheit'],
      repositoryUrl: null,
      vaultFolder: 'LifeOS/Projects/Fitness',
      privacyScope: 'cloud-synced',
      metadata: {},
    },
  ];

  const projectId = projects[0]!.id;

  const tasks: Task[] = [
    task('Connector-SDK dokumentieren', 'high', 'in-progress', 0, projectId, ['docs']),
    task('Obsidian-Index auf großem Vault testen', 'critical', 'todo', -1, projectId, ['obsidian']),
    task('Wochenrückblick schreiben', 'medium', 'todo', 1, null, ['routine']),
    task('Supabase RLS-Policies prüfen', 'high', 'todo', 2, projectId, ['security']),
    task('Krafttraining Beine', 'medium', 'todo', 0, projects[1]!.id, ['training']),
    task('Steuerunterlagen sortieren', 'low', 'blocked', 9, null, ['finanzen']),
    {
      ...task('Vercel-Deployment prüfen', 'medium', 'done', -2, projectId, ['devops']),
      completedAt: iso(1, 18),
    },
    {
      ...task('Einkaufsliste schreiben', 'none', 'done', -1, null, []),
      completedAt: iso(0, 8, 30),
    },
  ];

  function task(
    title: string,
    priority: Task['priority'],
    status: Task['status'],
    dueInDays: number | null,
    project: string | null,
    tags: string[],
  ): Task {
    const created = iso(7);
    return {
      ...base(created),
      ...external(`task-${title}`),
      source: 'demo',
      id: id('tasks'),
      title,
      notes: null,
      status,
      priority,
      dueAt: dueInDays === null ? null : iso(-dueInDays, 17),
      scheduledFor: dueInDays === 0 ? toDayKey(new Date()) : null,
      completedAt: null,
      estimateMinutes: 45,
      projectId: project,
      tags,
      originEntity: null,
      originEntityId: null,
      privacyScope: 'cloud-synced',
      metadata: {},
    };
  }

  const calendarEvents: CalendarEvent[] = [
    calendarEvent('Daily Standup', 0, 9, 15, false),
    calendarEvent('Design Review LifeOS', 0, 11, 60, false),
    calendarEvent('Mittagessen', 0, 12, 45, false),
    calendarEvent('Fokuszeit: Connector-SDK', 0, 14, 90, true),
    calendarEvent('Physiotherapie', 1, 16, 60, false),
    calendarEvent('Team-Retro', 2, 10, 60, false),
  ];

  function calendarEvent(
    title: string,
    inDays: number,
    hour: number,
    durationMinutes: number,
    writable: boolean,
  ): CalendarEvent {
    const start = startOfDay(addDays(new Date(), inDays));
    start.setHours(hour, 0, 0, 0);
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    return {
      ...base(iso(3)),
      ...external(`cal-${title}-${inDays}`),
      id: id('calendarEvents'),
      calendarId: 'demo-primary',
      calendarName: 'Demo-Kalender',
      title,
      description: null,
      location: null,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      allDay: false,
      timeZone: 'Europe/Berlin',
      status: 'confirmed',
      busy: true,
      recurringEventId: null,
      attendees: [],
      conferenceUrl: null,
      htmlLink: null,
      writable,
      tags: [],
      privacyScope: 'cloud-synced',
      metadata: {},
    };
  }

  const documents: DocumentIndex[] = [
    document('LifeOS/Knowledge/Local-First-Architektur.md', 'Local-First-Architektur', [
      'architektur',
      'second-brain',
    ]),
    document('LifeOS/Daily/' + toDayKey(new Date()) + '.md', toDayKey(new Date()), ['daily']),
    document('LifeOS/Projects/LifeOS/Connector-SDK.md', 'Connector-SDK', ['software', 'design']),
    document('LifeOS/Knowledge/Ernährung-Grundlagen.md', 'Ernährung Grundlagen', ['gesundheit']),
    document('LifeOS/Goals/Kraftaufbau.md', 'Kraftaufbau', ['ziel', 'gesundheit']),
  ];

  function document(path: string, title: string, tags: string[]): DocumentIndex {
    const modified = iso(Math.floor(Math.random() * 5), 12);
    return {
      ...base(modified),
      ...external(path),
      id: id('documents'),
      path,
      absolutePath: null,
      title,
      kind: 'markdown',
      mimeType: 'text/markdown',
      sizeBytes: 2400,
      tags,
      frontmatter: { tags },
      checksum: hashPayload(path),
      modifiedAt: modified,
      localOnly: true,
      extractedTextAvailable: true,
      thumbnailAvailable: false,
      excerpt: `Demo-Notiz "${title}". Diese Datei existiert nur im Demo-Modus und liegt in keinem echten Vault.`,
      wordCount: 380,
      outgoingLinks: [],
      backlinks: [],
      attachments: [],
      privacyScope: 'local-only',
      metadata: {},
    };
  }

  const metrics: MetricSample[] = [];
  const metricPlan: Array<{ type: MetricType; unit: string; base: number; jitter: number }> = [
    { type: 'calories', unit: 'kcal', base: 2250, jitter: 320 },
    { type: 'protein-grams', unit: 'g', base: 145, jitter: 30 },
    { type: 'carbs-grams', unit: 'g', base: 210, jitter: 50 },
    { type: 'fat-grams', unit: 'g', base: 78, jitter: 20 },
    { type: 'steps', unit: 'steps', base: 8600, jitter: 3000 },
    { type: 'sleep-minutes', unit: 'min', base: 431, jitter: 60 },
    { type: 'body-weight-kg', unit: 'kg', base: 78.4, jitter: 0.8 },
    { type: 'coding-minutes', unit: 'min', base: 190, jitter: 90 },
    { type: 'screen-time-minutes', unit: 'min', base: 320, jitter: 100 },
    { type: 'gaming-minutes', unit: 'min', base: 45, jitter: 60 },
    { type: 'learning-minutes', unit: 'min', base: 35, jitter: 40 },
    { type: 'active-calories', unit: 'kcal', base: 520, jitter: 180 },
  ];

  for (let day = 0; day < 30; day += 1) {
    for (const plan of metricPlan) {
      // Deterministic pseudo-noise so the demo looks alive but never flickers.
      const wave = Math.sin((day + plan.base) / 3) * plan.jitter;
      const value = Math.max(0, plan.base + wave);
      metrics.push({
        ...base(iso(day, 20)),
        ...external(`metric-${plan.type}-${day}`),
        id: id('metrics'),
        metricType: plan.type,
        value: Number(value.toFixed(plan.type === 'body-weight-kg' ? 1 : 0)),
        unit: plan.unit,
        measuredAt: iso(day, 20),
        confidence: 'reported',
        privacyScope: 'local-only',
        metadata: {},
      });
    }
  }

  const development: DevelopmentActivity[] = [
    dev('commit', 'feat(core): idempotenter Import für externe Datensätze', 0, 'success'),
    dev('commit', 'fix(search): Umlaute im Tokenizer', 0, 'success'),
    dev('pull-request', 'Connector-SDK v1', 1, 'pending'),
    dev('workflow-run', 'CI · build & test', 1, 'failure'),
    dev('deployment', 'Preview-Deployment lifeos-web', 2, 'success'),
    dev('review-request', 'Review angefragt: Storage-Adapter', 2, 'pending'),
  ];

  function dev(
    kind: DevelopmentActivity['kind'],
    title: string,
    daysAgo: number,
    conclusion: DevelopmentActivity['conclusion'],
  ): DevelopmentActivity {
    return {
      ...base(iso(daysAgo, 15)),
      ...external(`dev-${title}`),
      id: id('development'),
      kind,
      repository: 'example/lifeos',
      title,
      number: kind === 'pull-request' ? 42 : null,
      state: conclusion === 'pending' ? 'open' : 'closed',
      conclusion,
      branch: 'main',
      url: 'https://github.com/example/lifeos',
      occurredAt: iso(daysAgo, 15),
      additions: kind === 'commit' ? 128 : null,
      deletions: kind === 'commit' ? 24 : null,
      environment: kind === 'deployment' ? 'preview' : null,
      privacyScope: 'cloud-synced',
      metadata: {},
    };
  }

  const media: MediaActivity[] = [
    mediaItem('track', 'Weightless', 'Marconi Union', 0, 480),
    mediaItem('track', 'Nightcall', 'Kavinsky', 0, 258),
    mediaItem('video', 'Local-First Software erklärt', 'Ink & Switch', 1, 1_620),
    mediaItem('series', 'The Expanse · S02E04', 'Prime', 2, 2_700),
  ];

  function mediaItem(
    kind: MediaActivity['kind'],
    title: string,
    creator: string,
    daysAgo: number,
    durationSeconds: number,
  ): MediaActivity {
    return {
      ...base(iso(daysAgo, 21)),
      ...external(`media-${title}`),
      id: id('media'),
      kind,
      title,
      creator,
      collection: null,
      season: null,
      episode: null,
      occurredAt: iso(daysAgo, 21),
      durationSeconds,
      durationEstimated: kind === 'series',
      url: null,
      artworkUrl: null,
      action: kind === 'track' ? 'played' : 'watched',
      tags: [],
      privacyScope: 'local-only',
      metadata: {},
    };
  }

  const games: GameActivity[] = [
    game('Factorio', 4_820, 180, 0),
    game('Hades', 1_240, 0, 12),
    game('Baldurs Gate 3', 6_310, 320, 1),
  ];

  function game(
    name: string,
    total: number,
    recent: number,
    lastPlayedDaysAgo: number,
  ): GameActivity {
    return {
      ...base(iso(lastPlayedDaysAgo, 22)),
      ...external(`game-${name}`),
      id: id('games'),
      gameId: name.toLowerCase().replace(/\s+/g, '-'),
      gameName: name,
      platform: 'steam',
      playtimeMinutesTotal: total,
      playtimeMinutesRecent: recent,
      lastPlayedAt: iso(lastPlayedDaysAgo, 22),
      achievementsUnlocked: 12,
      achievementsTotal: 40,
      iconUrl: null,
      privacyScope: 'local-only',
      metadata: {},
    };
  }

  const habits: Habit[] = [
    {
      ...base(iso(90)),
      id: id('habits'),
      name: 'Krafttraining',
      description: '3× pro Woche',
      cadence: 'weekly',
      targetCount: 3,
      linkedMetricType: null,
      linkedMetricThreshold: null,
      active: true,
      color: '#5fd0a6',
      tags: ['gesundheit'],
      privacyScope: 'cloud-synced',
      metadata: {},
    },
    {
      ...base(iso(90)),
      id: id('habits'),
      name: '8000 Schritte',
      description: 'Täglich',
      cadence: 'daily',
      targetCount: 1,
      linkedMetricType: 'steps',
      linkedMetricThreshold: 8000,
      active: true,
      color: '#7c9cff',
      tags: ['gesundheit'],
      privacyScope: 'cloud-synced',
      metadata: {},
    },
  ];

  const habitEntries: HabitEntry[] = [0, 1, 3, 4, 6].map((daysAgo) => ({
    ...base(iso(daysAgo, 19)),
    id: id('habitEntries'),
    habitId: habits[1]!.id,
    date: toDayKey(addDays(new Date(), -daysAgo)),
    count: 1,
    note: null,
    privacyScope: 'cloud-synced',
  }));

  const goals: Goal[] = [
    {
      ...base(iso(40)),
      id: id('goals'),
      title: 'Phase 1 von LifeOS fertigstellen',
      description: 'Alle Akzeptanzkriterien erfüllt.',
      horizon: 'quarter',
      targetValue: 100,
      currentValue: 65,
      unit: '%',
      linkedMetricType: null,
      projectId,
      dueDate: toDayKey(addDays(new Date(), 30)),
      achievedAt: null,
      vaultPath: 'LifeOS/Goals/LifeOS-Phase-1.md',
      tags: ['software'],
      privacyScope: 'cloud-synced',
      metadata: {},
    },
    {
      ...base(iso(80)),
      id: id('goals'),
      title: 'Körpergewicht 76 kg',
      description: 'Langsam und mit genug Protein.',
      horizon: 'year',
      targetValue: 76,
      currentValue: 78.4,
      unit: 'kg',
      linkedMetricType: 'body-weight-kg',
      projectId: projects[1]!.id,
      dueDate: null,
      achievedAt: null,
      vaultPath: 'LifeOS/Goals/Kraftaufbau.md',
      tags: ['gesundheit'],
      privacyScope: 'cloud-synced',
      metadata: {},
    },
  ];

  const memories: Memory[] = [
    {
      ...base(iso(20)),
      id: id('memories'),
      title: 'Bevorzugte Arbeitszeit',
      content:
        'Tiefe Arbeit funktioniert am besten zwischen 9 und 12 Uhr. Termine lieber nachmittags.',
      kind: 'preference',
      vaultPath: 'LifeOS/Memory/Bevorzugte-Arbeitszeit.md',
      createdByAgent: null,
      confirmedByUser: true,
      confirmedAt: iso(20),
      lastUsedAt: iso(2),
      useCount: 4,
      expiresAt: null,
      tags: ['routine'],
      privacyScope: 'local-only',
      metadata: {},
    },
  ];

  const events: Event[] = [];
  const pushEvent = (
    eventType: Event['eventType'],
    title: string,
    occurredAt: string,
    options: Partial<Event> = {},
  ) => {
    events.push({
      ...base(occurredAt),
      ...external(`event-${eventType}-${title}-${occurredAt}`),
      id: id('events'),
      eventType,
      title,
      description: null,
      occurredAt,
      durationSeconds: null,
      tags: [],
      privacyScope: 'local-only',
      privacyFlags: [],
      relatedEntity: null,
      relatedEntityId: null,
      metadata: {},
      ...options,
    });
  };

  for (const item of development) {
    pushEvent(item.kind === 'commit' ? 'commit' : 'deployment', item.title, item.occurredAt, {
      privacyScope: 'cloud-synced',
      relatedEntity: 'development',
      relatedEntityId: item.id,
      tags: ['github'],
    });
  }
  for (const item of calendarEvents) {
    pushEvent('calendar-event', item.title, item.startsAt, {
      privacyScope: 'cloud-synced',
      relatedEntity: 'calendarEvents',
      relatedEntityId: item.id,
      durationSeconds: Math.round((Date.parse(item.endsAt) - Date.parse(item.startsAt)) / 1000),
    });
  }
  for (const item of media) {
    pushEvent(
      item.kind === 'track' ? 'track-played' : 'video-watched',
      item.title,
      item.occurredAt,
      {
        durationSeconds: item.durationSeconds,
        relatedEntity: 'media',
        relatedEntityId: item.id,
      },
    );
  }
  for (const item of documents) {
    pushEvent('note-updated', item.title, item.modifiedAt, {
      relatedEntity: 'documents',
      relatedEntityId: item.id,
      tags: ['obsidian'],
    });
  }
  for (const day of [0, 2, 4]) {
    pushEvent('workout', 'Krafttraining', iso(day, 18), {
      durationSeconds: 3_600,
      tags: ['training'],
    });
  }
  for (const day of [0, 1, 2]) {
    pushEvent('meal', 'Mittagessen', iso(day, 12, 30), { tags: ['ernährung'] });
  }

  const connectorAccounts: ConnectorAccount[] = [
    {
      ...base(iso(10)),
      id: deterministicId('connectorAccounts', 'demo'),
      connectorId: DEMO_SOURCE,
      label: 'Demo-Daten',
      status: 'connected',
      secretRef: null,
      grantedScopes: [],
      connectedAt: iso(10),
      lastSyncedAt: new Date().toISOString(),
      lastSuccessAt: new Date().toISOString(),
      lastErrorAt: null,
      lastErrorMessage: null,
      consecutiveFailures: 0,
      settings: { generated: true },
      syncEnabled: false,
      privacyScope: 'local-only',
    },
  ];

  return {
    tasks,
    projects,
    events,
    metrics,
    documents,
    calendarEvents,
    development,
    media,
    games,
    habits,
    habitEntries,
    goals,
    memories,
    connectorAccounts,
  };
}

/** Load the demo dataset into a store, replacing any previous demo data. */
export async function seedDemoData(store: LifeOsStore): Promise<DemoDataset> {
  const dataset = buildDemoDataset();
  await clearDemoData(store);
  await store.putMany('projects', dataset.projects);
  await store.putMany('tasks', dataset.tasks);
  await store.putMany('events', dataset.events);
  await store.putMany('metrics', dataset.metrics);
  await store.putMany('documents', dataset.documents);
  await store.putMany('calendarEvents', dataset.calendarEvents);
  await store.putMany('development', dataset.development);
  await store.putMany('media', dataset.media);
  await store.putMany('games', dataset.games);
  await store.putMany('habits', dataset.habits);
  await store.putMany('habitEntries', dataset.habitEntries);
  await store.putMany('goals', dataset.goals);
  await store.putMany('memories', dataset.memories);
  await store.putMany('connectorAccounts', dataset.connectorAccounts);
  return dataset;
}

/** Remove everything the demo mode created. */
export async function clearDemoData(store: LifeOsStore): Promise<void> {
  const isDemo = (record: unknown) =>
    (record as { source?: string; connectorId?: string }).source === DEMO_SOURCE ||
    (record as { connectorId?: string }).connectorId === DEMO_SOURCE;

  await store.deleteWhere('projects', isDemo);
  await store.deleteWhere('tasks', isDemo);
  await store.deleteWhere('events', isDemo);
  await store.deleteWhere('metrics', isDemo);
  await store.deleteWhere('documents', isDemo);
  await store.deleteWhere('calendarEvents', isDemo);
  await store.deleteWhere('development', isDemo);
  await store.deleteWhere('media', isDemo);
  await store.deleteWhere('games', isDemo);
  await store.deleteWhere('connectorAccounts', isDemo);
  // Habits, goals and memories have no `source` field; clear them by id space.
  const demoIds = buildDemoDataset();
  for (const habit of demoIds.habits) await store.delete('habits', habit.id);
  for (const entry of demoIds.habitEntries) await store.delete('habitEntries', entry.id);
  for (const goal of demoIds.goals) await store.delete('goals', goal.id);
  for (const memory of demoIds.memories) await store.delete('memories', memory.id);
}
