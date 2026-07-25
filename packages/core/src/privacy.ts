import type { PrivacyFlag, PrivacyScope, SyncRule } from '@lifeos/schemas';
import type { CollectionName } from './storage/types.js';

/**
 * The privacy policy of LifeOS, expressed as data rather than as scattered
 * `if` statements.
 *
 * `DEFAULT_SYNC_RULES` is the master table rendered by the Privacy Center. A
 * `locked` entity can never be synced, no matter what the user toggles — that
 * covers the categories the product promised stay on the device: vault
 * binaries, browser history, mail bodies, raw health data, full financial
 * transactions, private memories, and every credential.
 */
export const DEFAULT_SYNC_RULES: Record<CollectionName, SyncRule> = {
  events: {
    entity: 'events',
    cloudSyncEnabled: true,
    redactedFields: ['metadata'],
    locked: false,
    reason: 'Normalised timeline entries; payload details stay local.',
  },
  metrics: {
    entity: 'metrics',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Aggregated numbers only — useful on mobile, cheap to sync.',
  },
  documents: {
    entity: 'documents',
    cloudSyncEnabled: false,
    redactedFields: ['absolutePath', 'excerpt', 'frontmatter'],
    locked: false,
    reason: 'Vault metadata may be synced; file contents never are.',
  },
  tasks: {
    entity: 'tasks',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Needed on mobile.',
  },
  projects: {
    entity: 'projects',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Needed on mobile.',
  },
  habits: {
    entity: 'habits',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Needed on mobile.',
  },
  habitEntries: {
    entity: 'habitEntries',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Needed on mobile.',
  },
  goals: {
    entity: 'goals',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Needed on mobile.',
  },
  calendarEvents: {
    entity: 'calendarEvents',
    cloudSyncEnabled: true,
    redactedFields: ['description', 'attendees'],
    locked: false,
    reason: 'Times and titles sync; descriptions and attendees are stripped.',
  },
  emails: {
    entity: 'emails',
    cloudSyncEnabled: false,
    redactedFields: ['snippet', 'fromAddress', 'toAddresses'],
    locked: true,
    reason: 'Mail content never leaves the device.',
  },
  messages: {
    entity: 'messages',
    cloudSyncEnabled: false,
    redactedFields: ['content'],
    locked: true,
    reason: 'Chat content never leaves the device.',
  },
  transactions: {
    entity: 'transactions',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Full financial transactions stay local.',
  },
  media: {
    entity: 'media',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: false,
    reason: 'Consumption history is private by default.',
  },
  games: {
    entity: 'games',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: false,
    reason: 'Playtime is private by default.',
  },
  development: {
    entity: 'development',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Public repository activity — safe to sync.',
  },
  browser: {
    entity: 'browser',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Browser history never leaves the device.',
  },
  memories: {
    entity: 'memories',
    cloudSyncEnabled: false,
    redactedFields: ['content'],
    locked: true,
    reason: 'AI memories can contain anything; they stay on the device.',
  },
  summaries: {
    entity: 'summaries',
    cloudSyncEnabled: true,
    redactedFields: ['narrative'],
    locked: false,
    reason: 'Daily headline syncs, narrative does not.',
  },
  automations: {
    entity: 'automations',
    cloudSyncEnabled: true,
    redactedFields: [],
    locked: false,
    reason: 'Rules only, no data.',
  },
  connectorAccounts: {
    entity: 'connectorAccounts',
    cloudSyncEnabled: false,
    redactedFields: ['secretRef', 'settings'],
    locked: true,
    reason: 'Account bindings and secret references never leave the device.',
  },
  syncCursors: {
    entity: 'syncCursors',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Device-local sync bookkeeping.',
  },
  syncJobs: {
    entity: 'syncJobs',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Device-local sync bookkeeping.',
  },
  outbox: {
    entity: 'outbox',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Device-local queue.',
  },
  conflicts: {
    entity: 'conflicts',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Device-local queue.',
  },
  auditLogs: {
    entity: 'auditLogs',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'The audit trail is yours alone.',
  },
  agentRuns: {
    entity: 'agentRuns',
    cloudSyncEnabled: false,
    redactedFields: ['prompt', 'response'],
    locked: true,
    reason: 'Prompts can contain anything private.',
  },
  confirmations: {
    entity: 'confirmations',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Device-local queue.',
  },
  rawPayloads: {
    entity: 'rawPayloads',
    cloudSyncEnabled: false,
    redactedFields: [],
    locked: true,
    reason: 'Unfiltered upstream payloads; debugging only, never synced.',
  },
};

export const PRIVACY_LABELS_DE: Record<PrivacyScope, string> = {
  'local-only': 'Nur lokal',
  'cloud-synced': 'Mit Cloud synchronisiert',
  external: 'Externe Quelle',
  sensitive: 'Sensibel',
  'read-only': 'Schreibgeschützt',
};

export const PRIVACY_DESCRIPTIONS_DE: Record<PrivacyScope, string> = {
  'local-only': 'Diese Daten bleiben auf diesem Gerät und werden nicht hochgeladen.',
  'cloud-synced': 'Eine normalisierte Kopie wird mit deinem Supabase-Projekt synchronisiert.',
  external: 'Die Daten liegen beim externen Dienst; LifeOS speichert nur eine Referenz.',
  sensitive: 'Besonders schützenswert: lokal verschlüsselt und niemals automatisch synchronisiert.',
  'read-only': 'LifeOS liest diese Daten, schreibt aber niemals in die Quelle zurück.',
};

export const PRIVACY_FLAG_LABELS_DE: Record<PrivacyFlag, string> = {
  sensitive: 'Sensibel',
  'read-only': 'Schreibgeschützt',
  encrypted: 'Verschlüsselt',
  redacted: 'Gekürzt',
};

/** True when a record of this scope may be uploaded at all. */
export function isSyncable(scope: PrivacyScope, rule: SyncRule | undefined): boolean {
  if (!rule || rule.locked) return false;
  if (!rule.cloudSyncEnabled) return false;
  return scope !== 'sensitive' && scope !== 'local-only';
}

/**
 * Strip fields a rule marks as redacted before a record is uploaded.
 * Returns a shallow copy — the local record keeps everything.
 */
export function redactForSync<T extends Record<string, unknown>>(record: T, rule: SyncRule): T {
  if (rule.redactedFields.length === 0) return { ...record };
  const copy: Record<string, unknown> = { ...record };
  for (const field of rule.redactedFields) {
    if (field in copy) copy[field] = null;
  }
  return copy as T;
}

/** Escalate a scope: the stricter of the two always wins. */
export function strictestScope(a: PrivacyScope, b: PrivacyScope): PrivacyScope {
  const rank: Record<PrivacyScope, number> = {
    sensitive: 4,
    'local-only': 3,
    'read-only': 2,
    external: 1,
    'cloud-synced': 0,
  };
  return rank[a] >= rank[b] ? a : b;
}

export function syncRuleFor(entity: CollectionName): SyncRule {
  return DEFAULT_SYNC_RULES[entity];
}

/** Entities that can never be synced — surfaced as a locked list in the UI. */
export function lockedEntities(): CollectionName[] {
  return (Object.keys(DEFAULT_SYNC_RULES) as CollectionName[]).filter(
    (entity) => DEFAULT_SYNC_RULES[entity].locked,
  );
}
