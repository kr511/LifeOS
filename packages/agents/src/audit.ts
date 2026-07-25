import type {
  AuditLog,
  AuditOutcome,
  AgentPermissionLevel,
  PendingConfirmation,
} from '@lifeos/schemas';
import { createId, nowIso, type LifeOsStore } from '@lifeos/core';

/**
 * Audit log.
 *
 * Every privileged action — agent run, connector write, export, deletion,
 * sync of sensitive data — leaves a row. The log answers the questions that
 * matter after the fact: which actor, which data did it see, what did it do,
 * did the user approve, and what came out.
 *
 * Append-only by policy: there is a `record` and a `complete`, but no update
 * that can rewrite what an action was.
 */

export interface AuditInput {
  actor: string;
  actorType?: AuditLog['actorType'];
  action: string;
  summary: string;
  dataSources?: string[];
  targetEntity?: string | null;
  targetEntityId?: string | null;
  permissionLevel?: AgentPermissionLevel | null;
  requiredConfirmation?: boolean;
  confirmedByUser?: boolean;
  outcome?: AuditOutcome;
  errorMessage?: string | null;
  durationMs?: number | null;
  metadata?: Record<string, unknown>;
}

export class AuditLogger {
  constructor(
    private readonly store: LifeOsStore,
    private readonly userId = 'local',
  ) {}

  async record(input: AuditInput): Promise<AuditLog> {
    const timestamp = nowIso();
    const entry: AuditLog = {
      id: createId(),
      userId: this.userId,
      actor: input.actor,
      actorType: input.actorType ?? 'user',
      action: input.action,
      dataSources: input.dataSources ?? [],
      targetEntity: input.targetEntity ?? null,
      targetEntityId: input.targetEntityId ?? null,
      summary: input.summary,
      permissionLevel: input.permissionLevel ?? null,
      requiredConfirmation: input.requiredConfirmation ?? false,
      confirmedByUser: input.confirmedByUser ?? false,
      confirmedAt: input.confirmedByUser ? timestamp : null,
      outcome: input.outcome ?? 'pending',
      occurredAt: timestamp,
      durationMs: input.durationMs ?? null,
      errorMessage: input.errorMessage ?? null,
      privacyScope: 'local-only',
      metadata: input.metadata ?? {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.put('auditLogs', entry);
    return entry;
  }

  /** Close out an entry that was recorded as `pending`. */
  async complete(
    id: string,
    outcome: AuditOutcome,
    details: { errorMessage?: string | null; durationMs?: number | null } = {},
  ): Promise<void> {
    const entry = await this.store.get('auditLogs', id);
    if (!entry) return;
    await this.store.put('auditLogs', {
      ...entry,
      outcome,
      errorMessage: details.errorMessage ?? entry.errorMessage,
      durationMs: details.durationMs ?? entry.durationMs,
      updatedAt: nowIso(),
    });
  }

  async recent(limit = 100): Promise<AuditLog[]> {
    return this.store.list('auditLogs', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit,
    });
  }

  async forActor(actor: string, limit = 100): Promise<AuditLog[]> {
    return this.store.list('auditLogs', {
      where: (entry) => entry.actor === actor,
      sort: { key: 'occurredAt', direction: 'desc' },
      limit,
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Confirmations                                                               */
/* -------------------------------------------------------------------------- */

export interface ConfirmationInput {
  actor: string;
  action: string;
  summary: string;
  preview: string;
  payload?: unknown;
  risk?: PendingConfirmation['risk'];
  expiresInMinutes?: number;
}

/**
 * Queue of actions waiting for a human.
 *
 * Nothing on this list has happened yet. The UI renders it as a blocking
 * banner, and an expired request is treated as a rejection.
 */
export class ConfirmationQueue {
  constructor(
    private readonly store: LifeOsStore,
    private readonly userId = 'local',
  ) {}

  async request(input: ConfirmationInput): Promise<PendingConfirmation> {
    const timestamp = nowIso();
    const confirmation: PendingConfirmation = {
      id: createId(),
      userId: this.userId,
      actor: input.actor,
      action: input.action,
      summary: input.summary,
      preview: input.preview,
      payload: input.payload ?? null,
      risk: input.risk ?? 'medium',
      expiresAt: input.expiresInMinutes
        ? new Date(Date.now() + input.expiresInMinutes * 60_000).toISOString()
        : null,
      status: 'pending',
      decidedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.put('confirmations', confirmation);
    return confirmation;
  }

  async pending(): Promise<PendingConfirmation[]> {
    const now = Date.now();
    const entries = await this.store.list('confirmations', {
      where: (entry) => entry.status === 'pending',
      sort: { key: 'createdAt', direction: 'asc' },
    });

    const live: PendingConfirmation[] = [];
    for (const entry of entries) {
      if (entry.expiresAt && Date.parse(entry.expiresAt) < now) {
        await this.store.put('confirmations', {
          ...entry,
          status: 'expired',
          decidedAt: nowIso(),
          updatedAt: nowIso(),
        });
      } else {
        live.push(entry);
      }
    }
    return live;
  }

  async decide(id: string, approved: boolean): Promise<PendingConfirmation | null> {
    const entry = await this.store.get('confirmations', id);
    if (!entry || entry.status !== 'pending') return null;
    const updated: PendingConfirmation = {
      ...entry,
      status: approved ? 'approved' : 'rejected',
      decidedAt: nowIso(),
      updatedAt: nowIso(),
    };
    await this.store.put('confirmations', updated);
    return updated;
  }
}
