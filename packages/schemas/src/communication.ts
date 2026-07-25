import { z } from 'zod';
import {
  BaseRecordFields,
  ExternalRecordFields,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
  TagList,
} from './common.js';

/* -------------------------------------------------------------------------- */
/* CalendarEvent                                                               */
/* -------------------------------------------------------------------------- */

export const CalendarAttendeeSchema = z.object({
  email: z.string().nullable().default(null),
  displayName: z.string().nullable().default(null),
  responseStatus: z
    .enum(['needsAction', 'declined', 'tentative', 'accepted', 'unknown'])
    .default('unknown'),
  organizer: z.boolean().default(false),
  self: z.boolean().default(false),
});
export type CalendarAttendee = z.infer<typeof CalendarAttendeeSchema>;

export const CalendarEventSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  calendarId: z.string(),
  calendarName: z.string().nullable().default(null),
  title: z.string(),
  description: z.string().nullable().default(null),
  location: z.string().nullable().default(null),
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  allDay: z.boolean().default(false),
  timeZone: z.string().nullable().default(null),
  status: z.enum(['confirmed', 'tentative', 'cancelled']).default('confirmed'),
  busy: z.boolean().default(true),
  recurringEventId: z.string().nullable().default(null),
  attendees: z.array(CalendarAttendeeSchema).default([]),
  conferenceUrl: z.string().nullable().default(null),
  htmlLink: z.string().nullable().default(null),
  /** False when the connector account lacks writer access to this calendar. */
  writable: z.boolean().default(false),
  tags: TagList,
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;

/** A gap between busy blocks, produced by `findFreeSlots` in @lifeos/core. */
export const FreeSlotSchema = z.object({
  startsAt: IsoDateTime,
  endsAt: IsoDateTime,
  durationMinutes: z.number().int().positive(),
});
export type FreeSlot = z.infer<typeof FreeSlotSchema>;

export const CalendarConflictSchema = z.object({
  first: z.string(),
  second: z.string(),
  overlapMinutes: z.number().int().positive(),
});
export type CalendarConflict = z.infer<typeof CalendarConflictSchema>;

/* -------------------------------------------------------------------------- */
/* EmailReference                                                              */
/* -------------------------------------------------------------------------- */

/**
 * A *reference* to a mail, never the mail itself. Headers + snippet are the
 * only fields LifeOS stores by default; the body is fetched on demand and
 * kept local-only for the length of the session.
 */
export const EmailReferenceSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  threadId: z.string().nullable().default(null),
  fromAddress: z.string().nullable().default(null),
  fromName: z.string().nullable().default(null),
  toAddresses: z.array(z.string()).default([]),
  subject: z.string().default(''),
  snippet: z.string().default(''),
  receivedAt: IsoDateTime,
  unread: z.boolean().default(false),
  starred: z.boolean().default(false),
  important: z.boolean().default(false),
  labels: z.array(z.string()).default([]),
  hasAttachments: z.boolean().default(false),
  /** Set only while a body is cached locally; never synced. */
  bodyCachedLocally: z.boolean().default(false),
  webUrl: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('sensitive'),
  metadata: MetadataSchema,
});
export type EmailReference = z.infer<typeof EmailReferenceSchema>;

/* -------------------------------------------------------------------------- */
/* Messages (Discord / Telegram)                                               */
/* -------------------------------------------------------------------------- */

export const MessageRefSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  channelId: z.string(),
  channelName: z.string().nullable().default(null),
  authorName: z.string().nullable().default(null),
  content: z.string().default(''),
  sentAt: IsoDateTime,
  direction: z.enum(['incoming', 'outgoing']).default('incoming'),
  /** Attachments referenced by URL/file id; binaries stay where they are. */
  attachmentCount: z.number().int().nonnegative().default(0),
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type MessageRef = z.infer<typeof MessageRefSchema>;
