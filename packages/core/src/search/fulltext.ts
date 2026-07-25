import { normalizeToken, tokenize } from './tokenizer.js';

/**
 * A small BM25 inverted index.
 *
 * Phase 1 search is deliberately classical: it works offline, costs nothing,
 * needs no model download and no API key. Semantic search is designed as an
 * *additional* ranking signal later, never as a prerequisite.
 */

export interface IndexableDocument {
  id: string;
  /** Weighted fields — a title hit should beat a body hit. */
  fields: Array<{ name: string; text: string; boost?: number }>;
  /** Anything the caller wants back with the hit. */
  payload?: unknown;
}

export interface FullTextHit {
  id: string;
  score: number;
  payload?: unknown;
  matchedTerms: string[];
}

interface Posting {
  docId: string;
  frequency: number;
}

const K1 = 1.2;
const B = 0.75;

export class FullTextIndex {
  private readonly postings = new Map<string, Posting[]>();
  private readonly lengths = new Map<string, number>();
  private readonly payloads = new Map<string, unknown>();
  private totalLength = 0;

  get size(): number {
    return this.lengths.size;
  }

  add(document: IndexableDocument): void {
    this.remove(document.id);
    const counts = new Map<string, number>();
    let length = 0;

    for (const field of document.fields) {
      if (!field.text) continue;
      const boost = field.boost ?? 1;
      // Titles are short; keeping stop words there avoids "the daily" missing.
      const tokens = tokenize(field.text, { keepStopWords: boost >= 2 });
      for (const token of tokens) {
        const term = normalizeToken(token);
        counts.set(term, (counts.get(term) ?? 0) + boost);
        length += 1;
      }
    }

    if (counts.size === 0) return;

    for (const [term, frequency] of counts) {
      const list = this.postings.get(term);
      if (list) list.push({ docId: document.id, frequency });
      else this.postings.set(term, [{ docId: document.id, frequency }]);
    }

    this.lengths.set(document.id, length);
    this.totalLength += length;
    if (document.payload !== undefined) this.payloads.set(document.id, document.payload);
  }

  addAll(documents: IndexableDocument[]): void {
    for (const document of documents) this.add(document);
  }

  remove(id: string): void {
    const length = this.lengths.get(id);
    if (length === undefined) return;
    this.totalLength -= length;
    this.lengths.delete(id);
    this.payloads.delete(id);
    for (const [term, list] of this.postings) {
      const next = list.filter((posting) => posting.docId !== id);
      if (next.length === 0) this.postings.delete(term);
      else this.postings.set(term, next);
    }
  }

  clear(): void {
    this.postings.clear();
    this.lengths.clear();
    this.payloads.clear();
    this.totalLength = 0;
  }

  /**
   * Ranked search. Terms are OR-ed but documents matching more of them score
   * higher (BM25 sums per-term contributions), and a trailing partial term is
   * prefix-expanded so results update as you type.
   */
  search(query: string, limit = 50): FullTextHit[] {
    const rawTerms = tokenize(query, { keepStopWords: true }).map(normalizeToken);
    if (rawTerms.length === 0) return [];

    const documentCount = this.lengths.size;
    if (documentCount === 0) return [];
    const averageLength = this.totalLength / documentCount || 1;

    const scores = new Map<string, number>();
    const matched = new Map<string, Set<string>>();

    rawTerms.forEach((term, position) => {
      const isLast = position === rawTerms.length - 1;
      const expansions = this.expand(term, isLast);
      for (const [expandedTerm, penalty] of expansions) {
        const postings = this.postings.get(expandedTerm);
        if (!postings) continue;
        const idf = Math.log(1 + (documentCount - postings.length + 0.5) / (postings.length + 0.5));
        for (const posting of postings) {
          const docLength = this.lengths.get(posting.docId) ?? averageLength;
          const numerator = posting.frequency * (K1 + 1);
          const denominator =
            posting.frequency + K1 * (1 - B + (B * docLength) / averageLength);
          const contribution = idf * (numerator / denominator) * penalty;
          scores.set(posting.docId, (scores.get(posting.docId) ?? 0) + contribution);
          const set = matched.get(posting.docId) ?? new Set<string>();
          set.add(expandedTerm);
          matched.set(posting.docId, set);
        }
      }
    });

    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([docId, score]) => ({
        id: docId,
        score,
        payload: this.payloads.get(docId),
        matchedTerms: [...(matched.get(docId) ?? [])],
      }));
  }

  /** Exact term plus, for the term being typed, prefix matches at a discount. */
  private expand(term: string, allowPrefix: boolean): Array<[string, number]> {
    const results: Array<[string, number]> = [[term, 1]];
    if (!allowPrefix || term.length < 3) return results;
    let added = 0;
    for (const candidate of this.postings.keys()) {
      if (candidate !== term && candidate.startsWith(term)) {
        results.push([candidate, 0.6]);
        added += 1;
        if (added >= 24) break;
      }
    }
    return results;
  }
}
