import { describe, expect, it } from 'vitest';
import { FullTextIndex } from './fulltext.js';
import { findHighlights, normalizeToken, tokenize } from './tokenizer.js';
import { GlobalSearchIndex } from './global-search.js';
import { MemoryStore } from '../storage/memory-store.js';
import { seedDemoData } from '../demo/demo-data.js';

describe('tokenizer', () => {
  it('keeps unicode letters so German words survive', () => {
    expect(tokenize('Ernährung und Größe')).toContain('ernährung');
    expect(tokenize('Ernährung und Größe')).toContain('größe');
  });

  it('drops stop words in body text but can keep them for titles', () => {
    expect(tokenize('der die das Haus')).toEqual(['haus']);
    expect(tokenize('der die das Haus', { keepStopWords: true })).toHaveLength(4);
  });

  it('splits camel case so LifeOS also matches "life"', () => {
    const tokens = tokenize('SecondBrain');
    expect(tokens).toContain('secondbrain');
    expect(tokens).toContain('second');
    expect(tokens).toContain('brain');
  });

  it('normalises plural endings without over-shortening', () => {
    expect(normalizeToken('notizen')).toBe('notiz');
    expect(normalizeToken('tasks')).toBe('task');
    // Too short to fold safely — left alone.
    expect(normalizeToken('das')).toBe('das');
  });

  it('locates highlight spans and merges overlaps', () => {
    const spans = findHighlights('Obsidian Vault und Obsidian Notizen', ['obsidian']);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toEqual({ start: 0, end: 8 });
  });
});

describe('FullTextIndex', () => {
  const build = () => {
    const index = new FullTextIndex();
    index.addAll([
      {
        id: 'a',
        fields: [
          { name: 'title', text: 'Local-First-Architektur', boost: 3 },
          {
            name: 'body',
            text: 'Daten bleiben auf dem Gerät und werden nur bewusst synchronisiert.',
          },
        ],
        payload: { kind: 'note' },
      },
      {
        id: 'b',
        fields: [
          { name: 'title', text: 'Connector-SDK', boost: 3 },
          { name: 'body', text: 'Jede Integration implementiert dasselbe Interface.' },
        ],
      },
      {
        id: 'c',
        fields: [
          { name: 'title', text: 'Ernährung Grundlagen', boost: 3 },
          { name: 'body', text: 'Protein, Kalorien und Makronährstoffe im Alltag.' },
        ],
      },
    ]);
    return index;
  };

  it('finds documents and returns the payload', () => {
    const hits = build().search('architektur');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.id).toBe('a');
    expect(hits[0]!.payload).toEqual({ kind: 'note' });
  });

  it('ranks title matches above body matches', () => {
    const index = new FullTextIndex();
    index.add({ id: 'title-hit', fields: [{ name: 'title', text: 'Protein', boost: 3 }] });
    index.add({ id: 'body-hit', fields: [{ name: 'body', text: 'irgendwas über Protein hier' }] });

    const hits = index.search('protein');
    expect(hits[0]!.id).toBe('title-hit');
  });

  it('scores documents matching more terms higher', () => {
    const hits = build().search('protein kalorien');
    expect(hits[0]!.id).toBe('c');
  });

  it('prefix-expands the term being typed', () => {
    const hits = build().search('archi');
    expect(hits.map((hit) => hit.id)).toContain('a');
  });

  it('removes documents from the index', () => {
    const index = build();
    expect(index.size).toBe(3);
    index.remove('a');
    expect(index.size).toBe(2);
    expect(index.search('architektur')).toHaveLength(0);
  });

  it('returns nothing for an empty query', () => {
    expect(build().search('   ')).toEqual([]);
  });
});

describe('GlobalSearchIndex', () => {
  it('indexes the store and returns typed results with privacy metadata', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);

    const index = new GlobalSearchIndex();
    await index.build(store);
    expect(index.documentCount).toBeGreaterThan(0);

    const response = index.search({ query: 'connector', limit: 20 });
    expect(response.results.length).toBeGreaterThan(0);

    const hit = response.results[0]!;
    expect(hit.privacyScope).toBeTruthy();
    expect(hit.actions.length).toBeGreaterThan(0);
    expect(hit.actions[0]!.kind).toBe('navigate');
  });

  it('filters by entity and by privacy scope', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);

    const index = new GlobalSearchIndex();
    await index.build(store);

    const onlyTasks = index.search({ query: 'connector', limit: 20, entities: ['task'] });
    expect(onlyTasks.results.every((result) => result.entity === 'task')).toBe(true);

    const onlyLocal = index.search({
      query: 'connector',
      limit: 20,
      privacyScopes: ['local-only'],
    });
    expect(onlyLocal.results.every((result) => result.privacyScope === 'local-only')).toBe(true);
  });

  it('returns an empty response for a blank query rather than everything', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);
    const index = new GlobalSearchIndex();
    await index.build(store);

    expect(index.search({ query: '', limit: 10 }).results).toEqual([]);
  });
});
