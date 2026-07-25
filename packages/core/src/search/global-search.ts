import type {
  PrivacyFlag,
  PrivacyScope,
  SearchEntity,
  SearchQuery,
  SearchResponse,
  SearchResult,
} from '@lifeos/schemas';
import type { CollectionName, LifeOsStore } from '../storage/types.js';
import { FullTextIndex, type IndexableDocument } from './fulltext.js';
import { findHighlights } from './tokenizer.js';
import {
  fuseRankings,
  LocalEmbeddingProvider,
  VectorIndex,
  type EmbeddingProvider,
  type VectorDocument,
} from './semantic.js';

/**
 * Global search across every local domain.
 *
 * The index is built from the local store only. Sources that are not
 * connected are reported in `skippedSources` rather than silently omitted —
 * an empty result set must never be ambiguous between "nothing matched" and
 * "that source was never indexed".
 */

interface ResultMeta {
  entity: SearchEntity;
  source: string;
  title: string;
  snippet: string;
  occurredAt: string | null;
  privacyScope: PrivacyScope;
  privacyFlags: PrivacyFlag[];
  path: string | null;
  routeId: string;
  externalUrl: string | null;
  absolutePath: string | null;
}

/** Which collections feed search, and how each row becomes a hit. */
interface SourceSpec<K extends CollectionName> {
  collection: K;
  entity: SearchEntity;
  toDocument: (row: Record<string, unknown>) => IndexableDocument | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function scope(value: unknown, fallback: PrivacyScope): PrivacyScope {
  return typeof value === 'string' ? (value as PrivacyScope) : fallback;
}

function meta(partial: ResultMeta): ResultMeta {
  return partial;
}

const SOURCE_SPECS: SourceSpec<CollectionName>[] = [
  {
    collection: 'documents',
    entity: 'document',
    toDocument: (row) => ({
      id: `documents:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'path', text: text(row.path), boost: 2 },
        { name: 'tags', text: (row.tags as string[] | undefined)?.join(' ') ?? '', boost: 2 },
        { name: 'excerpt', text: text(row.excerpt) },
      ],
      payload: meta({
        entity: text(row.kind) === 'markdown' ? 'note' : 'document',
        source: text(row.source) || 'local-files',
        title: text(row.title) || text(row.path),
        snippet: text(row.excerpt),
        occurredAt: text(row.modifiedAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: row.localOnly === false ? [] : [],
        path: text(row.path),
        routeId: `/second-brain?doc=${encodeURIComponent(String(row.id))}`,
        externalUrl: null,
        absolutePath: typeof row.absolutePath === 'string' ? row.absolutePath : null,
      }),
    }),
  },
  {
    collection: 'tasks',
    entity: 'task',
    toDocument: (row) => ({
      id: `tasks:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'notes', text: text(row.notes) },
        { name: 'tags', text: (row.tags as string[] | undefined)?.join(' ') ?? '', boost: 2 },
      ],
      payload: meta({
        entity: 'task',
        source: text(row.source) || 'lifeos',
        title: text(row.title),
        snippet: text(row.notes),
        occurredAt: text(row.dueAt) || text(row.createdAt) || null,
        privacyScope: scope(row.privacyScope, 'cloud-synced'),
        privacyFlags: [],
        path: null,
        routeId: `/tasks?task=${encodeURIComponent(String(row.id))}`,
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'projects',
    entity: 'project',
    toDocument: (row) => ({
      id: `projects:${String(row.id)}`,
      fields: [
        { name: 'name', text: text(row.name), boost: 3 },
        { name: 'description', text: text(row.description) },
        { name: 'tags', text: (row.tags as string[] | undefined)?.join(' ') ?? '', boost: 2 },
      ],
      payload: meta({
        entity: 'project',
        source: text(row.source) || 'lifeos',
        title: text(row.name),
        snippet: text(row.description),
        occurredAt: text(row.startedAt) || null,
        privacyScope: scope(row.privacyScope, 'cloud-synced'),
        privacyFlags: [],
        path: null,
        routeId: `/projects?project=${encodeURIComponent(String(row.id))}`,
        externalUrl: text(row.repositoryUrl) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'calendarEvents',
    entity: 'calendar-event',
    toDocument: (row) => ({
      id: `calendarEvents:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'location', text: text(row.location), boost: 2 },
        { name: 'description', text: text(row.description) },
      ],
      payload: meta({
        entity: 'calendar-event',
        source: text(row.source) || 'google-calendar',
        title: text(row.title),
        snippet: text(row.location) || text(row.description),
        occurredAt: text(row.startsAt) || null,
        privacyScope: scope(row.privacyScope, 'cloud-synced'),
        privacyFlags: [],
        path: null,
        routeId: `/timeline?date=${encodeURIComponent(text(row.startsAt).slice(0, 10))}`,
        externalUrl: text(row.htmlLink) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'emails',
    entity: 'email',
    toDocument: (row) => ({
      id: `emails:${String(row.id)}`,
      fields: [
        { name: 'subject', text: text(row.subject), boost: 3 },
        { name: 'from', text: `${text(row.fromName)} ${text(row.fromAddress)}`, boost: 2 },
        { name: 'snippet', text: text(row.snippet) },
      ],
      payload: meta({
        entity: 'email',
        source: text(row.source) || 'gmail',
        title: text(row.subject) || '(kein Betreff)',
        snippet: text(row.snippet),
        occurredAt: text(row.receivedAt) || null,
        privacyScope: scope(row.privacyScope, 'sensitive'),
        privacyFlags: ['sensitive'],
        path: null,
        routeId: '/integrations/gmail',
        externalUrl: text(row.webUrl) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'development',
    entity: 'development',
    toDocument: (row) => ({
      id: `development:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'repository', text: text(row.repository), boost: 2 },
        { name: 'branch', text: text(row.branch) },
      ],
      payload: meta({
        entity: 'development',
        source: text(row.source) || 'github',
        title: text(row.title),
        snippet: `${text(row.repository)}${row.number ? ` #${String(row.number)}` : ''}`,
        occurredAt: text(row.occurredAt) || null,
        privacyScope: scope(row.privacyScope, 'cloud-synced'),
        privacyFlags: [],
        path: null,
        routeId: '/development',
        externalUrl: text(row.url) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'media',
    entity: 'media',
    toDocument: (row) => ({
      id: `media:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'creator', text: text(row.creator), boost: 2 },
        { name: 'collection', text: text(row.collection) },
      ],
      payload: meta({
        entity: 'media',
        source: text(row.source) || 'spotify',
        title: text(row.title),
        snippet: [text(row.creator), text(row.collection)].filter(Boolean).join(' · '),
        occurredAt: text(row.occurredAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: [],
        path: null,
        routeId: '/media',
        externalUrl: text(row.url) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'games',
    entity: 'game',
    toDocument: (row) => ({
      id: `games:${String(row.id)}`,
      fields: [{ name: 'name', text: text(row.gameName), boost: 3 }],
      payload: meta({
        entity: 'game',
        source: text(row.source) || 'steam',
        title: text(row.gameName),
        snippet: `${Math.round(Number(row.playtimeMinutesTotal ?? 0) / 60)} h gespielt`,
        occurredAt: text(row.lastPlayedAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: [],
        path: null,
        routeId: '/gaming',
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'browser',
    entity: 'browser',
    toDocument: (row) => ({
      id: `browser:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'url', text: text(row.url), boost: 2 },
      ],
      payload: meta({
        entity: 'browser',
        source: text(row.source) || 'browser-extension',
        title: text(row.title) || text(row.url),
        snippet: text(row.url),
        occurredAt: text(row.visitedAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: ['sensitive'],
        path: null,
        routeId: '/second-brain?tab=browser',
        externalUrl: text(row.url) || null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'memories',
    entity: 'memory',
    toDocument: (row) => ({
      id: `memories:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'content', text: text(row.content) },
      ],
      payload: meta({
        entity: 'memory',
        source: 'lifeos',
        title: text(row.title),
        snippet: text(row.content).slice(0, 240),
        occurredAt: text(row.createdAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: ['sensitive'],
        path: text(row.vaultPath) || null,
        routeId: '/agents?tab=memory',
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'transactions',
    entity: 'transaction',
    toDocument: (row) => ({
      id: `transactions:${String(row.id)}`,
      fields: [
        { name: 'counterparty', text: text(row.counterparty), boost: 3 },
        { name: 'description', text: text(row.description) },
        { name: 'category', text: text(row.category), boost: 2 },
      ],
      payload: meta({
        entity: 'transaction',
        source: text(row.source) || 'paypal',
        title: text(row.counterparty) || text(row.description) || 'Transaktion',
        snippet: text(row.description),
        occurredAt: text(row.occurredAt) || null,
        privacyScope: scope(row.privacyScope, 'sensitive'),
        privacyFlags: ['sensitive'],
        path: null,
        routeId: '/finance',
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'events',
    entity: 'event',
    toDocument: (row) => ({
      id: `events:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'description', text: text(row.description) },
        { name: 'tags', text: (row.tags as string[] | undefined)?.join(' ') ?? '', boost: 2 },
      ],
      payload: meta({
        entity: 'event',
        source: text(row.source) || 'lifeos',
        title: text(row.title),
        snippet: text(row.description),
        occurredAt: text(row.occurredAt) || null,
        privacyScope: scope(row.privacyScope, 'local-only'),
        privacyFlags: [],
        path: null,
        routeId: `/timeline?date=${encodeURIComponent(text(row.occurredAt).slice(0, 10))}`,
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
  {
    collection: 'goals',
    entity: 'goal',
    toDocument: (row) => ({
      id: `goals:${String(row.id)}`,
      fields: [
        { name: 'title', text: text(row.title), boost: 3 },
        { name: 'description', text: text(row.description) },
      ],
      payload: meta({
        entity: 'goal',
        source: 'lifeos',
        title: text(row.title),
        snippet: text(row.description),
        occurredAt: text(row.createdAt) || null,
        privacyScope: scope(row.privacyScope, 'cloud-synced'),
        privacyFlags: [],
        path: text(row.vaultPath) || null,
        routeId: '/projects?tab=goals',
        externalUrl: null,
        absolutePath: null,
      }),
    }),
  },
];

export interface BuildIndexOptions {
  /** Collections to skip, e.g. because their connector is not connected. */
  skip?: CollectionName[];
}

export class GlobalSearchIndex {
  private readonly index = new FullTextIndex();
  private readonly vectors = new VectorIndex();
  private builtAt: string | null = null;
  private indexedCollections = new Set<CollectionName>();
  /** Kept so the vector index can be built later without re-reading the store. */
  private vectorSource: VectorDocument[] = [];

  get lastBuiltAt(): string | null {
    return this.builtAt;
  }

  get documentCount(): number {
    return this.index.size;
  }

  /** Vector coverage, so the UI can say whether hybrid search is live. */
  get vectorStatus(): { size: number; backend: string; builtAt: string | null } {
    return {
      size: this.vectors.size,
      backend: this.vectors.backend,
      builtAt: this.vectors.lastBuiltAt,
    };
  }

  async build(store: LifeOsStore, options: BuildIndexOptions = {}): Promise<void> {
    this.index.clear();
    this.vectors.clear();
    this.indexedCollections = new Set();
    this.vectorSource = [];
    const skip = new Set(options.skip ?? []);

    for (const spec of SOURCE_SPECS) {
      if (skip.has(spec.collection)) continue;
      const rows = await store.list(spec.collection, { limit: 20_000 });
      const documents: IndexableDocument[] = [];
      for (const row of rows) {
        const document = spec.toDocument(row as unknown as Record<string, unknown>);
        if (!document) continue;
        documents.push(document);
        this.vectorSource.push({
          id: document.id,
          text: document.fields.map((field) => field.text).join(' \n '),
          payload: document.payload,
        });
      }
      this.index.addAll(documents);
      this.indexedCollections.add(spec.collection);
    }
    this.builtAt = new Date().toISOString();
  }

  /**
   * Build the vector side.
   *
   * Separate from `build` on purpose: the keyword index must be ready the
   * moment the app starts, while embedding thousands of documents is work the
   * user opts into — and with the API backend, work that costs money.
   */
  async buildVectors(
    provider: EmbeddingProvider = new LocalEmbeddingProvider(),
    onProgress?: (done: number, total: number) => void,
  ): Promise<number> {
    await this.vectors.build(this.vectorSource, provider, {
      ...(onProgress ? { onProgress } : {}),
    });
    return this.vectors.size;
  }

  search(query: SearchQuery): SearchResponse {
    const startedAt = Date.now();
    if (!query.query.trim()) {
      return { results: [], total: 0, tookMs: 0, skippedSources: [] };
    }

    const hits = this.index.search(query.query, query.limit * 3);
    const results: SearchResult[] = [];

    for (const hit of hits) {
      const payload = hit.payload as ResultMeta | undefined;
      if (!payload) continue;
      if (query.entities && !query.entities.includes(payload.entity)) continue;
      if (query.sources && !query.sources.includes(payload.source)) continue;
      if (query.privacyScopes && !query.privacyScopes.includes(payload.privacyScope)) continue;
      if (query.from && payload.occurredAt && payload.occurredAt < query.from) continue;
      if (query.to && payload.occurredAt && payload.occurredAt > query.to) continue;

      const snippet = payload.snippet.slice(0, 280);
      results.push({
        id: hit.id,
        entity: payload.entity,
        source: payload.source,
        title: payload.title || '(ohne Titel)',
        snippet,
        highlights: findHighlights(snippet, hit.matchedTerms),
        occurredAt: payload.occurredAt,
        score: Number(hit.score.toFixed(4)),
        privacyScope: payload.privacyScope,
        privacyFlags: payload.privacyFlags,
        path: payload.path,
        actions: buildActions(payload),
      });
      if (results.length >= query.limit) break;
    }

    return {
      results,
      total: results.length,
      tookMs: Date.now() - startedAt,
      skippedSources: [],
    };
  }

  /**
   * Hybrid search: keyword ranking fused with vector similarity.
   *
   * Falls back to plain keyword search when no vector index has been built,
   * and says so in `skippedSources` rather than pretending it ran hybrid.
   */
  async searchHybrid(
    query: SearchQuery,
    provider: EmbeddingProvider = new LocalEmbeddingProvider(),
    options: { keywordWeight?: number } = {},
  ): Promise<SearchResponse & { mode: 'keyword' | 'hybrid' }> {
    const keywordResponse = this.search({ ...query, limit: Math.max(query.limit, 50) });
    if (this.vectors.size === 0) {
      return {
        ...keywordResponse,
        results: keywordResponse.results.slice(0, query.limit),
        mode: 'keyword',
        skippedSources: [
          ...keywordResponse.skippedSources,
          {
            source: 'vektor-index',
            reason: 'Noch nicht aufgebaut — es wurde ausschließlich nach Stichworten gesucht.',
          },
        ],
      };
    }

    const startedAt = Date.now();
    const vectorHits = await this.vectors.query(query.query, provider, Math.max(query.limit, 50));

    // The vector index has no filters of its own; reuse the keyword path's
    // rules by re-checking each hit's payload against the same query.
    const filteredVector = vectorHits.filter((hit) => matchesFilters(hit.payload, query));

    const fused = fuseRankings(
      keywordResponse.results.map((result) => ({ id: result.id, score: result.score })),
      filteredVector.map((hit) => ({ id: hit.id, score: hit.similarity })),
      { keywordWeight: options.keywordWeight ?? 0.5, limit: query.limit },
    );

    const byId = new Map(keywordResponse.results.map((result) => [result.id, result]));
    const results: SearchResult[] = [];

    for (const entry of fused) {
      const existing = byId.get(entry.id);
      if (existing) {
        results.push({ ...existing, score: Number(entry.score.toFixed(6)) });
        continue;
      }
      // A vector-only hit: no keyword matched, so there are no highlights.
      const hit = filteredVector.find((candidate) => candidate.id === entry.id);
      const payload = hit?.payload as ResultMeta | undefined;
      if (!payload) continue;
      const snippet = payload.snippet.slice(0, 280);
      results.push({
        id: entry.id,
        entity: payload.entity,
        source: payload.source,
        title: payload.title || '(ohne Titel)',
        snippet,
        highlights: [],
        occurredAt: payload.occurredAt,
        score: Number(entry.score.toFixed(6)),
        privacyScope: payload.privacyScope,
        privacyFlags: payload.privacyFlags,
        path: payload.path,
        actions: buildActions(payload),
      });
    }

    return {
      results,
      total: results.length,
      tookMs: keywordResponse.tookMs + (Date.now() - startedAt),
      skippedSources: keywordResponse.skippedSources,
      mode: 'hybrid',
    };
  }

  /** Collections that were part of the last build. */
  get coverage(): CollectionName[] {
    return [...this.indexedCollections];
  }
}

/** The same filter rules the keyword path applies, reused for vector hits. */
function matchesFilters(payload: unknown, query: SearchQuery): boolean {
  const meta = payload as ResultMeta | undefined;
  if (!meta) return false;
  if (query.entities && !query.entities.includes(meta.entity)) return false;
  if (query.sources && !query.sources.includes(meta.source)) return false;
  if (query.privacyScopes && !query.privacyScopes.includes(meta.privacyScope)) return false;
  if (query.from && meta.occurredAt && meta.occurredAt < query.from) return false;
  if (query.to && meta.occurredAt && meta.occurredAt > query.to) return false;
  return true;
}

function buildActions(payload: ResultMeta): SearchResult['actions'] {
  const actions: SearchResult['actions'] = [
    {
      id: 'open',
      label: 'In LifeOS öffnen',
      kind: 'navigate',
      target: payload.routeId,
      requiresDesktop: false,
    },
  ];
  if (payload.externalUrl) {
    actions.push({
      id: 'open-external',
      label: 'Quelle öffnen',
      kind: 'open-external',
      target: payload.externalUrl,
      requiresDesktop: false,
    });
  }
  if (payload.absolutePath) {
    actions.push({
      id: 'open-file',
      label: 'Datei öffnen',
      kind: 'open-local-file',
      target: payload.absolutePath,
      requiresDesktop: true,
    });
  }
  return actions;
}

/** Sources the user has not connected yet, reported instead of hidden. */
export function describeSkippedSources(
  connected: string[],
): Array<{ source: string; reason: string }> {
  const searchable = [
    { source: 'gmail', label: 'Gmail' },
    { source: 'youtube', label: 'YouTube' },
    { source: 'spotify', label: 'Spotify' },
    { source: 'steam', label: 'Steam' },
    { source: 'netflix', label: 'Netflix' },
    { source: 'browser-extension', label: 'Browser' },
  ];
  return searchable
    .filter((entry) => !connected.includes(entry.source))
    .map((entry) => ({ source: entry.source, reason: 'nicht verbunden — keine lokalen Daten' }));
}
