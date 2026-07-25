import { z } from 'zod';

/**
 * Shared primitives for every LifeOS domain object.
 *
 * Two rules are enforced here rather than in each domain file:
 *  1. every record carries an explicit privacy classification, and
 *  2. every record that came from outside LifeOS carries the provenance
 *     fields needed for idempotent re-imports.
 */

/** ISO-8601 date-time string. Kept as a string so records stay JSON-clean. */
export const IsoDateTime = z
  .string()
  .min(4)
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: 'must be an ISO-8601 date-time string',
  });
export type IsoDateTime = z.infer<typeof IsoDateTime>;

/** ISO-8601 calendar date (YYYY-MM-DD), used for day-bucketed records. */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
export type IsoDate = z.infer<typeof IsoDate>;

export const Uuid = z.string().min(1);

/**
 * Primary privacy classification. This is the badge the UI shows on every
 * record, list row and widget.
 *
 * - `local-only`   never leaves this device unless the user changes the rule
 * - `cloud-synced` normalised copy is replicated to Supabase
 * - `external`     lives in a third-party service, LifeOS holds a reference
 * - `sensitive`    local-only *and* encrypted at rest, redacted in exports
 * - `read-only`    LifeOS may never write this back to its source
 */
export const PrivacyScope = z.enum([
  'local-only',
  'cloud-synced',
  'external',
  'sensitive',
  'read-only',
]);
export type PrivacyScope = z.infer<typeof PrivacyScope>;

/**
 * Secondary, non-exclusive privacy facts. A record has exactly one
 * {@link PrivacyScope} (what the badge says) but may carry extra flags — for
 * example a `local-only` note that is also `read-only`.
 */
export const PrivacyFlag = z.enum(['sensitive', 'read-only', 'encrypted', 'redacted']);
export type PrivacyFlag = z.infer<typeof PrivacyFlag>;

export const PrivacyClassification = z.object({
  scope: PrivacyScope,
  flags: z.array(PrivacyFlag).default([]),
  /** Free-text reason shown in the Privacy Center, e.g. "full mail bodies". */
  reason: z.string().optional(),
});
export type PrivacyClassification = z.infer<typeof PrivacyClassification>;

/** Human labels for the privacy badges (German UI copy lives in the web app). */
export const PRIVACY_SCOPE_ORDER: readonly PrivacyScope[] = [
  'sensitive',
  'local-only',
  'cloud-synced',
  'external',
  'read-only',
] as const;

/**
 * Every connector LifeOS knows about. Kept here (not in the connector package)
 * so schemas, UI and storage can all agree on the identifier without importing
 * connector code.
 */
export const KNOWN_CONNECTOR_IDS = [
  'lifeos', // records created inside LifeOS itself
  'obsidian',
  'local-files',
  'github',
  'google-calendar',
  'gmail',
  'vercel',
  'supabase',
  'yazio',
  'paypal',
  'youtube',
  'netflix',
  'spotify',
  'steam',
  'discord',
  'telegram',
  'browser-extension',
  'openai',
  'demo',
] as const;

export type KnownConnectorId = (typeof KNOWN_CONNECTOR_IDS)[number];
/** Open string union: known ids autocomplete, unknown ids still validate. */
export type ConnectorId = KnownConnectorId | (string & {});

export const ConnectorIdSchema = z.string().min(1);

export const MetadataSchema = z.record(z.string(), z.unknown()).default({});
export type Metadata = z.infer<typeof MetadataSchema>;

export const TagList = z.array(z.string().min(1)).default([]);

/** Fields every stored record has. */
export const BaseRecordFields = {
  id: Uuid,
  userId: z.string().min(1),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
} as const;

/**
 * Provenance for anything imported from a third-party service.
 *
 * `externalId` + `source` form the idempotency key: re-importing the same
 * upstream object updates the existing row instead of creating a duplicate.
 * `rawPayloadHash` lets a sync decide "unchanged, skip" without diffing, and
 * lets us re-normalise historic data after a mapper bug fix.
 */
export const ExternalRecordFields = {
  source: ConnectorIdSchema,
  sourceAccountId: z.string().nullable().default(null),
  externalId: z.string().nullable().default(null),
  importedAt: IsoDateTime.nullable().default(null),
  lastSyncedAt: IsoDateTime.nullable().default(null),
  rawPayloadHash: z.string().nullable().default(null),
} as const;

export const ExternalRecordSchema = z.object(ExternalRecordFields);
export type ExternalRecord = z.infer<typeof ExternalRecordSchema>;

/**
 * The untouched upstream payload. Stored separately from the normalised
 * domain rows so a mapper fix can rebuild history, and so debugging never
 * requires re-hitting a rate-limited API. Always local-only.
 */
export const RawPayloadSchema = z.object({
  id: Uuid,
  source: ConnectorIdSchema,
  sourceAccountId: z.string().nullable().default(null),
  externalId: z.string(),
  entity: z.string(),
  payload: z.unknown(),
  hash: z.string(),
  fetchedAt: IsoDateTime,
});
export type RawPayload = z.infer<typeof RawPayloadSchema>;

/** Result of a paginated pull, used by every connector. */
export const PageInfoSchema = z.object({
  cursor: z.string().nullable().default(null),
  hasMore: z.boolean().default(false),
});
export type PageInfo = z.infer<typeof PageInfoSchema>;
