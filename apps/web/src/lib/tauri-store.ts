import {
  sortRows,
  type CollectionName,
  type Collections,
  type LifeOsStore,
  type ListOptions,
} from '@lifeos/core';

/**
 * SQLite-backed store for the desktop app.
 *
 * The Rust side owns a real SQLite database with one typed table per domain
 * (see `apps/desktop/crates/lifeos-store`). This adapter is the thin bridge.
 *
 * Predicates stay on the JavaScript side — a closure cannot cross the IPC
 * boundary — so filtered reads fetch the collection and filter here, exactly
 * like the IndexedDB adapter. Ordering, limits and the external-id lookups
 * that matter for sync are pushed down to indexed SQL columns.
 */
export class TauriSqliteStore implements LifeOsStore {
  readonly kind = 'sqlite' as const;
  private invoke: (<T>(command: string, args?: Record<string, unknown>) => Promise<T>) | null =
    null;

  async init(): Promise<void> {
    const module = await import('@tauri-apps/api/core');
    this.invoke = module.invoke as <T>(
      command: string,
      args?: Record<string, unknown>,
    ) => Promise<T>;
    await this.call('store_init');
  }

  async close(): Promise<void> {
    if (this.invoke) await this.call('store_close');
    this.invoke = null;
  }

  private call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.invoke) throw new Error('TauriSqliteStore.init() must be awaited before use');
    return this.invoke<T>(command, args);
  }

  async get<K extends CollectionName>(collection: K, id: string): Promise<Collections[K] | null> {
    const row = await this.call<string | null>('store_get', { collection, id });
    return row ? (JSON.parse(row) as Collections[K]) : null;
  }

  async list<K extends CollectionName>(
    collection: K,
    options: ListOptions<Collections[K]> = {},
  ): Promise<Collections[K][]> {
    // Without a predicate the database can apply order/limit directly.
    const pushDown = !options.where;
    const raw = await this.call<string[]>('store_list', {
      collection,
      sortKey: pushDown ? (options.sort?.key ?? null) : null,
      sortDirection: pushDown ? (options.sort?.direction ?? 'asc') : null,
      limit: pushDown ? (options.limit ?? null) : null,
      offset: pushDown ? (options.offset ?? 0) : 0,
    });

    let rows = raw.map((row) => JSON.parse(row) as Collections[K]);
    if (!pushDown) {
      if (options.where) rows = rows.filter(options.where);
      if (options.sort) rows = sortRows(rows, options.sort.key, options.sort.direction ?? 'asc');
      const offset = options.offset ?? 0;
      const limit = options.limit ?? rows.length;
      rows = rows.slice(offset, offset + limit);
    }
    return rows;
  }

  async count<K extends CollectionName>(
    collection: K,
    where?: (record: Collections[K]) => boolean,
  ): Promise<number> {
    if (!where) return this.call<number>('store_count', { collection });
    const rows = await this.list(collection, { where });
    return rows.length;
  }

  async put<K extends CollectionName>(
    collection: K,
    record: Collections[K],
  ): Promise<Collections[K]> {
    await this.call('store_put', { collection, json: JSON.stringify(record) });
    return record;
  }

  async putMany<K extends CollectionName>(
    collection: K,
    records: Collections[K][],
  ): Promise<number> {
    if (records.length === 0) return 0;
    // One transaction per batch on the Rust side: a failed import must not
    // leave half the rows committed.
    await this.call('store_put_many', {
      collection,
      rows: records.map((record) => JSON.stringify(record)),
    });
    return records.length;
  }

  async delete<K extends CollectionName>(collection: K, id: string): Promise<boolean> {
    return this.call<boolean>('store_delete', { collection, id });
  }

  async deleteWhere<K extends CollectionName>(
    collection: K,
    where: (record: Collections[K]) => boolean,
  ): Promise<number> {
    const rows = await this.list(collection, { where });
    if (rows.length === 0) return 0;
    await this.call('store_delete_many', {
      collection,
      ids: rows.map((row) => (row as unknown as { id: string }).id),
    });
    return rows.length;
  }

  async clear<K extends CollectionName>(collection: K): Promise<void> {
    await this.call('store_clear', { collection });
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const value = await this.call<string | null>('store_meta_get', { key });
    return value ? (JSON.parse(value) as T) : null;
  }

  async setMeta<T>(key: string, value: T): Promise<void> {
    await this.call('store_meta_set', { key, value: JSON.stringify(value) });
  }
}
