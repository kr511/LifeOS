import type {
  AuthenticationType,
  ConnectorAccount,
  ConnectorCapability,
  ConnectorCategory,
  ConnectorHealth,
  ConnectorManifest,
  ConnectorScope,
  ConnectorStatus,
} from '@lifeos/schemas';
import { createId, nowIso } from '@lifeos/core';
import { safeErrorMessage } from '@lifeos/security';
import {
  ConnectorError,
  NotImplementedInThisPhaseError,
  type Connector,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
  type PushAction,
  type PushResult,
} from './types.js';

/**
 * Base class with the behaviour every connector shares.
 *
 * Subclasses override only what they actually implement; everything else
 * fails loudly with "in dieser Phase nicht implementiert" rather than
 * pretending to work. That is what keeps the Integrations page honest.
 */
export abstract class BaseConnector implements Connector {
  abstract readonly manifest: ConnectorManifest;

  get id(): string {
    return this.manifest.id;
  }
  get name(): string {
    return this.manifest.name;
  }
  get category(): ConnectorCategory {
    return this.manifest.category;
  }
  get status(): ConnectorStatus {
    return this.manifest.status;
  }
  get authenticationType(): AuthenticationType {
    return this.manifest.authenticationType;
  }
  get capabilities(): ConnectorCapability[] {
    return this.manifest.capabilities;
  }

  getRequiredScopes(): ConnectorScope[] {
    return this.manifest.requiredScopes;
  }

  async connect(_context: ConnectorContext, _input: ConnectInput): Promise<ConnectResult> {
    return {
      kind: 'failed',
      message: `${this.name} kann in dieser Version nicht verbunden werden.`,
    };
  }

  /**
   * Default disconnect: drop the credential, mark the account disconnected
   * and optionally purge every record the connector produced.
   */
  async disconnect(
    context: ConnectorContext,
    options: { deleteData?: boolean } = {},
  ): Promise<void> {
    const account = context.account;
    if (account?.secretRef) {
      await context.secrets.delete(account.secretRef).catch(() => false);
    }
    await context.secrets.deleteForConnector(this.id).catch(() => 0);

    if (account) {
      await context.store.put('connectorAccounts', {
        ...account,
        status: 'disconnected',
        secretRef: null,
        grantedScopes: [],
        lastErrorMessage: null,
        updatedAt: nowIso(),
      });
    }

    let removed = 0;
    if (options.deleteData) {
      const result = await context.repository.purgeSource(this.id);
      removed = Object.values(result).reduce((sum, count) => sum + count, 0);
    }

    await context.audit({
      action: 'connector.disconnect',
      summary: options.deleteData
        ? `${this.name} getrennt, ${removed} Datensätze gelöscht`
        : `${this.name} getrennt`,
      dataSources: [this.id],
      outcome: 'success',
    });
  }

  async testConnection(context: ConnectorContext): Promise<ConnectorHealth> {
    return this.getHealth(context);
  }

  async pull(_context: ConnectorContext, _options?: PullOptions): Promise<PullResult[]> {
    throw new NotImplementedInThisPhaseError(
      this.id,
      `${this.name} liest in dieser Version keine Daten.`,
    );
  }

  async push(_context: ConnectorContext, action: PushAction): Promise<PushResult> {
    return {
      ok: false,
      message: `${this.name} unterstützt die Aktion "${action.type}" nicht.`,
    };
  }

  normalize(raw: unknown, _entity: string): unknown {
    return raw;
  }

  async refreshAuthentication(_context: ConnectorContext): Promise<boolean> {
    return false;
  }

  async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const account = context.account;
    return {
      connectorId: this.id,
      accountId: account?.id ?? null,
      status: account?.status ?? 'disconnected',
      reachable: false,
      message: account
        ? account.lastErrorMessage ?? 'Verbunden'
        : 'Nicht verbunden',
      checkedAt: nowIso(),
      lastSyncedAt: account?.lastSyncedAt ?? null,
      itemsLastSync: null,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Helpers for subclasses                                                  */
  /* ---------------------------------------------------------------------- */

  protected emptyResult(entity: string, warnings: string[] = []): PullResult {
    return {
      entity,
      itemsRead: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      cursor: null,
      hasMore: false,
      warnings,
    };
  }

  protected async createAccount(
    context: ConnectorContext,
    input: {
      label: string;
      secretRef?: string | null;
      grantedScopes?: string[];
      settings?: Record<string, unknown>;
    },
  ): Promise<ConnectorAccount> {
    const timestamp = nowIso();
    const existing = context.account;
    const account: ConnectorAccount = {
      id: existing?.id ?? createId(),
      userId: context.repository.currentUserId,
      connectorId: this.id,
      label: input.label,
      status: 'connected',
      secretRef: input.secretRef ?? null,
      grantedScopes: input.grantedScopes ?? [],
      connectedAt: existing?.connectedAt ?? timestamp,
      lastSyncedAt: existing?.lastSyncedAt ?? null,
      lastSuccessAt: timestamp,
      lastErrorAt: null,
      lastErrorMessage: null,
      consecutiveFailures: 0,
      settings: { ...(existing?.settings ?? {}), ...(input.settings ?? {}) },
      syncEnabled: true,
      privacyScope: 'local-only',
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };
    await context.store.put('connectorAccounts', account);
    return account;
  }

  /** Persist a failure on the account so the error centre can show it. */
  protected async recordFailure(context: ConnectorContext, error: unknown): Promise<void> {
    const account = context.account;
    if (!account) return;
    const message = safeErrorMessage(error);
    const isAuth = error instanceof ConnectorError && error.options.kind === 'auth';
    const isRateLimit = error instanceof ConnectorError && error.options.kind === 'rate-limit';
    await context.store.put('connectorAccounts', {
      ...account,
      status: isAuth ? 'expired' : isRateLimit ? 'rate-limited' : 'error',
      lastErrorAt: nowIso(),
      lastErrorMessage: message,
      consecutiveFailures: account.consecutiveFailures + 1,
      updatedAt: nowIso(),
    });
  }

  protected async recordSuccess(context: ConnectorContext, items: number): Promise<void> {
    const account = context.account;
    if (!account) return;
    const timestamp = nowIso();
    await context.store.put('connectorAccounts', {
      ...account,
      status: 'connected',
      lastSyncedAt: timestamp,
      lastSuccessAt: timestamp,
      lastErrorAt: null,
      lastErrorMessage: null,
      consecutiveFailures: 0,
      settings: { ...account.settings, lastItemCount: items },
      updatedAt: timestamp,
    });
  }

  protected requireDesktop(context: ConnectorContext): void {
    if (!context.platform.capabilities.filesystem) {
      throw new ConnectorError(
        `${this.name} benötigt die Desktop-App (Dateisystemzugriff).`,
        { connectorId: this.id, kind: 'not-supported', retryable: false },
      );
    }
  }
}
