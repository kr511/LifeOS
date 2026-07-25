import { sortRows } from './memory-store.js';
import {
  COLLECTION_NAMES,
  type CollectionName,
  type Collections,
  type LifeOsStore,
  type ListOptions,
} from './types.js';

const DB_NAME = 'lifeos';
const DB_VERSION = 1;
const META_STORE = '__meta';

/**
 * IndexedDB adapter — the PWA's offline store.
 *
 * The desktop app uses real SQLite through Tauri; in the browser IndexedDB is
 * the only durable, quota-backed option that works offline without pulling in
 * a WASM SQLite build. Filtering happens in JS after `getAll()`, which is
 * fine at personal-data scale and keeps behaviour identical to
 * {@link MemoryStore}.
 */
export class IndexedDbStore implements LifeOsStore {
  readonly kind = 'indexeddb' as const;
  private db: IDBDatabase | null = null;

  constructor(private readonly databaseName: string = DB_NAME) {}

  static isSupported(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  async init(): Promise<void> {
    if (this.db) return;
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.databaseName, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of COLLECTION_NAMES) {
          if (!db.objectStoreNames.contains(name)) {
            const store = db.createObjectStore(name, { keyPath: 'id' });
            // Indexes for the two lookups that are hot on every sync.
            store.createIndex('source', 'source', { unique: false });
            store.createIndex('externalId', 'externalId', { unique: false });
          }
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
    });
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = null;
  }

  private requireDb(): IDBDatabase {
    if (!this.db) throw new Error('IndexedDbStore.init() must be awaited before use');
    return this.db;
  }

  private run<T>(
    storeName: string,
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const tx = this.requireDb().transaction(storeName, mode);
      const request = work(tx.objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async get<K extends CollectionName>(collection: K, id: string): Promise<Collections[K] | null> {
    const value = await this.run<Collections[K] | undefined>(collection, 'readonly', (store) =>
      store.get(id),
    );
    return value ?? null;
  }

  async list<K extends CollectionName>(
    collection: K,
    options: ListOptions<Collections[K]> = {},
  ): Promise<Collections[K][]> {
    let rows = await this.run<Collections[K][]>(collection, 'readonly', (store) => store.getAll());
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
    if (!where) return this.run<number>(collection, 'readonly', (store) => store.count());
    const rows = await this.list(collection, { where });
    return rows.length;
  }

  async put<K extends CollectionName>(
    collection: K,
    record: Collections[K],
  ): Promise<Collections[K]> {
    await this.run(collection, 'readwrite', (store) => store.put(record));
    return record;
  }

  async putMany<K extends CollectionName>(
    collection: K,
    records: Collections[K][],
  ): Promise<number> {
    if (records.length === 0) return 0;
    // One transaction for the whole batch: a partial import must not leave
    // half the records committed.
    await new Promise<void>((resolve, reject) => {
      const tx = this.requireDb().transaction(collection, 'readwrite');
      const store = tx.objectStore(collection);
      for (const record of records) store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB batch write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB batch write aborted'));
    });
    return records.length;
  }

  async delete<K extends CollectionName>(collection: K, id: string): Promise<boolean> {
    const existing = await this.get(collection, id);
    if (!existing) return false;
    await this.run(collection, 'readwrite', (store) => store.delete(id));
    return true;
  }

  async deleteWhere<K extends CollectionName>(
    collection: K,
    where: (record: Collections[K]) => boolean,
  ): Promise<number> {
    const rows = await this.list(collection, { where });
    for (const row of rows) {
      await this.run(collection, 'readwrite', (store) =>
        store.delete((row as unknown as { id: string }).id),
      );
    }
    return rows.length;
  }

  async clear<K extends CollectionName>(collection: K): Promise<void> {
    await this.run(collection, 'readwrite', (store) => store.clear());
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const value = await this.run<T | undefined>(META_STORE, 'readonly', (store) => store.get(key));
    return value ?? null;
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    await this.run(META_STORE, 'readwrite', (store) => store.put(value, key));
  }
}
