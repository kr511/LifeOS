import { z } from 'zod';
import { BaseRecordFields, ConnectorIdSchema, IsoDateTime, MetadataSchema } from './common.js';

/* -------------------------------------------------------------------------- */
/* SyncCursor                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Where the last successful pull stopped. Persisted per (connector, account,
 * entity) so a crashed sync resumes instead of re-importing everything.
 */
export const SyncCursorSchema = z.object({
  ...BaseRecordFields,
  connectorId: ConnectorIdSchema,
  accountId: z.string().nullable().default(null),
  entity: z.string(),
  cursor: z.string().nullable().default(null),
  /** Upstream watermark, e.g. Google's syncToken or a since-timestamp. */
  watermark: IsoDateTime.nullable().default(null),
  lastRunAt: IsoDateTime.nullable().default(null),
  lastItemCount: z.number().int().nonnegative().default(0),
});
export type SyncCursor = z.infer<typeof SyncCursorSchema>;

/* -------------------------------------------------------------------------- */
/* SyncJob                                                                     */
/* -------------------------------------------------------------------------- */

export const SyncJobStatus = z.enum([
  'queued',
  'running',
  'success',
  'partial',
  'failed',
  'cancelled',
]);
export type SyncJobStatus = z.infer<typeof SyncJobStatus>;

export const SyncJobSchema = z.object({
  ...BaseRecordFields,
  connectorId: ConnectorIdSchema,
  accountId: z.string().nullable().default(null),
  entity: z.string(),
  direction: z.enum(['pull', 'push']).default('pull'),
  trigger: z.enum(['manual', 'schedule', 'startup', 'webhook', 'automation']).default('manual'),
  status: SyncJobStatus.default('queued'),
  startedAt: IsoDateTime.nullable().default(null),
  finishedAt: IsoDateTime.nullable().default(null),
  itemsRead: z.number().int().nonnegative().default(0),
  itemsWritten: z.number().int().nonnegative().default(0),
  itemsSkipped: z.number().int().nonnegative().default(0),
  errorMessage: z.string().nullable().default(null),
  metadata: MetadataSchema,
});
export type SyncJob = z.infer<typeof SyncJobSchema>;

/* -------------------------------------------------------------------------- */
/* Outbox                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Local changes waiting to be pushed. The desktop app is fully usable
 * offline; every mutation lands here first and drains when connectivity and
 * (for confirmed actions) user approval are both available.
 */
export const OutboxOperation = z.enum(['create', 'update', 'delete']);
export type OutboxOperation = z.infer<typeof OutboxOperation>;

export const OutboxEntrySchema = z.object({
  ...BaseRecordFields,
  entity: z.string(),
  entityId: z.string(),
  operation: OutboxOperation,
  payload: z.unknown(),
  /** Target: `cloud` for Supabase, or a connector id for write-back. */
  target: z.string().default('cloud'),
  /** Actions the user must approve before they leave the device. */
  requiresConfirmation: z.boolean().default(false),
  confirmedAt: IsoDateTime.nullable().default(null),
  attempts: z.number().int().nonnegative().default(0),
  nextAttemptAt: IsoDateTime.nullable().default(null),
  lastError: z.string().nullable().default(null),
  status: z
    .enum(['pending', 'awaiting-confirmation', 'sending', 'sent', 'failed'])
    .default('pending'),
  /** Version of the record when the change was queued — used to spot conflicts. */
  baseUpdatedAt: IsoDateTime.nullable().default(null),
});
export type OutboxEntry = z.infer<typeof OutboxEntrySchema>;

/* -------------------------------------------------------------------------- */
/* Conflicts                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A conflict is never resolved silently. Both versions and both timestamps
 * are kept until the user picks one.
 */
export const SyncConflictSchema = z.object({
  ...BaseRecordFields,
  entity: z.string(),
  entityId: z.string(),
  localVersion: z.unknown(),
  remoteVersion: z.unknown(),
  localUpdatedAt: IsoDateTime,
  remoteUpdatedAt: IsoDateTime,
  detectedAt: IsoDateTime,
  resolution: z.enum(['unresolved', 'keep-local', 'keep-remote', 'merged']).default('unresolved'),
  resolvedAt: IsoDateTime.nullable().default(null),
  /** Field-level diff so the UI can show what actually differs. */
  changedFields: z.array(z.string()).default([]),
});
export type SyncConflict = z.infer<typeof SyncConflictSchema>;

/* -------------------------------------------------------------------------- */
/* Sync rules                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Per-entity decision: does this data type leave the device at all?
 * Rendered as the master table in the Privacy Center.
 */
export const SyncRuleSchema = z.object({
  entity: z.string(),
  cloudSyncEnabled: z.boolean().default(false),
  /** Fields stripped before upload even when sync is on. */
  redactedFields: z.array(z.string()).default([]),
  /** True when the entity may never be synced regardless of user preference. */
  locked: z.boolean().default(false),
  reason: z.string().default(''),
});
export type SyncRule = z.infer<typeof SyncRuleSchema>;

export const SyncStateSchema = z.object({
  online: z.boolean(),
  cloudConfigured: z.boolean(),
  signedIn: z.boolean(),
  lastSyncAt: IsoDateTime.nullable(),
  pendingOutbox: z.number().int().nonnegative(),
  unresolvedConflicts: z.number().int().nonnegative(),
  failingConnectors: z.number().int().nonnegative(),
});
export type SyncState = z.infer<typeof SyncStateSchema>;
