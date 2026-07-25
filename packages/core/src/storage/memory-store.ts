import {
  COLLECTION_NAMES,
  type CollectionName,
  type Collections,
  type LifeOsStore,
  type ListOptions,
} from './types.js';

interface Identified {
  id: string;
}

/**
 * In-memory store.
 *
 * Used by tests, by the demo mode, and as the fallback when no persistent
 * backend is available. It is also the reference implementation: the
 * IndexedDB and SQLite adapters must behave identically, and the shared
 * conformance test suite runs against all three.
 */
export class MemoryStore implements LifeOsStore {
  readonly kind = 'memory' as const;

  private readonly data = new Map<CollectionName, Map<string, unknown>>();
  private readonly meta = new Map<string, unknown>();

  constructor() {
    for (const name of COLLECTION_NAMES) this.data.set(name, new Map());
  }

  async init(): Promise<void> {
    /* nothing to open */
  }

  async close(): Promise<void> {
    /* nothing to close */
  }

  private bucket(collection: CollectionName): Map<string, unknown> {
    let bucket = this.data.get(collection);
    if (!bucket) {
      bucket = new Map();
      this.data.set(collection, bucket);
    }
    return bucket;
  }

  async get<K extends CollectionName>(collection: K, id: string): Promise<Collections[K] | null> {
    const found = this.bucket(collection).get(id);
    return found ? (clone(found) as Collections[K]) : null;
  }

  async list<K extends CollectionName>(
    collection: K,
    options: ListOptions<Collections[K]> = {},
  ): Promise<Collections[K][]> {
    let rows = [...this.bucket(collection).values()].map((row) => clone(row)) as Collections[K][];
    if (options.where) rows = rows.filter(options.where);
    if (options.sort) rows = sortRows(rows, options.sort.key, options.sort.direction ?? 'asc');
    const offset = options.offset ?? 0;
    const limit = options.limit ?? rows.length;
    return rows.slice(offset, offset + limit);
  }

  async count<K extends CollectionName>(
    collection: K,
    where?: (record: Collections[K]) => boolean,
  ): Promise<number> {
    if (!where) return this.bucket(collection).size;
    let total = 0;
    for (const row of this.bucket(collection).values()) {
      if (where(row as Collections[K])) total += 1;
    }
    return total;
  }

  async put<K extends CollectionName>(
    collection: K,
    record: Collections[K],
  ): Promise<Collections[K]> {
    const id = (record as unknown as Identified).id;
    if (!id) throw new Error(`Cannot store a record without an id in "${collection}"`);
    this.bucket(collection).set(id, clone(record));
    return record;
  }

  async putMany<K extends CollectionName>(
    collection: K,
    records: Collections[K][],
  ): Promise<number> {
    for (const record of records) await this.put(collection, record);
    return records.length;
  }

  async delete<K extends CollectionName>(collection: K, id: string): Promise<boolean> {
    return this.bucket(collection).delete(id);
  }

  async deleteWhere<K extends CollectionName>(
    collection: K,
    where: (record: Collections[K]) => boolean,
  ): Promise<number> {
    const bucket = this.bucket(collection);
    let removed = 0;
    for (const [id, row] of [...bucket.entries()]) {
      if (where(row as Collections[K])) {
        bucket.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  async clear<K extends CollectionName>(collection: K): Promise<void> {
    this.bucket(collection).clear();
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const value = this.meta.get(key);
    return value === undefined ? null : (clone(value) as T);
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    this.meta.set(key, clone(value));
  }
}

/**
 * Structured clone so callers cannot mutate stored rows by reference — the
 * persistent adapters serialise, and the in-memory one must not be more
 * permissive or tests would pass here and fail in the browser.
 */
function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function sortRows<T>(rows: T[], key: keyof T & string, direction: 'asc' | 'desc'): T[] {
  const factor = direction === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const left = (a as Record<string, unknown>)[key];
    const right = (b as Record<string, unknown>)[key];
    if (left === right) return 0;
    if (left === null || left === undefined) return 1;
    if (right === null || right === undefined) return -1;
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * factor;
    return String(left).localeCompare(String(right)) * factor;
  });
}
