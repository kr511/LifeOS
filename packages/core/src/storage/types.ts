import type {
  AgentRun,
  AuditLog,
  Automation,
  BrowserActivity,
  CalendarEvent,
  ConnectorAccount,
  DailySummary,
  DevelopmentActivity,
  DocumentIndex,
  EmailReference,
  Event,
  FinancialTransaction,
  GameActivity,
  Goal,
  Habit,
  HabitEntry,
  MediaActivity,
  Memory,
  MessageRef,
  MetricSample,
  OutboxEntry,
  PendingConfirmation,
  Project,
  RawPayload,
  SyncConflict,
  SyncCursor,
  SyncJob,
  Task,
} from '@lifeos/schemas';

/**
 * The typed collection map.
 *
 * Deliberately *not* one generic bag of rows: each domain keeps its own
 * shape, and the untouched upstream payload lives beside them in
 * `rawPayloads` for debugging and re-normalisation. Adding a domain means
 * adding a line here, and every store implementation is then forced by the
 * type system to handle it.
 */
export interface Collections {
  events: Event;
  metrics: MetricSample;
  documents: DocumentIndex;
  tasks: Task;
  projects: Project;
  habits: Habit;
  habitEntries: HabitEntry;
  goals: Goal;
  calendarEvents: CalendarEvent;
  emails: EmailReference;
  messages: MessageRef;
  transactions: FinancialTransaction;
  media: MediaActivity;
  games: GameActivity;
  development: DevelopmentActivity;
  browser: BrowserActivity;
  memories: Memory;
  summaries: DailySummary;
  automations: Automation;
  connectorAccounts: ConnectorAccount;
  syncCursors: SyncCursor;
  syncJobs: SyncJob;
  outbox: OutboxEntry;
  conflicts: SyncConflict;
  auditLogs: AuditLog;
  agentRuns: AgentRun;
  confirmations: PendingConfirmation;
  rawPayloads: RawPayload;
}

export type CollectionName = keyof Collections;

export const COLLECTION_NAMES: readonly CollectionName[] = [
  'events',
  'metrics',
  'documents',
  'tasks',
  'projects',
  'habits',
  'habitEntries',
  'goals',
  'calendarEvents',
  'emails',
  'messages',
  'transactions',
  'media',
  'games',
  'development',
  'browser',
  'memories',
  'summaries',
  'automations',
  'connectorAccounts',
  'syncCursors',
  'syncJobs',
  'outbox',
  'conflicts',
  'auditLogs',
  'agentRuns',
  'confirmations',
  'rawPayloads',
] as const;

/** German display names for the Privacy Center and export dialogs. */
export const COLLECTION_LABELS_DE: Record<CollectionName, string> = {
  events: 'Ereignisse',
  metrics: 'Messwerte',
  documents: 'Dokumente & Notizen',
  tasks: 'Aufgaben',
  projects: 'Projekte',
  habits: 'Gewohnheiten',
  habitEntries: 'Gewohnheits-Einträge',
  goals: 'Ziele',
  calendarEvents: 'Termine',
  emails: 'E-Mail-Referenzen',
  messages: 'Nachrichten',
  transactions: 'Finanztransaktionen',
  media: 'Medienaktivität',
  games: 'Spielaktivität',
  development: 'Entwicklungsaktivität',
  browser: 'Browseraktivität',
  memories: 'KI-Erinnerungen',
  summaries: 'Tagesberichte',
  automations: 'Automatisierungen',
  connectorAccounts: 'Connector-Konten',
  syncCursors: 'Sync-Cursor',
  syncJobs: 'Sync-Jobs',
  outbox: 'Ausgangswarteschlange',
  conflicts: 'Sync-Konflikte',
  auditLogs: 'Audit-Log',
  agentRuns: 'Agentenläufe',
  confirmations: 'Offene Bestätigungen',
  rawPayloads: 'Rohdaten',
};

export interface SortSpec<T> {
  key: keyof T & string;
  direction?: 'asc' | 'desc';
}

export interface ListOptions<T> {
  where?: (record: T) => boolean;
  sort?: SortSpec<T>;
  limit?: number;
  offset?: number;
}

/**
 * Storage contract shared by every backend.
 *
 * Predicates are plain functions rather than a query DSL. For a single-user
 * dataset (tens of thousands of rows at most) filtering in memory is fast
 * enough and keeps the three adapters honest with one another; the SQLite
 * adapter still uses real indexed columns for the hot paths it exposes
 * separately (`findByExternal`, date ranges).
 */
export interface LifeOsStore {
  readonly kind: 'memory' | 'indexeddb' | 'sqlite';
  init(): Promise<void>;
  close(): Promise<void>;

  get<K extends CollectionName>(collection: K, id: string): Promise<Collections[K] | null>;
  list<K extends CollectionName>(
    collection: K,
    options?: ListOptions<Collections[K]>,
  ): Promise<Collections[K][]>;
  count<K extends CollectionName>(
    collection: K,
    where?: (record: Collections[K]) => boolean,
  ): Promise<number>;

  put<K extends CollectionName>(collection: K, record: Collections[K]): Promise<Collections[K]>;
  putMany<K extends CollectionName>(collection: K, records: Collections[K][]): Promise<number>;

  delete<K extends CollectionName>(collection: K, id: string): Promise<boolean>;
  deleteWhere<K extends CollectionName>(
    collection: K,
    where: (record: Collections[K]) => boolean,
  ): Promise<number>;
  clear<K extends CollectionName>(collection: K): Promise<void>;

  /** Key/value area for settings and small bits of app state. */
  getMeta<T>(key: string): Promise<T | null>;
  setMeta<T>(key: string, value: T): Promise<void>;
}

/** Records that carry provenance can be looked up by their upstream identity. */
export interface ExternalKeyed {
  source: string;
  externalId: string | null;
  rawPayloadHash?: string | null;
}

export function hasExternalKey(record: unknown): record is ExternalKeyed {
  return typeof record === 'object' && record !== null && 'source' in record;
}
