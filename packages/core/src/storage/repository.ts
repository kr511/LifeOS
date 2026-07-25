import type { RawPayload } from '@lifeos/schemas';
import { dedupeKey, hashPayload } from '../util/hash.js';
import { createId, deterministicId, nowIso } from '../util/id.js';
import {
  COLLECTION_NAMES,
  type CollectionName,
  type Collections,
  type LifeOsStore,
} from './types.js';

export const LOCAL_USER_ID = 'local';

export interface UpsertResult<T> {
  record: T;
  /** `created` | `updated` | `unchanged` — drives the sync job counters. */
  outcome: 'created' | 'updated' | 'unchanged';
}

export interface ExternalUpsertInput<K extends CollectionName> {
  collection: K;
  source: string;
  sourceAccountId?: string | null;
  externalId: string | null;
  /** The upstream object, stored verbatim for debugging/re-normalisation. */
  rawPayload?: unknown;
  /** Normalised fields, without id/userId/timestamps/provenance. */
  data: Omit<
    Collections[K],
    | 'id'
    | 'userId'
    | 'createdAt'
    | 'updatedAt'
    | 'source'
    | 'sourceAccountId'
    | 'externalId'
    | 'importedAt'
    | 'lastSyncedAt'
    | 'rawPayloadHash'
  >;
}

/**
 * Typed convenience layer over a {@link LifeOsStore}.
 *
 * Its main job is idempotency. Every external record gets a deterministic id
 * derived from `source` + `externalId`, so re-running a pull updates rows
 * rather than duplicating them, and a payload hash comparison turns an
 * unchanged upstream object into a cheap no-op.
 */
export class Repository {
  constructor(
    private readonly store: LifeOsStore,
    private readonly userId: string = LOCAL_USER_ID,
  ) {}

  get raw(): LifeOsStore {
    return this.store;
  }

  get currentUserId(): string {
    return this.userId;
  }

  /** Create a LifeOS-owned record (not imported from anywhere). */
  async create<K extends CollectionName>(
    collection: K,
    data: Partial<Collections[K]> & Record<string, unknown>,
  ): Promise<Collections[K]> {
    const timestamp = nowIso();
    const record = {
      id: createId(),
      userId: this.userId,
      createdAt: timestamp,
      updatedAt: timestamp,
      ...data,
    } as Collections[K];
    return this.store.put(collection, record);
  }

  async update<K extends CollectionName>(
    collection: K,
    id: string,
    patch: Partial<Collections[K]>,
  ): Promise<Collections[K] | null> {
    const existing = await this.store.get(collection, id);
    if (!existing) return null;
    const merged = { ...existing, ...patch, updatedAt: nowIso() } as Collections[K];
    return this.store.put(collection, merged);
  }

  /**
   * Idempotent import of an externally-sourced record.
   *
   * Contract:
   *  - same (source, externalId)  → same primary key, forever
   *  - identical payload hash     → `unchanged`, nothing written
   *  - changed payload            → fields refreshed, `createdAt` preserved
   */
  async upsertExternal<K extends CollectionName>(
    input: ExternalUpsertInput<K>,
  ): Promise<UpsertResult<Collections[K]>> {
    const { collection, source, externalId, data } = input;
    const key = dedupeKey(source, externalId, input.rawPayload);
    const id = deterministicId(collection, key);
    const payloadHash = input.rawPayload === undefined ? null : hashPayload(input.rawPayload);
    const timestamp = nowIso();

    const existing = (await this.store.get(collection, id)) as
      (Collections[K] & { rawPayloadHash?: string | null; createdAt?: string }) | null;

    if (existing && payloadHash !== null && existing.rawPayloadHash === payloadHash) {
      // Upstream object is byte-identical to what we already hold. Touch the
      // sync timestamp only — no churn in the timeline, no wasted writes.
      const touched = { ...existing, lastSyncedAt: timestamp } as Collections[K];
      await this.store.put(collection, touched);
      return { record: touched, outcome: 'unchanged' };
    }

    const record = {
      ...(existing ?? {}),
      ...data,
      id,
      userId: this.userId,
      source,
      sourceAccountId: input.sourceAccountId ?? null,
      externalId,
      importedAt: existing?.createdAt
        ? ((existing as { importedAt?: string }).importedAt ?? timestamp)
        : timestamp,
      lastSyncedAt: timestamp,
      rawPayloadHash: payloadHash,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    } as Collections[K];

    await this.store.put(collection, record);

    if (input.rawPayload !== undefined && payloadHash) {
      await this.storeRawPayload({
        source,
        sourceAccountId: input.sourceAccountId ?? null,
        externalId: externalId ?? key,
        entity: collection,
        payload: input.rawPayload,
        hash: payloadHash,
      });
    }

    return { record, outcome: existing ? 'updated' : 'created' };
  }

  /** Batch variant — returns per-outcome counts for the sync job record. */
  async upsertExternalMany<K extends CollectionName>(
    inputs: ExternalUpsertInput<K>[],
  ): Promise<{ created: number; updated: number; unchanged: number; records: Collections[K][] }> {
    let created = 0;
    let updated = 0;
    let unchanged = 0;
    const records: Collections[K][] = [];
    for (const input of inputs) {
      const result = await this.upsertExternal(input);
      records.push(result.record);
      if (result.outcome === 'created') created += 1;
      else if (result.outcome === 'updated') updated += 1;
      else unchanged += 1;
    }
    return { created, updated, unchanged, records };
  }

  private async storeRawPayload(
    input: Omit<RawPayload, 'id' | 'fetchedAt'> & { hash: string },
  ): Promise<void> {
    const record: RawPayload = {
      ...input,
      id: deterministicId('rawPayloads', `${input.source}:${input.entity}:${input.externalId}`),
      fetchedAt: nowIso(),
    };
    await this.store.put('rawPayloads', record);
  }

  async findByExternalId<K extends CollectionName>(
    collection: K,
    source: string,
    externalId: string,
  ): Promise<Collections[K] | null> {
    return this.store.get(collection, deterministicId(collection, `${source}:${externalId}`));
  }

  /**
   * Remove every record a connector produced. Used by "disconnect & delete".
   *
   * Sweeps *every* collection rather than a hand-maintained list — a domain
   * added later would otherwise silently survive a deletion the user asked
   * for. `connectorAccounts` is excluded on purpose: the caller owns the
   * account's lifecycle and needs the row to record the disconnection.
   */
  async purgeSource(source: string): Promise<Record<string, number>> {
    const removed: Record<string, number> = {};
    for (const collection of COLLECTION_NAMES) {
      if (collection === 'connectorAccounts') continue;
      const count = await this.store.deleteWhere(collection, (record) => {
        const value = record as { source?: string; connectorId?: string };
        return value.source === source || value.connectorId === source;
      });
      if (count > 0) removed[collection] = count;
    }
    return removed;
  }
}
