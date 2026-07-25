import type {
  ConnectorAccount,
  ConnectorCapability,
  ConnectorCategory,
  ConnectorHealth,
  ConnectorManifest,
  ConnectorScope,
  ConnectorStatus,
  AuthenticationType,
} from '@lifeos/schemas';
import type { LifeOsStore, PlatformBridge, Repository } from '@lifeos/core';
import type { SecretStore } from '@lifeos/security';

/**
 * Connector SDK.
 *
 * Every integration — real API, file import or manual entry — implements the
 * same interface. That is what lets the Integrations page render a uniform,
 * honest card for each one, and what stops a half-finished integration from
 * inventing its own conventions.
 */

export interface ConnectorContext {
  /** Typed storage with idempotent upserts. */
  repository: Repository;
  store: LifeOsStore;
  secrets: SecretStore;
  /** Filesystem / keychain access; throws on the web for desktop-only calls. */
  platform: PlatformBridge;
  /** The account being operated on, or null before the first connect. */
  account: ConnectorAccount | null;
  /** Injectable so connectors can be unit-tested without network access. */
  fetch: typeof globalThis.fetch;
  now: () => Date;
  /** Records a privileged action in the audit log. */
  audit: (entry: AuditEntryInput) => Promise<void>;
  /** Resolves a user confirmation. Returns false when the user declines. */
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  /** Non-secret configuration for this account (paths, calendar ids, …). */
  settings: Record<string, unknown>;
}

export interface AuditEntryInput {
  action: string;
  summary: string;
  dataSources?: string[];
  targetEntity?: string | null;
  targetEntityId?: string | null;
  outcome?: 'success' | 'failed' | 'denied' | 'cancelled' | 'pending';
  requiredConfirmation?: boolean;
  confirmedByUser?: boolean;
  errorMessage?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ConfirmationRequest {
  action: string;
  summary: string;
  /** Human-readable preview — a diff, the mail body, the affected files. */
  preview: string;
  risk?: 'low' | 'medium' | 'high';
  payload?: unknown;
}

/* -------------------------------------------------------------------------- */
/* Connect                                                                     */
/* -------------------------------------------------------------------------- */

export type ConnectInput =
  | { kind: 'token'; token: string; label?: string }
  | { kind: 'oauth-callback'; code: string; state: string; verifier: string }
  | { kind: 'oauth-start' }
  | { kind: 'directory'; path: string }
  | { kind: 'file-import'; fileName: string; contents: string; mapping?: Record<string, string> }
  | { kind: 'manual'; values: Record<string, unknown> };

export type ConnectResult =
  | { kind: 'connected'; account: ConnectorAccount }
  /** The caller must open `url` and come back with the callback params. */
  | { kind: 'redirect'; url: string; state: string; verifier: string }
  | { kind: 'failed'; message: string };

/* -------------------------------------------------------------------------- */
/* Pull / push                                                                 */
/* -------------------------------------------------------------------------- */

export interface PullOptions {
  cursor?: string | null;
  /** Only fetch data newer than this, when the API supports it. */
  since?: string | null;
  limit?: number;
  /** Entities to pull; defaults to everything the connector supports. */
  entities?: string[];
}

export interface PullResult {
  entity: string;
  itemsRead: number;
  created: number;
  updated: number;
  unchanged: number;
  cursor: string | null;
  hasMore: boolean;
  /** Non-fatal problems: partial data, missing scope, private profile … */
  warnings: string[];
}

export interface PushAction {
  type: string;
  payload: unknown;
}

export interface PushResult {
  ok: boolean;
  message: string;
  externalId?: string | null;
  /** Set when the action was queued for confirmation instead of executed. */
  awaitingConfirmation?: boolean;
}

/* -------------------------------------------------------------------------- */
/* The interface                                                               */
/* -------------------------------------------------------------------------- */

export interface Connector {
  readonly id: string;
  readonly name: string;
  readonly category: ConnectorCategory;
  readonly status: ConnectorStatus;
  readonly authenticationType: AuthenticationType;
  readonly capabilities: ConnectorCapability[];
  readonly manifest: ConnectorManifest;

  connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult>;
  disconnect(context: ConnectorContext, options?: { deleteData?: boolean }): Promise<void>;
  testConnection(context: ConnectorContext): Promise<ConnectorHealth>;
  pull(context: ConnectorContext, options?: PullOptions): Promise<PullResult[]>;
  push(context: ConnectorContext, action: PushAction): Promise<PushResult>;
  normalize(raw: unknown, entity: string): unknown;
  refreshAuthentication(context: ConnectorContext): Promise<boolean>;
  getHealth(context: ConnectorContext): Promise<ConnectorHealth>;
  getRequiredScopes(): ConnectorScope[];
}

export class ConnectorError extends Error {
  constructor(
    message: string,
    readonly options: {
      connectorId: string;
      /** `auth` errors prompt a reconnect; `rate-limit` triggers backoff. */
      kind: 'auth' | 'rate-limit' | 'network' | 'not-supported' | 'config' | 'upstream';
      retryable?: boolean;
      retryAfterSeconds?: number | null;
    },
  ) {
    super(message);
    this.name = 'ConnectorError';
  }
}

export class NotImplementedInThisPhaseError extends ConnectorError {
  constructor(connectorId: string, detail: string) {
    super(detail, { connectorId, kind: 'not-supported', retryable: false });
    this.name = 'NotImplementedInThisPhaseError';
  }
}
