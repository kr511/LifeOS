import type { SyncConflict } from '@lifeos/schemas';
import { createId, nowIso, type LifeOsStore } from '@lifeos/core';

/**
 * Conflict detection.
 *
 * The rule the product committed to: a sync conflict is *never* resolved
 * silently. When both sides changed since the last common version we keep
 * both, record which fields differ, and let the user decide.
 */

/** Fields that are bookkeeping, not content — differences here aren't conflicts. */
const IGNORED_FIELDS = new Set([
  'updatedAt',
  'lastSyncedAt',
  'importedAt',
  'rawPayloadHash',
  'createdAt',
]);

export function changedFields(
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): string[] {
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    if (JSON.stringify(local[key] ?? null) !== JSON.stringify(remote[key] ?? null)) {
      changed.push(key);
    }
  }
  return changed.sort();
}

export interface ConflictCheckInput {
  entity: string;
  entityId: string;
  local: Record<string, unknown> & { updatedAt: string };
  remote: Record<string, unknown> & { updatedAt: string };
  /** `updatedAt` of the version the local edit was based on. */
  baseUpdatedAt: string | null;
}

export type ConflictDecision =
  | { kind: 'no-change' }
  | { kind: 'take-remote' }
  | { kind: 'take-local' }
  | { kind: 'conflict'; changedFields: string[] };

/**
 * Three-way check against the last known common version.
 *
 * Without `baseUpdatedAt` we cannot tell "the other side moved on" from
 * "I edited this" — so we fall back to the conservative answer and raise a
 * conflict whenever both timestamps differ and the content differs too.
 */
export function detectConflict(input: ConflictCheckInput): ConflictDecision {
  const fields = changedFields(input.local, input.remote);
  if (fields.length === 0) return { kind: 'no-change' };

  const localTime = Date.parse(input.local.updatedAt);
  const remoteTime = Date.parse(input.remote.updatedAt);

  if (input.baseUpdatedAt) {
    const baseTime = Date.parse(input.baseUpdatedAt);
    const localChanged = localTime > baseTime;
    const remoteChanged = remoteTime > baseTime;
    if (localChanged && remoteChanged) return { kind: 'conflict', changedFields: fields };
    if (remoteChanged) return { kind: 'take-remote' };
    if (localChanged) return { kind: 'take-local' };
    return { kind: 'no-change' };
  }

  return { kind: 'conflict', changedFields: fields };
}

export class ConflictStore {
  constructor(
    private readonly store: LifeOsStore,
    private readonly userId = 'local',
  ) {}

  async record(input: ConflictCheckInput, fields: string[]): Promise<SyncConflict> {
    const timestamp = nowIso();
    const conflict: SyncConflict = {
      id: createId(),
      userId: this.userId,
      entity: input.entity,
      entityId: input.entityId,
      localVersion: input.local,
      remoteVersion: input.remote,
      localUpdatedAt: input.local.updatedAt,
      remoteUpdatedAt: input.remote.updatedAt,
      detectedAt: timestamp,
      resolution: 'unresolved',
      resolvedAt: null,
      changedFields: fields,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.store.put('conflicts', conflict);
    return conflict;
  }

  async unresolved(): Promise<SyncConflict[]> {
    return this.store.list('conflicts', {
      where: (conflict) => conflict.resolution === 'unresolved',
      sort: { key: 'detectedAt', direction: 'desc' },
    });
  }

  async unresolvedCount(): Promise<number> {
    return this.store.count('conflicts', (conflict) => conflict.resolution === 'unresolved');
  }

  /**
   * Apply the user's decision. Returns the winning version so the caller can
   * write it back into the domain collection.
   */
  async resolve(
    id: string,
    resolution: 'keep-local' | 'keep-remote' | 'merged',
    merged?: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const conflict = await this.store.get('conflicts', id);
    if (!conflict) return null;
    await this.store.put('conflicts', {
      ...conflict,
      resolution,
      resolvedAt: nowIso(),
      updatedAt: nowIso(),
    });
    if (resolution === 'keep-local') return conflict.localVersion as Record<string, unknown>;
    if (resolution === 'keep-remote') return conflict.remoteVersion as Record<string, unknown>;
    return merged ?? null;
  }
}
