import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  DEFAULT_SYNC_RULES,
  isSyncable,
  redactForSync,
  lockedEntities,
} from '@lifeos/core';
import { backoffMs, Outbox } from './outbox.js';
import { changedFields, ConflictStore, detectConflict } from './conflict.js';
import { exportData, toCsv } from './export.js';
import { isCloudConfigured, configureCloud } from './supabase-client.js';

async function store() {
  const value = new MemoryStore();
  await value.init();
  return value;
}

describe('outbox', () => {
  it('queues a change and reports it as due', async () => {
    const outbox = new Outbox(await store());
    await outbox.enqueue({ entity: 'tasks', entityId: 't1', operation: 'update', payload: {} });

    const due = await outbox.due();
    expect(due).toHaveLength(1);
    expect(due[0]!.status).toBe('pending');
  });

  it('holds confirmation-required entries back until approved', async () => {
    const memory = await store();
    const outbox = new Outbox(memory);
    const entry = await outbox.enqueue({
      entity: 'calendarEvents',
      entityId: 'c1',
      operation: 'create',
      payload: {},
      requiresConfirmation: true,
    });

    expect(entry.status).toBe('awaiting-confirmation');
    expect(await outbox.due()).toHaveLength(0);
    expect(await outbox.awaitingConfirmation()).toHaveLength(1);

    await outbox.confirm(entry.id);
    expect(await outbox.due()).toHaveLength(1);
  });

  it('rejecting removes the entry entirely', async () => {
    const outbox = new Outbox(await store());
    const entry = await outbox.enqueue({
      entity: 'calendarEvents',
      entityId: 'c1',
      operation: 'create',
      payload: {},
      requiresConfirmation: true,
    });
    expect(await outbox.reject(entry.id)).toBe(true);
    expect(await outbox.pendingCount()).toBe(0);
  });

  it('backs off after a failure and gives up after eight attempts', async () => {
    const outbox = new Outbox(await store());
    const entry = await outbox.enqueue({
      entity: 'tasks',
      entityId: 't1',
      operation: 'update',
      payload: {},
    });

    const failed = await outbox.markFailed(entry.id, 'network');
    expect(failed!.attempts).toBe(1);
    expect(failed!.status).toBe('pending');
    expect(failed!.nextAttemptAt).not.toBeNull();

    let current = failed!;
    for (let i = 0; i < 7; i += 1) {
      current = (await outbox.markFailed(entry.id, 'network'))!;
    }
    expect(current.status).toBe('failed');
    expect(current.nextAttemptAt).toBeNull();
  });

  it('grows the delay exponentially and caps it', () => {
    expect(backoffMs(1, 1000, 60_000)).toBeLessThanOrEqual(1000);
    expect(backoffMs(4, 1000, 60_000)).toBeGreaterThan(backoffMs(1, 1000, 60_000));
    expect(backoffMs(20, 1000, 60_000)).toBeLessThanOrEqual(60_000);
  });

  it('clears sent entries', async () => {
    const outbox = new Outbox(await store());
    const entry = await outbox.enqueue({
      entity: 'tasks',
      entityId: 't1',
      operation: 'update',
      payload: {},
    });
    await outbox.markSent(entry.id);
    expect(await outbox.pendingCount()).toBe(0);
    expect(await outbox.clearSent()).toBe(1);
  });
});

