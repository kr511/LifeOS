import { COLLECTION_NAMES, type CollectionName, type LifeOsStore } from '@lifeos/core';
import { redactObject } from '@lifeos/security';

/**
 * Data export and deletion.
 *
 * Two obligations the product took on: the user can take everything with
 * them, and the user can make a connector's data disappear completely. Both
 * live here so neither can quietly drift out of sync with the storage layer.
 */

export interface ExportOptions {
  collections?: CollectionName[];
  /** Run every value through the secret/PII redactor before writing. */
  redact?: boolean;
  /** Exclude the untouched upstream payloads (they can be large). */
  includeRawPayloads?: boolean;
}

export interface ExportBundle {
  format: 'lifeos-export';
  version: 1;
  exportedAt: string;
  redacted: boolean;
  counts: Record<string, number>;
  data: Record<string, unknown[]>;
}

export async function exportData(
  store: LifeOsStore,
  options: ExportOptions = {},
): Promise<ExportBundle> {
  const collections =
    options.collections ??
    COLLECTION_NAMES.filter(
      (name) => options.includeRawPayloads !== false || name !== 'rawPayloads',
    );

  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};

  for (const collection of collections) {
    const rows = await store.list(collection, { limit: 100_000 });
    const prepared = options.redact ? rows.map((row) => redactObject(row)) : rows;
    data[collection] = prepared;
    counts[collection] = rows.length;
  }

  return {
    format: 'lifeos-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    redacted: Boolean(options.redact),
    counts,
    data,
  };
}

export function exportToJsonBlob(bundle: ExportBundle): Blob {
  return new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
}

/** Flatten one collection to CSV for spreadsheet use. */
export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((column) => escape(row[column])).join(','));
  return lines.join('\n');
}

export interface DeletionReport {
  connectorId: string;
  removed: Record<string, number>;
  secretsRemoved: number;
  totalRecords: number;
}

/**
 * Delete everything belonging to one connector: domain rows, raw payloads,
 * sync bookkeeping and the account record itself. Secrets are removed by the
 * caller through the secret store (it is the only component that can).
 */
export async function deleteConnectorData(
  store: LifeOsStore,
  connectorId: string,
): Promise<DeletionReport> {
  const removed: Record<string, number> = {};

  for (const collection of COLLECTION_NAMES) {
    const count = await store.deleteWhere(collection, (record) => {
      const value = record as { source?: string; connectorId?: string };
      return value.source === connectorId || value.connectorId === connectorId;
    });
    if (count > 0) removed[collection] = count;
  }

  await store.setMeta(`sync:since:${connectorId}`, null);

  return {
    connectorId,
    removed,
    secretsRemoved: 0,
    totalRecords: Object.values(removed).reduce((sum, count) => sum + count, 0),
  };
}
