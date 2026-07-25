import { z } from 'zod';
import {
  BaseRecordFields,
  ExternalRecordFields,
  IsoDateTime,
  MetadataSchema,
  PrivacyFlag,
  PrivacyScope,
  TagList,
} from './common.js';

/**
 * Event — anything that happened at a point in time.
 *
 * This is the spine of the Timeline: a workout, a meal, a commit, a
 * deployment, a meeting, a played song, a launched game, a browsed page, a
 * created note, a sent message. Typed domain tables (CalendarEvent,
 * GameActivity, …) hold the rich fields; Event holds the cross-domain,
 * uniformly queryable projection so one chronological view can render
 * everything without the UI knowing every domain.
 */
export const EventType = z.enum([
  'workout',
  'meal',
  'weight-log',
  'sleep',
  'commit',
  'pull-request',
  'issue',
  'deployment',
  'calendar-event',
  'email-received',
  'email-sent',
  'message-sent',
  'message-received',
  'track-played',
  'video-watched',
  'game-session',
  'browser-visit',
  'note-created',
  'note-updated',
  'file-indexed',
  'task-completed',
  'habit-checked',
  'transaction',
  'agent-run',
  'other',
]);
export type EventType = z.infer<typeof EventType>;

export const EventSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  eventType: EventType,
  title: z.string().min(1),
  description: z.string().nullable().default(null),
  occurredAt: IsoDateTime,
  durationSeconds: z.number().int().nonnegative().nullable().default(null),
  tags: TagList,
  privacyScope: PrivacyScope,
  privacyFlags: z.array(PrivacyFlag).default([]),
  /** Link back to the typed domain row this event projects, if any. */
  relatedEntity: z.string().nullable().default(null),
  relatedEntityId: z.string().nullable().default(null),
  metadata: MetadataSchema,
});
export type Event = z.infer<typeof EventSchema>;

export const EventDraftSchema = EventSchema.partial({
  id: true,
  createdAt: true,
  updatedAt: true,
  userId: true,
});
export type EventDraft = z.input<typeof EventDraftSchema>;

/** Filter accepted by the timeline and by store queries. */
export const EventQuerySchema = z.object({
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  sources: z.array(z.string()).optional(),
  eventTypes: z.array(EventType).optional(),
  tags: z.array(z.string()).optional(),
  privacyScopes: z.array(PrivacyScope).optional(),
  search: z.string().optional(),
  limit: z.number().int().positive().max(1000).default(200),
  offset: z.number().int().nonnegative().default(0),
});
export type EventQuery = z.infer<typeof EventQuerySchema>;
