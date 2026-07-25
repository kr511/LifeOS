import type { SyncRule, SyncState } from '@lifeos/schemas';
import {
  DEFAULT_SYNC_RULES,
  isSyncable,
  redactForSync,
  type CollectionName,
  type LifeOsStore,
} from '@lifeos/core';
import { ConflictStore, detectConflict } from './conflict.js';
import { Outbox } from './outbox.js';
import { isCloudConfigured, tryGetSupabase } from './supabase-client.js';

/**
 * Cloud sync engine.
 *
 * Scope is deliberately narrow: it pushes the outbox, pulls the entities the
 * user has enabled, and refuses to move anything a sync rule locks. It does
 * not try to be a general replication system — the desktop is the source of
 * truth, the cloud is a convenience mirror for mobile.
 */

/** Local collection name → Supabase table name. */
export const TABLE_NAMES: Partial<Record<CollectionName, string>> = {
  events: 'events',
  metrics: 'metric_samples',
  documents: 'document_index',
  tasks: 'tasks',
  projects: 'projects',
  habits: 'habits',
  habitEntries: 'habit_entries',
  goals: 'goals',
  calendarEvents: 'calendar_events',
  development: 'development_activity',
  summaries: 'daily_summaries',
  automations: 'automations',
};

export interface SyncOptions {
  /** Overrides for the default rules, as configured in the Privacy Center. */
  rules?: Partial<Record<CollectionName, SyncRule>>;
  /** Master switch from the privacy settings. */
  cloudSyncEnabled: boolean;
  userId: string;
}

export interface SyncReport {
  startedAt: string;
  finishedAt: string;
  pushed: number;
  pulled: number;
  skipped: Array<{ entity: string; reason: string }>;
  conflicts: number;
  errors: Array<{ entity: string; message: string }>;
}

export class SyncEngine {
  private readonly outbox: Outbox;
  private readonly conflicts: ConflictStore;

  constructor(
    private readonly store: LifeOsStore,
    private readonly options: SyncOptions,
  ) {
    this.outbox = new Outbox(store, options.userId);
    this.conflicts = new ConflictStore(store, options.userId);
  }

  ruleFor(entity: CollectionName): SyncRule {
    return this.options.rules?.[entity] ?? DEFAULT_SYNC_RULES[entity];
  }

  /** Entities that will actually move, for display in the Privacy Center. */
  syncableEntities(): CollectionName[] {
    if (!this.options.cloudSyncEnabled) return [];
    return (Object.keys(TABLE_NAMES) as CollectionName[]).filter((entity) => {
      const rule = this.ruleFor(entity);
      return !rule.locked && rule.cloudSyncEnabled;
    });
  }

  async state(): Promise<SyncState> {
    const [pendingOutbox, unresolvedConflicts, failingConnectors] = await Promise.all([
      this.outbox.pendingCount(),
      this.conflicts.unresolvedCount(),
      this.store.count('connectorAccounts', (account) => account.status === 'error'),
    ]);
    const lastSyncAt = await this.store.getMeta<string>('sync:lastRunAt');
    return {
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
      cloudConfigured: isCloudConfigured(),
      signedIn: false,
      lastSyncAt: lastSyncAt ?? null,
      pendingOutbox,
      unresolvedConflicts,
      failingConnectors,
    };
  }

  /**
   * Run one full cycle. Returns a report rather than throwing on the first
   * failure — one broken entity must not stop the rest from syncing.
   */
  async run(): Promise<SyncReport> {
    const startedAt = new Date().toISOString();
    const report: SyncReport = {
      startedAt,
      finishedAt: startedAt,
      pushed: 0,
      pulled: 0,
      skipped: [],
      conflicts: 0,
      errors: [],
    };

    if (!this.options.cloudSyncEnabled) {
      report.skipped.push({ entity: '*', reason: 'Cloud-Sync ist deaktiviert' });
      report.finishedAt = new Date().toISOString();
      return report;
    }

    const supabase = tryGetSupabase();
    if (!supabase) {
      report.skipped.push({ entity: '*', reason: 'Supabase ist nicht konfiguriert' });
      report.finishedAt = new Date().toISOString();
      return report;
    }

    // --- push -------------------------------------------------------------
    for (const entry of await this.outbox.due()) {
      if (entry.target !== 'cloud') continue;
      const entity = entry.entity as CollectionName;
      const table = TABLE_NAMES[entity];
      const rule = this.ruleFor(entity);

      if (!table || rule.locked || !rule.cloudSyncEnabled) {
        await this.outbox.markFailed(
          entry.id,
          `Entität "${entry.entity}" darf nicht synchronisiert werden`,
        );
        report.skipped.push({ entity: entry.entity, reason: 'Regel verbietet Cloud-Sync' });
        continue;
      }

      try {
        if (entry.operation === 'delete') {
          const { error } = await supabase.from(table).delete().eq('id', entry.entityId);
          if (error) throw new Error(error.message);
        } else {
          const payload = redactForSync(entry.payload as Record<string, unknown>, rule);
          const { error } = await supabase
            .from(table)
            .upsert({ ...payload, user_id: this.options.userId }, { onConflict: 'id' });
          if (error) throw new Error(error.message);
        }
        await this.outbox.markSent(entry.id);
        report.pushed += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await this.outbox.markFailed(entry.id, message);
        report.errors.push({ entity: entry.entity, message });
      }
    }

    // --- pull -------------------------------------------------------------
    for (const entity of this.syncableEntities()) {
      const table = TABLE_NAMES[entity];
      if (!table) continue;
      const rule = this.ruleFor(entity);
      const since =
        (await this.store.getMeta<string>(`sync:since:${entity}`)) ?? '1970-01-01T00:00:00.000Z';

      try {
        const { data, error } = await supabase
          .from(table)
          .select('*')
          .gt('updated_at', since)
          .order('updated_at', { ascending: true })
          .limit(500);
        if (error) throw new Error(error.message);

        let newest = since;
        for (const row of data ?? []) {
          const remote = row as Record<string, unknown> & { id: string; updated_at: string };
          const remoteRecord = { ...remote, updatedAt: remote.updated_at };
          const local = await this.store.get(entity, remote.id);

          if (!local) {
            if (isSyncable(rule.locked ? 'sensitive' : 'cloud-synced', rule)) {
              await this.store.put(entity, remoteRecord as never);
              report.pulled += 1;
            }
          } else {
            const decision = detectConflict({
              entity,
              entityId: remote.id,
              local: local as Record<string, unknown> & { updatedAt: string },
              remote: remoteRecord,
              baseUpdatedAt: (local as { lastSyncedAt?: string | null }).lastSyncedAt ?? null,
            });
            if (decision.kind === 'take-remote') {
              await this.store.put(entity, remoteRecord as never);
              report.pulled += 1;
            } else if (decision.kind === 'conflict') {
              await this.conflicts.record(
                {
                  entity,
                  entityId: remote.id,
                  local: local as Record<string, unknown> & { updatedAt: string },
                  remote: remoteRecord,
                  baseUpdatedAt: (local as { lastSyncedAt?: string | null }).lastSyncedAt ?? null,
                },
                decision.changedFields,
              );
              report.conflicts += 1;
            }
          }
          if (remote.updated_at > newest) newest = remote.updated_at;
        }
        await this.store.setMeta(`sync:since:${entity}`, newest);
      } catch (error) {
        report.errors.push({
          entity,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    report.finishedAt = new Date().toISOString();
    await this.store.setMeta('sync:lastRunAt', report.finishedAt);
    return report;
  }
}
