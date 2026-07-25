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
/* FinancialTransaction                                                        */
/* -------------------------------------------------------------------------- */

export const TransactionDirection = z.enum(['income', 'expense', 'transfer', 'refund', 'fee']);
export type TransactionDirection = z.infer<typeof TransactionDirection>;

export const FinancialTransactionSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  /** Minor units (cents) to avoid float drift. */
  amountMinor: z.number().int(),
  currency: z.string().length(3),
  feeMinor: z.number().int().default(0),
  direction: TransactionDirection,
  counterparty: z.string().nullable().default(null),
  description: z.string().nullable().default(null),
  category: z.string().nullable().default(null),
  occurredAt: IsoDateTime,
  status: z.enum(['pending', 'completed', 'failed', 'reversed']).default('completed'),
  accountLabel: z.string().nullable().default(null),
  tags: TagList,
  /** Financial data is sensitive by default and never leaves the device. */
  privacyScope: PrivacyScope.default('sensitive'),
  metadata: MetadataSchema,
});
export type FinancialTransaction = z.infer<typeof FinancialTransactionSchema>;

/* -------------------------------------------------------------------------- */
/* MediaActivity                                                               */
/* -------------------------------------------------------------------------- */

export const MediaKind = z.enum([
  'track',
  'album',
  'playlist',
  'video',
  'series',
  'movie',
  'podcast',
]);
export type MediaKind = z.infer<typeof MediaKind>;

export const MediaActivitySchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  kind: MediaKind,
  title: z.string(),
  creator: z.string().nullable().default(null),
  /** Series/album/show grouping, when the source provides one. */
  collection: z.string().nullable().default(null),
  season: z.number().int().nullable().default(null),
  episode: z.number().int().nullable().default(null),
  occurredAt: IsoDateTime,
  durationSeconds: z.number().int().nonnegative().nullable().default(null),
  /** True when duration is a guess (e.g. Netflix CSV without runtimes). */
  durationEstimated: z.boolean().default(false),
  url: z.string().nullable().default(null),
  artworkUrl: z.string().nullable().default(null),
  action: z.enum(['played', 'watched', 'liked', 'saved', 'subscribed']).default('played'),
  tags: TagList,
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type MediaActivity = z.infer<typeof MediaActivitySchema>;

/* -------------------------------------------------------------------------- */
/* GameActivity                                                                */
/* -------------------------------------------------------------------------- */

export const GameActivitySchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  gameId: z.string(),
  gameName: z.string(),
  platform: z.string().default('steam'),
  playtimeMinutesTotal: z.number().int().nonnegative().default(0),
  playtimeMinutesRecent: z.number().int().nonnegative().default(0),
  lastPlayedAt: IsoDateTime.nullable().default(null),
  achievementsUnlocked: z.number().int().nonnegative().nullable().default(null),
  achievementsTotal: z.number().int().nonnegative().nullable().default(null),
  iconUrl: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type GameActivity = z.infer<typeof GameActivitySchema>;

/* -------------------------------------------------------------------------- */
/* DevelopmentActivity                                                         */
/* -------------------------------------------------------------------------- */

export const DevActivityKind = z.enum([
  'commit',
  'pull-request',
  'issue',
  'review-request',
  'workflow-run',
  'release',
  'deployment',
]);
export type DevActivityKind = z.infer<typeof DevActivityKind>;

export const DevelopmentActivitySchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  kind: DevActivityKind,
  repository: z.string(),
  title: z.string(),
  number: z.number().int().nullable().default(null),
  state: z.string().nullable().default(null),
  /** success | failure | pending | cancelled — normalised across providers. */
  conclusion: z.enum(['success', 'failure', 'pending', 'cancelled', 'unknown']).default('unknown'),
  branch: z.string().nullable().default(null),
  url: z.string().nullable().default(null),
  occurredAt: IsoDateTime,
  additions: z.number().int().nonnegative().nullable().default(null),
  deletions: z.number().int().nonnegative().nullable().default(null),
  environment: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type DevelopmentActivity = z.infer<typeof DevelopmentActivitySchema>;

/* -------------------------------------------------------------------------- */
/* BrowserActivity                                                             */
/* -------------------------------------------------------------------------- */

export const BrowserActivitySchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  url: z.string(),
  domain: z.string(),
  title: z.string().default(''),
  visitedAt: IsoDateTime,
  dwellSeconds: z.number().int().nonnegative().nullable().default(null),
  kind: z.enum(['visit', 'bookmark', 'download', 'saved-to-brain']).default('visit'),
  /** Browser history never leaves the device. */
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type BrowserActivity = z.infer<typeof BrowserActivitySchema>;