describe('conflict detection', () => {
  const base = '2026-03-01T10:00:00.000Z';

  it('reports no change when only bookkeeping fields differ', () => {
    const decision = detectConflict({
      entity: 'tasks',
      entityId: 't1',
      local: { title: 'A', updatedAt: base, lastSyncedAt: base },
      remote: { title: 'A', updatedAt: '2026-03-02T10:00:00.000Z' },
      baseUpdatedAt: base,
    });
    expect(decision.kind).toBe('no-change');
  });

  it('takes the remote version when only the remote moved on', () => {
    const decision = detectConflict({
      entity: 'tasks',
      entityId: 't1',
      local: { title: 'A', updatedAt: base },
      remote: { title: 'B', updatedAt: '2026-03-02T10:00:00.000Z' },
      baseUpdatedAt: base,
    });
    expect(decision.kind).toBe('take-remote');
  });

  it('takes the local version when only the local moved on', () => {
    const decision = detectConflict({
      entity: 'tasks',
      entityId: 't1',
      local: { title: 'B', updatedAt: '2026-03-02T10:00:00.000Z' },
      remote: { title: 'A', updatedAt: base },
      baseUpdatedAt: base,
    });
    expect(decision.kind).toBe('take-local');
  });

  it('raises a conflict when both sides changed, naming the fields', () => {
    const decision = detectConflict({
      entity: 'tasks',
      entityId: 't1',
      local: { title: 'Lokal', status: 'todo', updatedAt: '2026-03-03T10:00:00.000Z' },
      remote: { title: 'Remote', status: 'todo', updatedAt: '2026-03-02T10:00:00.000Z' },
      baseUpdatedAt: base,
    });
    expect(decision.kind).toBe('conflict');
    if (decision.kind === 'conflict') expect(decision.changedFields).toEqual(['title']);
  });

  it('errs toward a conflict when there is no common base version', () => {
    const decision = detectConflict({
      entity: 'tasks',
      entityId: 't1',
      local: { title: 'Lokal', updatedAt: base },
      remote: { title: 'Remote', updatedAt: base },
      baseUpdatedAt: null,
    });
    expect(decision.kind).toBe('conflict');
  });

  it('ignores timestamps when diffing fields', () => {
    expect(changedFields({ a: 1, updatedAt: 'x' }, { a: 1, updatedAt: 'y' })).toEqual([]);
    expect(changedFields({ a: 1 }, { a: 2 })).toEqual(['a']);
  });

  it('keeps both versions until the user decides', async () => {
    const memory = await store();
    const conflicts = new ConflictStore(memory);
    const recorded = await conflicts.record(
      {
        entity: 'tasks',
        entityId: 't1',
        local: { title: 'Lokal', updatedAt: base },
        remote: { title: 'Remote', updatedAt: base },
        baseUpdatedAt: null,
      },
      ['title'],
    );

    expect(await conflicts.unresolvedCount()).toBe(1);
    const winner = await conflicts.resolve(recorded.id, 'keep-local');
    expect(winner).toMatchObject({ title: 'Lokal' });
    expect(await conflicts.unresolvedCount()).toBe(0);
  });
});

describe('privacy rules', () => {
  it('locks the categories that promised to stay on the device', () => {
    const locked = lockedEntities();
    for (const entity of [
      'emails',
      'browser',
      'transactions',
      'memories',
      'auditLogs',
      'rawPayloads',
    ]) {
      expect(locked).toContain(entity);
    }
  });

  it('never considers a locked entity syncable, whatever the scope', () => {
    expect(isSyncable('cloud-synced', DEFAULT_SYNC_RULES.browser)).toBe(false);
    expect(isSyncable('cloud-synced', DEFAULT_SYNC_RULES.emails)).toBe(false);
  });

  it('never syncs a sensitive record even from an unlocked entity', () => {
    expect(isSyncable('sensitive', DEFAULT_SYNC_RULES.events)).toBe(false);
    expect(isSyncable('local-only', DEFAULT_SYNC_RULES.events)).toBe(false);
    expect(isSyncable('cloud-synced', DEFAULT_SYNC_RULES.events)).toBe(true);
  });

  it('strips redacted fields before upload without touching the local copy', () => {
    const record = { id: 'a', title: 'Termin', description: 'privat', attendees: ['x'] };
    const redacted = redactForSync(record, DEFAULT_SYNC_RULES.calendarEvents);

    expect(redacted.description).toBeNull();
    expect(redacted.attendees).toBeNull();
    expect(redacted.title).toBe('Termin');
    expect(record.description).toBe('privat');
  });

  it('documents a reason for every rule', () => {
    for (const rule of Object.values(DEFAULT_SYNC_RULES)) {
      expect(rule.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('export', () => {
  it('exports every collection with counts', async () => {
    const memory = await store();
    await memory.put('tasks', {
      id: 't1',
      userId: 'local',
      source: 'lifeos',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      title: 'Export',
      notes: null,
      status: 'todo',
      priority: 'none',
      dueAt: null,
      scheduledFor: null,
      completedAt: null,
      estimateMinutes: null,
      projectId: null,
      tags: [],
      originEntity: null,
      originEntityId: null,
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const bundle = await exportData(memory, { includeRawPayloads: false });
    expect(bundle.format).toBe('lifeos-export');
    expect(bundle.counts.tasks).toBe(1);
    expect(bundle.redacted).toBe(false);
  });

  it('can redact the export', async () => {
    const memory = await store();
    await memory.setMeta('x', 1);
    const bundle = await exportData(memory, { redact: true });
    expect(bundle.redacted).toBe(true);
  });

  it('renders CSV with escaping', () => {
    const csv = toCsv([{ a: 'x,y', b: 'sagte "hi"' }]);
    expect(csv.split('\n')[0]).toBe('a,b');
    expect(csv).toContain('"x,y"');
    expect(csv).toContain('"sagte ""hi"""');
  });

  it('returns an empty string for no rows', () => {
    expect(toCsv([])).toBe('');
  });
});

describe('cloud configuration', () => {
  it('is optional — the app runs with no Supabase project', () => {
    configureCloud(null);
    expect(isCloudConfigured()).toBe(false);

    configureCloud({ url: 'https://x.supabase.co', anonKey: 'anon' });
    expect(isCloudConfigured()).toBe(true);

    configureCloud(null);
  });
});
