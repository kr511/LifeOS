import type { OutboxEntry, OutboxOperation } from '@lifeos/schemas';
import { createId, nowIso, type LifeOsStore } from '@lifeos/core';

/**
 * Offline outbox.
 *
 * The desktop app stays fully usable without a network. Every mutation that
 * needs to reach somewhere else — Supabase, or a connector's write API —
 * lands here first and drains later. Two rules make it safe:
 *
 *  1. Entries that touch the outside world start as `awaiting-confirmation`
 *     and never leave the device until the user approves them.
 *  2. `baseUpdatedAt` records the version the change was made against, so a
 *     concurrent remote edit is detected as a conflict rather than clobbered.
 */

export interface EnqueueInput {
  entity: string;
  entityId: string;
  operation: OutboxOperation;
  payload: unknown;
  target?: string;
  requiresConfirmation?: boolean;
  baseUpdatedAt?: string | null;
}

export class Outbox {
  constructor(
    private readonly store: LifeOsStore,
    private readonly userId = 'local',
  ) {}

  async enqueue(input: EnqueueInput): Promise<OutboxEntry> {
    const timestamp = nowIso();
    const requiresConfirmation = input.requiresConfirmation ?? false;
    const entry: OutboxEntry = {
      id: createId(),
      userId: this.userId,
      entity: input.entity,
      entityId: input.entityId,
      operation: input.operation,
      payload: input.payload,
      target: input.target ?? 'cloud',
      requiresConfirmation,
      confirmedAt: null,
      attempts: 0,
      nextAttemptAt: timestamp,
      lastError: null,
      status: requiresConfirmation ? 'awaiting-confirmation' : 'pending',
      baseUpdatedAt: input.baseUpdatedAt ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.put('outbox', entry);
    return entry;
  }

  /** Entries that are ready to send right now (confirmed, backoff elapsed). */
  async due(now: Date = new Date()): Promise<OutboxEntry[]> {
    return this.store.list('outbox', {
      where: (entry) =>
        entry.status === 'pending' &&
        (!entry.nextAttemptAt || Date.parse(entry.nextAttemptAt) <= now.getTime()),
      sort: { key: 'createdAt', direction: 'asc' },
    });
  }

  async pendingCount(): Promise<number> {
    return this.store.count('outbox', (entry) => entry.status !== 'sent');
  }

  async awaitingConfirmation(): Promise<OutboxEntry[]> {
    return this.store.list('outbox', {
      where: (entry) => entry.status === 'awaiting-confirmation',
      sort: { key: 'createdAt', direction: 'asc' },
    });
  }

  async confirm(id: string): Promise<OutboxEntry | null> {
    const entry = await this.store.get('outbox', id);
    if (!entry || entry.status !== 'awaiting-confirmation') return null;
    const updated: OutboxEntry = {
      ...entry,
      status: 'pending',
      confirmedAt: nowIso(),
      updatedAt: nowIso(),
    };
    await this.store.put('outbox', updated);
    return updated;
  }

  async reject(id: string): Promise<boolean> {
    return this.store.delete('outbox', id);
  }

  async markSent(id: string): Promise<void> {
    const entry = await this.store.get('outbox', id);
    if (!entry) return;
    await this.store.put('outbox', {
      ...entry,
      status: 'sent',
      lastError: null,
      updatedAt: nowIso(),
    });
  }

  /**
   * Record a failure and schedule the next attempt with exponential backoff
   * plus jitter (2s, 4s, 8s … capped at 5 minutes). After 8 attempts the
   * entry stops retrying and surfaces in the error centre.
   */
  async markFailed(id: string, error: string): Promise<OutboxEntry | null> {
    const entry = await this.store.get('outbox', id);
    if (!entry) return null;
    const attempts = entry.attempts + 1;
    const exhausted = attempts >= 8;
    const updated: OutboxEntry = {
      ...entry,
      attempts,
      lastError: error,
      status: exhausted ? 'failed' : 'pending',
      nextAttemptAt: exhausted ? null : new Date(Date.now() + backoffMs(attempts)).toISOString(),
      updatedAt: nowIso(),
    };
    await this.store.put('outbox', updated);
    return updated;
  }

  async clearSent(): Promise<number> {
    return this.store.deleteWhere('outbox', (entry) => entry.status === 'sent');
  }
}

export function backoffMs(attempt: number, baseMs = 2000, capMs = 300_000): number {
  const exponential = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  // Full jitter: avoids a thundering herd when several connectors recover
  // at the same moment after the machine comes back online.
  return Math.round(exponential / 2 + Math.random() * (exponential / 2));
}
