import { describe, expect, it } from 'vitest';
import type { Task } from '@lifeos/schemas';
import { MemoryStore } from './memory-store.js';
import { Repository } from './repository.js';
import { deterministicId } from '../util/id.js';

/**
 * Storage and idempotency.
 *
 * The behaviour under test is the one that decides whether re-running a sync
 * is safe: the same upstream object must always land on the same primary key,
 * an unchanged payload must not churn, and a changed payload must update in
 * place while preserving `createdAt`.
 */

function task(overrides: Partial<Task> = {}): Task {
  const timestamp = '2026-01-01T10:00:00.000Z';
  return {
    id: 'task-1',
    userId: 'local',
    source: 'lifeos',
    sourceAccountId: null,
    externalId: null,
    importedAt: null,
    lastSyncedAt: null,
    rawPayloadHash: null,
    title: 'Testaufgabe',
    notes: null,
    status: 'todo',
    priority: 'medium',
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
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

describe('MemoryStore', () => {
  it('stores, reads and deletes records', async () => {
    const store = new MemoryStore();
    await store.init();

    await store.put('tasks', task({ id: 'a' }));
    expect(await store.get('tasks', 'a')).toMatchObject({ id: 'a' });
    expect(await store.count('tasks')).toBe(1);

    expect(await store.delete('tasks', 'a')).toBe(true);
    expect(await store.delete('tasks', 'a')).toBe(false);
    expect(await store.get('tasks', 'a')).toBeNull();
  });

  it('returns copies so callers cannot mutate stored rows', async () => {
    const store = new MemoryStore();
    await store.init();
    await store.put('tasks', task({ id: 'a', title: 'Original' }));

    const loaded = await store.get('tasks', 'a');
    loaded!.title = 'Verändert';

    expect((await store.get('tasks', 'a'))!.title).toBe('Original');
  });

  it('filters, sorts and pages', async () => {
    const store = new MemoryStore();
    await store.init();
    await store.putMany('tasks', [
      task({ id: 'a', title: 'Charlie', status: 'todo' }),
      task({ id: 'b', title: 'Alpha', status: 'done' }),
      task({ id: 'c', title: 'Bravo', status: 'todo' }),
    ]);

    const open = await store.list('tasks', {
      where: (entry) => entry.status === 'todo',
      sort: { key: 'title', direction: 'asc' },
    });
    expect(open.map((entry) => entry.title)).toEqual(['Bravo', 'Charlie']);

    const paged = await store.list('tasks', { sort: { key: 'title' }, limit: 1, offset: 1 });
    expect(paged).toHaveLength(1);
    expect(paged[0]!.title).toBe('Bravo');
  });

  it('deletes by predicate and clears collections', async () => {
    const store = new MemoryStore();
    await store.init();
    await store.putMany('tasks', [
      task({ id: 'a', source: 'github' }),
      task({ id: 'b', source: 'lifeos' }),
    ]);

    expect(await store.deleteWhere('tasks', (entry) => entry.source === 'github')).toBe(1);
    expect(await store.count('tasks')).toBe(1);

    await store.clear('tasks');
    expect(await store.count('tasks')).toBe(0);
  });

  it('round-trips meta values', async () => {
    const store = new MemoryStore();
    await store.init();
    expect(await store.getMeta('settings')).toBeNull();
    await store.setMeta('settings', { theme: 'dark' });
    expect(await store.getMeta('settings')).toEqual({ theme: 'dark' });
  });
});

describe('Repository.upsertExternal', () => {
  const data = {
    title: 'Importierte Aufgabe',
    notes: null,
    status: 'todo' as const,
    priority: 'high' as const,
    dueAt: null,
    scheduledFor: null,
    completedAt: null,
    estimateMinutes: null,
    projectId: null,
    tags: [],
    originEntity: null,
    originEntityId: null,
    privacyScope: 'cloud-synced' as const,
    metadata: {},
  };

  it('derives a stable id from source and externalId', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);

    const result = await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-42',
      rawPayload: { number: 42 },
      data,
    });

    expect(result.outcome).toBe('created');
    expect(result.record.id).toBe(deterministicId('tasks', 'github:issue-42'));
  });

  it('re-importing an unchanged payload is a no-op, not a duplicate', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);
    const payload = { number: 42, title: 'Importierte Aufgabe' };

    const first = await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-42',
      rawPayload: payload,
      data,
    });
    const second = await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-42',
      // Same content, different key order — the hash must not care.
      rawPayload: { title: 'Importierte Aufgabe', number: 42 },
      data,
    });

    expect(first.outcome).toBe('created');
    expect(second.outcome).toBe('unchanged');
    expect(await store.count('tasks')).toBe(1);
  });

  it('updates in place when the payload changed and keeps createdAt', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);

    const first = await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-42',
      rawPayload: { state: 'open' },
      data,
    });
    const second = await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-42',
      rawPayload: { state: 'closed' },
      data: { ...data, status: 'done' },
    });

    expect(second.outcome).toBe('updated');
    expect(second.record.id).toBe(first.record.id);
    expect(second.record.status).toBe('done');
    expect(second.record.createdAt).toBe(first.record.createdAt);
    expect(await store.count('tasks')).toBe(1);
  });

  it('falls back to hashing the payload when there is no external id', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);

    const row = { datum: '2026-01-01', betrag: '10,00' };
    await repository.upsertExternal({
      collection: 'tasks',
      source: 'paypal',
      externalId: null,
      rawPayload: row,
      data,
    });
    const again = await repository.upsertExternal({
      collection: 'tasks',
      source: 'paypal',
      externalId: null,
      rawPayload: row,
      data,
    });

    expect(again.outcome).toBe('unchanged');
    expect(await store.count('tasks')).toBe(1);
  });

  it('stores the raw payload alongside the normalised record', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);

    await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'issue-1',
      rawPayload: { untouched: true },
      data,
    });

    const payloads = await store.list('rawPayloads');
    expect(payloads).toHaveLength(1);
    expect(payloads[0]!.payload).toEqual({ untouched: true });
    expect(payloads[0]!.entity).toBe('tasks');
  });

  it('purges every record belonging to a connector', async () => {
    const store = new MemoryStore();
    await store.init();
    const repository = new Repository(store);

    await repository.upsertExternal({
      collection: 'tasks',
      source: 'github',
      externalId: 'a',
      rawPayload: {},
      data,
    });
    await store.put('tasks', task({ id: 'own', source: 'lifeos' }));

    const removed = await repository.purgeSource('github');
    expect(removed.tasks).toBe(1);
    expect(await store.count('tasks')).toBe(1);
    expect(await store.count('rawPayloads')).toBe(0);
  });
});
