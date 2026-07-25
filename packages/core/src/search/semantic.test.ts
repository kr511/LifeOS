import { describe, expect, it } from 'vitest';
import {
  cosineSimilarity,
  fuseRankings,
  localEmbedding,
  LocalEmbeddingProvider,
  LOCAL_VECTOR_DIMENSIONS,
  normalizeVector,
  VectorIndex,
} from './semantic.js';

describe('local embeddings', () => {
  it('produces a unit vector of the declared size', () => {
    const vector = localEmbedding('Ernährungsplan für die Woche');
    expect(vector).toHaveLength(LOCAL_VECTOR_DIMENSIONS);

    let norm = 0;
    for (const value of vector) norm += value * value;
    expect(Math.sqrt(norm)).toBeCloseTo(1, 5);
  });

  it('returns a zero vector for input with no tokens rather than throwing', () => {
    const vector = localEmbedding('   ');
    expect(vector.every((value) => value === 0)).toBe(true);
    expect(cosineSimilarity(vector, vector)).toBe(0);
  });

  it('is deterministic', () => {
    expect([...localEmbedding('LifeOS')]).toEqual([...localEmbedding('LifeOS')]);
  });

  it('scores a morphological variant above an unrelated word', () => {
    const query = localEmbedding('Ernährung');
    const related = cosineSimilarity(query, localEmbedding('Ernährungsplan'));
    const unrelated = cosineSimilarity(query, localEmbedding('Deployment Pipeline'));
    expect(related).toBeGreaterThan(unrelated);
  });

  it('tolerates a typo', () => {
    const query = localEmbedding('Kalorien');
    const typo = cosineSimilarity(query, localEmbedding('Kalorein'));
    const unrelated = cosineSimilarity(query, localEmbedding('Pull Request'));
    expect(typo).toBeGreaterThan(unrelated);
  });

  it('does not pretend to understand meaning', () => {
    // Synonyms with no shared characters score no better than noise. This is
    // the documented limit of the free backend, asserted so it stays honest.
    const similarity = cosineSimilarity(localEmbedding('Auto'), localEmbedding('Fahrzeug'));
    expect(similarity).toBeLessThan(0.3);
  });

  it('normalises an externally supplied vector', () => {
    const vector = normalizeVector([3, 4]);
    expect(cosineSimilarity(vector, vector)).toBeCloseTo(1, 6);
  });

  it('returns 0 for vectors of different length instead of reading past the end', () => {
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
  });
});

describe('vector index', () => {
  const documents = [
    { id: 'a', text: 'Ernährungsplan Protein Kalorien', payload: { title: 'Ernährung' } },
    { id: 'b', text: 'GitHub Pull Request Review', payload: { title: 'Entwicklung' } },
    { id: 'c', text: 'Schlaf Erholung Regeneration', payload: { title: 'Schlaf' } },
  ];

  it('ranks the closest document first', async () => {
    const index = new VectorIndex();
    await index.build(documents, new LocalEmbeddingProvider());
    expect(index.size).toBe(3);
    expect(index.backend).toBe('local');

    const hits = await index.query('Kalorien', new LocalEmbeddingProvider(), 3, 0);
    expect(hits[0]?.id).toBe('a');
    expect(hits[0]?.payload).toEqual({ title: 'Ernährung' });
  });

  it('drops hits below the similarity floor', async () => {
    const index = new VectorIndex();
    await index.build(documents, new LocalEmbeddingProvider());
    const hits = await index.query('Kalorien', new LocalEmbeddingProvider(), 10, 0.99);
    expect(hits).toHaveLength(0);
  });

  it('returns nothing before it has been built', async () => {
    const index = new VectorIndex();
    expect(await index.query('irgendwas', new LocalEmbeddingProvider())).toEqual([]);
  });

  it('clears completely on rebuild', async () => {
    const index = new VectorIndex();
    await index.build(documents, new LocalEmbeddingProvider());
    await index.build([documents[0]!], new LocalEmbeddingProvider());
    expect(index.size).toBe(1);
  });
});

describe('rank fusion', () => {
  it('puts a document found by both retrievers on top', () => {
    const fused = fuseRankings(
      [
        { id: 'keyword-only', score: 9 },
        { id: 'both', score: 4 },
      ],
      [
        { id: 'vector-only', score: 0.9 },
        { id: 'both', score: 0.8 },
      ],
    );
    expect(fused[0]?.id).toBe('both');
    expect(fused[0]?.inKeyword).toBe(true);
    expect(fused[0]?.inVector).toBe(true);
  });

  it('ignores the raw score scale, which is the point of fusing ranks', () => {
    // BM25 in the thousands must not swamp a cosine similarity below 1.
    const fused = fuseRankings(
      [{ id: 'huge', score: 100_000 }],
      [
        { id: 'tiny', score: 0.4 },
        { id: 'huge', score: 0.1 },
      ],
      { keywordWeight: 0.5 },
    );
    expect(fused[0]?.id).toBe('huge');
    expect(fused.find((entry) => entry.id === 'tiny')).toBeDefined();
  });

  it('honours the keyword weight', () => {
    const vectorHeavy = fuseRankings(
      [{ id: 'k', score: 1 }],
      [{ id: 'v', score: 1 }],
      { keywordWeight: 0 },
    );
    expect(vectorHeavy[0]?.id).toBe('v');

    const keywordHeavy = fuseRankings([{ id: 'k', score: 1 }], [{ id: 'v', score: 1 }], {
      keywordWeight: 1,
    });
    expect(keywordHeavy[0]?.id).toBe('k');
  });

  it('clamps an out-of-range weight instead of producing negative scores', () => {
    const fused = fuseRankings([{ id: 'k', score: 1 }], [{ id: 'v', score: 1 }], {
      keywordWeight: 5,
    });
    expect(fused.every((entry) => entry.score >= 0)).toBe(true);
  });
});
