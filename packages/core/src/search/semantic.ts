import { fnv1a64 } from '../util/hash.js';
import { tokenizeNormalized } from './tokenizer.js';

/**
 * Vector search without a bill.
 *
 * Two backends, and the difference between them is stated plainly rather than
 * blurred:
 *
 * - **local** (default, free, offline): a hashed character-n-gram vector.
 *   It matches *surface form* — typos, inflection, German compounds — so
 *   "Ernährungsplan" finds "Ernährung" and "kalorin" finds "Kalorien".
 *   It does **not** understand meaning: "Auto" will not find "Fahrzeug".
 * - **api** (opt-in, costs money, needs a key): real sentence embeddings from
 *   an embedding endpoint, which do capture meaning.
 *
 * Nothing here downloads a model, so the free path stays free and works with
 * the network off. Calling the local mode "semantic" would be a lie; it is
 * labelled as fuzzy vector similarity everywhere it appears.
 */

/** Dimensions of the hashed vector. Small enough to keep in memory for 20k docs. */
export const LOCAL_VECTOR_DIMENSIONS = 512;

const NGRAM_SIZE = 3;

/**
 * Hashed character-n-gram vector, L2-normalised.
 *
 * Whole tokens are added alongside their n-grams so an exact word match still
 * outweighs a coincidental substring overlap.
 */
export function localEmbedding(
  text: string,
  dimensions: number = LOCAL_VECTOR_DIMENSIONS,
): Float32Array {
  const vector = new Float32Array(dimensions);
  const tokens = tokenizeNormalized(text);

  for (const token of tokens) {
    add(vector, `w:${token}`, 2, dimensions);
    const padded = `^${token}$`;
    for (let i = 0; i + NGRAM_SIZE <= padded.length; i += 1) {
      add(vector, padded.slice(i, i + NGRAM_SIZE), 1, dimensions);
    }
  }

  let norm = 0;
  for (const value of vector) norm += value * value;
  if (norm === 0) return vector;
  const inverse = 1 / Math.sqrt(norm);
  for (let i = 0; i < vector.length; i += 1) vector[i] = (vector[i] as number) * inverse;
  return vector;
}

function add(vector: Float32Array, key: string, weight: number, dimensions: number): void {
  const hash = BigInt(`0x${fnv1a64(key)}`);
  const index = Number(hash % BigInt(dimensions));
  // The low bit of the hash decides the sign, which keeps unrelated features
  // from piling up in the same direction just because they collided.
  const sign = (hash & 1n) === 0n ? 1 : -1;
  vector[index] = (vector[index] as number) + weight * sign;
}

/** Cosine similarity. Both inputs are expected to be L2-normalised. */
export function cosineSimilarity(a: Float32Array | number[], b: Float32Array | number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] as number) * (b[i] as number);
  }
  return dot;
}

export function normalizeVector(values: number[]): Float32Array {
  const vector = Float32Array.from(values);
  let norm = 0;
  for (const value of vector) norm += value * value;
  if (norm === 0) return vector;
  const inverse = 1 / Math.sqrt(norm);
  for (let i = 0; i < vector.length; i += 1) vector[i] = (vector[i] as number) * inverse;
  return vector;
}

/* -------------------------------------------------------------------------- */
/* Index                                                                       */
/* -------------------------------------------------------------------------- */

export interface VectorDocument {
  id: string;
  text: string;
  payload?: unknown;
}

export interface VectorHit {
  id: string;
  similarity: number;
  payload?: unknown;
}

export type EmbeddingBackend = 'local' | 'api';

export interface EmbeddingProvider {
  readonly backend: EmbeddingBackend;
  readonly label: string;
  /** True when using this provider can cost the user money. */
  readonly costsMoney: boolean;
  embed(texts: string[]): Promise<Float32Array[]>;
}

/** Free, offline, deterministic. Always available. */
export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly backend = 'local' as const;
  readonly label = 'Lokal (kostenlos, ohne Netzwerk)';
  readonly costsMoney = false;

  constructor(private readonly dimensions = LOCAL_VECTOR_DIMENSIONS) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => localEmbedding(text, this.dimensions));
  }
}

export interface ApiEmbeddingOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  /** Called with the number of input tokens billed, for the budget counter. */
  onUsage?: (tokens: number) => void;
}

/**
 * OpenAI-compatible embeddings.
 *
 * Opt-in only. This is never constructed unless the user has both switched
 * semantic search to API mode and stored a key.
 */
export class ApiEmbeddingProvider implements EmbeddingProvider {
  readonly backend = 'api' as const;
  readonly label = 'API-Embeddings (kostenpflichtig, eigener Schlüssel)';
  readonly costsMoney = true;

  constructor(private readonly options: ApiEmbeddingOptions) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    const fetchImpl = this.options.fetchImpl ?? globalThis.fetch;
    const baseUrl = this.options.baseUrl ?? 'https://api.openai.com/v1';

