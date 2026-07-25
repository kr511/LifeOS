import type {
  CalendarEvent,
  DevelopmentActivity,
  DocumentIndex,
  Event,
  EventType,
  GameActivity,
  MediaActivity,
  PrivacyScope,
} from '@lifeos/schemas';
import { deterministicId, nowIso } from '../util/id.js';

/**
 * Projections from typed domain rows onto the Event spine.
 *
 * Every connector normalises into its own typed table *and* emits an Event so
 * the Timeline stays complete without knowing about each domain. The event id
 * is derived from the source row's id, which keeps the projection idempotent:
 * re-importing a commit updates its event instead of adding a second one.
 */

interface ProjectionBase {
  source: string;
  sourceAccountId: string | null;
  externalId: string | null;
  privacyScope: PrivacyScope;
}

function projectEvent(
  entity: string,
  entityId: string,
  eventType: EventType,
  title: string,
  occurredAt: string,
  provenance: ProjectionBase,
  extra: Partial<Event> = {},
): Event {
  const timestamp = nowIso();
  return {
    id: deterministicId('events', `${entity}:${entityId}`),
    userId: 'local',
    source: provenance.source,
    sourceAccountId: provenance.sourceAccountId,
    externalId: provenance.externalId,
    importedAt: timestamp,
    lastSyncedAt: timestamp,
    rawPayloadHash: null,
    eventType,
    title,
    description: null,
    occurredAt,
    durationSeconds: null,
    tags: [],
    privacyScope: provenance.privacyScope,
    privacyFlags: [],
    relatedEntity: entity,
    relatedEntityId: entityId,
    metadata: {},
    createdAt: timestamp,
    updatedAt: timestamp,
    ...extra,
  };
}

export function calendarEventToEvent(row: CalendarEvent): Event {
  return projectEvent('calendarEvents', row.id, 'calendar-event', row.title, row.startsAt, row, {
    description: row.location,
    durationSeconds: Math.max(
      0,
      Math.round((Date.parse(row.endsAt) - Date.parse(row.startsAt)) / 1000),
    ),
    tags: ['kalender'],
    metadata: { calendarId: row.calendarId, attendees: row.attendees.length },
  });
}

const DEV_EVENT_TYPES: Record<DevelopmentActivity['kind'], EventType> = {
  commit: 'commit',
  'pull-request': 'pull-request',
  issue: 'issue',
  'review-request': 'issue',
  'workflow-run': 'deployment',
  release: 'deployment',
  deployment: 'deployment',
};

export function developmentToEvent(row: DevelopmentActivity): Event {
  return projectEvent(
    'development',
    row.id,
    DEV_EVENT_TYPES[row.kind],
    row.title,
    row.occurredAt,
    row,
    {
      description: row.repository,
      tags: ['entwicklung', row.kind],
      metadata: {
        repository: row.repository,
        conclusion: row.conclusion,
        url: row.url,
        number: row.number,
      },
    },
  );
}

export function documentToEvent(row: DocumentIndex, created: boolean): Event {
  return projectEvent(
    'documents',
    row.id,
    created ? 'note-created' : 'note-updated',
    row.title,
    row.modifiedAt,
    row,
    {
      description: row.path,
      tags: ['notiz', ...row.tags].slice(0, 8),
      metadata: { path: row.path, kind: row.kind },
    },
  );
}

export function mediaToEvent(row: MediaActivity): Event {
  const eventType: EventType = row.kind === 'track' ? 'track-played' : 'video-watched';
  return projectEvent('media', row.id, eventType, row.title, row.occurredAt, row, {
    description: row.creator,
    durationSeconds: row.durationSeconds,
    tags: ['medien', row.kind],
    metadata: { estimated: row.durationEstimated, url: row.url },
  });
}

export function gameToEvent(row: GameActivity): Event | null {
  if (!row.lastPlayedAt) return null;
  return projectEvent('games', row.id, 'game-session', row.gameName, row.lastPlayedAt, row, {
    durationSeconds: row.playtimeMinutesRecent * 60,
    tags: ['gaming', row.platform],
    metadata: { totalMinutes: row.playtimeMinutesTotal },
  });
}
