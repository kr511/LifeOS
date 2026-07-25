import { z } from 'zod';
import {
  BaseRecordFields,
  ConnectorIdSchema,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
} from './common.js';

/**
 * Connector metadata contracts.
 *
 * The manifest is the single source of truth the UI renders from: what is
 * read, what can be written, where it is stored, which scopes are needed and
 * how to disconnect. A connector that cannot honestly fill this in does not
 * ship.
 */

export const ConnectorCategory = z.enum([
  'knowledge',
  'calendar',
  'communication',
  'development',
  'infrastructure',
  'health',
  'finance',
  'media',
  'gaming',
  'browser',
  'files',
  'ai',
]);
export type ConnectorCategory = z.infer<typeof ConnectorCategory>;

/**
 * Honesty levels. `import-only` and `manual` exist precisely so we never
 * pretend an unavailable API exists.
 */
export const ConnectorStatus = z.enum([
  'official',
  'beta',
  'experimental',
  'import-only',
  'manual',
  'unavailable',
]);
export type ConnectorStatus = z.infer<typeof ConnectorStatus>;

export const ConnectorCapability = z.enum([
  'read',
  'write',
  'webhook',
  'polling',
  'import',
  'export',
  'realtime',
  'files',
  'search',
]);
export type ConnectorCapability = z.infer<typeof ConnectorCapability>;

export const AuthenticationType = z.enum([
  'none',
  'oauth2-pkce',
  'oauth2-code',
  'api-key',
  'personal-access-token',
  'bot-token',
  'local-filesystem',
  'file-import',
  'manual-entry',
]);
export type AuthenticationType = z.infer<typeof AuthenticationType>;

/** Where a connector's data physically lands. Rendered verbatim in the UI. */
export const StorageLocation = z.enum(['device-only', 'device-and-cloud', 'remote-only']);
export type StorageLocation = z.infer<typeof StorageLocation>;

export const DataFlowDescriptorSchema = z.object({
  /** e.g. "Calendar events (title, time, attendees)" */
  label: z.string(),
  entity: z.string(),
  privacyScope: PrivacyScope,
  storage: StorageLocation,
  /** Written back to the source? Only true when the connector can push. */
  writesToSource: z.boolean().default(false),
  requiresConfirmation: z.boolean().default(false),
  notes: z.string().optional(),
});
export type DataFlowDescriptor = z.infer<typeof DataFlowDescriptorSchema>;

export const ConnectorScopeSchema = z.object({
  scope: z.string(),
  reason: z.string(),
  optional: z.boolean().default(false),
});
export type ConnectorScope = z.infer<typeof ConnectorScopeSchema>;

export const ConnectorManifestSchema = z.object({
  id: ConnectorIdSchema,
  name: z.string(),
  category: ConnectorCategory,
  status: ConnectorStatus,
  authenticationType: AuthenticationType,
  capabilities: z.array(ConnectorCapability).default([]),
  description: z.string(),
  /** Honest note about what this connector cannot do. Shown in the UI. */
  limitations: z.array(z.string()).default([]),
  reads: z.array(DataFlowDescriptorSchema).default([]),
  writes: z.array(DataFlowDescriptorSchema).default([]),
  requiredScopes: z.array(ConnectorScopeSchema).default([]),
  /** Docs the user may want before connecting. */
  docsUrl: z.string().nullable().default(null),
  setupUrl: z.string().nullable().default(null),
  /** Only available in the desktop app (needs filesystem or OS keychain). */
  desktopOnly: z.boolean().default(false),
  /** Hidden unless the matching feature flag is enabled. */
  featureFlag: z.string().nullable().default(null),
  /** Poll interval hint in minutes; null when push/manual only. */
  pollIntervalMinutes: z.number().int().positive().nullable().default(null),
  rateLimit: z
    .object({
      requests: z.number().int().positive(),
      windowSeconds: z.number().int().positive(),
    })
    .nullable()
    .default(null),
  phase: z.number().int().min(1).max(4).default(1),
});
export type ConnectorManifest = z.infer<typeof ConnectorManifestSchema>;

/* -------------------------------------------------------------------------- */
/* ConnectorAccount                                                            */
/* -------------------------------------------------------------------------- */

export const ConnectorAccountStatus = z.enum([
  'disconnected',
  'connecting',
  'connected',
  'error',
  'expired',
  'rate-limited',
  'paused',
]);
export type ConnectorAccountStatus = z.infer<typeof ConnectorAccountStatus>;

export const ConnectorAccountSchema = z.object({
  ...BaseRecordFields,
  connectorId: ConnectorIdSchema,
  /** Display label, e.g. the GitHub login or the vault folder name. */
  label: z.string(),
  status: ConnectorAccountStatus.default('disconnected'),
  /**
   * Reference into the secret store — NEVER the credential itself.
   * Desktop: OS keychain entry. Web: server-side session reference.
   */
  secretRef: z.string().nullable().default(null),
  grantedScopes: z.array(z.string()).default([]),
  connectedAt: IsoDateTime.nullable().default(null),
  lastSyncedAt: IsoDateTime.nullable().default(null),
  lastSuccessAt: IsoDateTime.nullable().default(null),
  lastErrorAt: IsoDateTime.nullable().default(null),
  lastErrorMessage: z.string().nullable().default(null),
  consecutiveFailures: z.number().int().nonnegative().default(0),
  /** Non-secret settings: vault path, watched folders, calendar ids … */
  settings: MetadataSchema,
  syncEnabled: z.boolean().default(true),
  privacyScope: PrivacyScope.default('local-only'),
});
export type ConnectorAccount = z.infer<typeof ConnectorAccountSchema>;

export const ConnectorHealthSchema = z.object({
  connectorId: ConnectorIdSchema,
  accountId: z.string().nullable().default(null),
  status: ConnectorAccountStatus,
  reachable: z.boolean(),
  message: z.string(),
  checkedAt: IsoDateTime,
  lastSyncedAt: IsoDateTime.nullable().default(null),
  itemsLastSync: z.number().int().nonnegative().nullable().default(null),
  rateLimitRemaining: z.number().int().nonnegative().nullable().default(null),
  rateLimitResetAt: IsoDateTime.nullable().default(null),
});
export type ConnectorHealth = z.infer<typeof ConnectorHealthSchema>;