    const response = await fetchImpl(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.options.apiKey}`,
      },
      body: JSON.stringify({
        model: this.options.model ?? 'text-embedding-3-small',
        input: texts,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Embedding-Endpunkt antwortete mit ${response.status}: ${detail.slice(0, 200)}`);
    }

    const payload = (await response.json()) as {
      data?: Array<{ embedding: number[]; index: number }>;
      usage?: { prompt_tokens?: number };
    };
    if (payload.usage?.prompt_tokens) this.options.onUsage?.(payload.usage.prompt_tokens);

    const ordered = [...(payload.data ?? [])].sort((a, b) => a.index - b.index);
    if (ordered.length !== texts.length) {
      throw new Error('Der Embedding-Endpunkt lieferte weniger Vektoren als angefragt.');
    }
    return ordered.map((entry) => normalizeVector(entry.embedding));
  }
}

export interface BuildVectorIndexOptions {
  /** Documents per embedding request. Only relevant for the API backend. */
  batchSize?: number;
  onProgress?: (done: number, total: number) => void;
}

export class VectorIndex {
  private vectors = new Map<string, Float32Array>();
  private payloads = new Map<string, unknown>();
  private backendUsed: EmbeddingBackend = 'local';
  private builtAt: string | null = null;

  get size(): number {
    return this.vectors.size;
  }

  get backend(): EmbeddingBackend {
    return this.backendUsed;
  }

  get lastBuiltAt(): string | null {
    return this.builtAt;
  }

  clear(): void {
    this.vectors.clear();
    this.payloads.clear();
    this.builtAt = null;
  }

  async build(
    documents: VectorDocument[],
    provider: EmbeddingProvider,
    options: BuildVectorIndexOptions = {},
  ): Promise<void> {
    this.clear();
    this.backendUsed = provider.backend;
    const batchSize = options.batchSize ?? (provider.backend === 'api' ? 64 : 512);

    for (let start = 0; start < documents.length; start += batchSize) {
      const batch = documents.slice(start, start + batchSize);
      const embeddings = await provider.embed(batch.map((document) => document.text));
      batch.forEach((document, offset) => {
        const vector = embeddings[offset];
        if (!vector) return;
        this.vectors.set(document.id, vector);
        if (document.payload !== undefined) this.payloads.set(document.id, document.payload);
      });
      options.onProgress?.(Math.min(start + batchSize, documents.length), documents.length);
    }

    this.builtAt = new Date().toISOString();
  }

  async query(
    text: string,
    provider: EmbeddingProvider,
    limit = 20,
    minimumSimilarity = 0.15,
  ): Promise<VectorHit[]> {
    if (this.vectors.size === 0) return [];
    const [queryVector] = await provider.embed([text]);
    if (!queryVector) return [];

    const hits: VectorHit[] = [];
    for (const [id, vector] of this.vectors) {
      const similarity = cosineSimilarity(queryVector, vector);
      if (similarity < minimumSimilarity) continue;
      hits.push({ id, similarity, payload: this.payloads.get(id) });
    }
    return hits.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
  }
}

/* -------------------------------------------------------------------------- */
/* Hybrid ranking                                                              */
/* -------------------------------------------------------------------------- */

export interface RankedItem {
  id: string;
  score: number;
}

export interface HybridOptions {
  /** Weight of the keyword ranking, 0…1. The vector side gets the remainder. */
  keywordWeight?: number;
  limit?: number;
}

/**
 * Reciprocal rank fusion.
 *
 * Fusing *ranks* rather than scores is what makes this safe: BM25 scores and
 * cosine similarities live on incomparable scales, and normalising them
 * against each other would silently let one side dominate whenever a corpus
 * changed size.
 */
export function fuseRankings(
  keyword: RankedItem[],
  vector: RankedItem[],
  options: HybridOptions = {},
): Array<{ id: string; score: number; inKeyword: boolean; inVector: boolean }> {
  const keywordWeight = Math.min(1, Math.max(0, options.keywordWeight ?? 0.5));
  const vectorWeight = 1 - keywordWeight;
  const k = 60; // standard RRF damping — keeps rank 1 from swamping rank 2

  const scores = new Map<string, { score: number; inKeyword: boolean; inVector: boolean }>();

  keyword.forEach((item, index) => {
    const entry = scores.get(item.id) ?? { score: 0, inKeyword: false, inVector: false };
    entry.score += keywordWeight * (1 / (k + index + 1));
    entry.inKeyword = true;
    scores.set(item.id, entry);
  });

  vector.forEach((item, index) => {
    const entry = scores.get(item.id) ?? { score: 0, inKeyword: false, inVector: false };
    entry.score += vectorWeight * (1 / (k + index + 1));
    entry.inVector = true;
    scores.set(item.id, entry);
  });

  return [...scores.entries()]
    .map(([id, entry]) => ({ id, ...entry }))
    .sort((a, b) => b.score - a.score)
    .slice(0, options.limit ?? 50);
}
