import { z } from 'zod';
import { ConnectorIdSchema, IsoDateTime, PrivacyFlag, PrivacyScope } from './common.js';

/**
 * Global search contracts.
 *
 * Phase 1 is classic full-text (BM25-ish ranking over a local inverted
 * index). Semantic search is optional and must never introduce a mandatory
 * cost, so it is modelled as an extra ranking signal, not a replacement.
 */

export const SearchEntity = z.enum([
  'document',
  'note',
  'task',
  'project',
  'event',
  'calendar-event',
  'email',
  'development',
  'media',
  'game',
  'transaction',
  'browser',
  'memory',
  'agent-report',
  'goal',
  'habit',
]);
export type SearchEntity = z.infer<typeof SearchEntity>;

export const SearchActionSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** In-app route, external URL, or a command id handled by the shell. */
  kind: z.enum(['navigate', 'open-external', 'open-local-file', 'command']),
  target: z.string(),
  requiresDesktop: z.boolean().default(false),
});
export type SearchAction = z.infer<typeof SearchActionSchema>;

export const SearchResultSchema = z.object({
  id: z.string(),
  entity: SearchEntity,
  source: ConnectorIdSchema,
  title: z.string(),
  snippet: z.string().default(''),
  /** Highlighted term offsets in the snippet, for <mark> rendering. */
  highlights: z.array(z.object({ start: z.number().int(), end: z.number().int() })).default([]),
  occurredAt: IsoDateTime.nullable().default(null),
  score: z.number(),
  privacyScope: PrivacyScope,
  privacyFlags: z.array(PrivacyFlag).default([]),
  path: z.string().nullable().default(null),
  actions: z.array(SearchActionSchema).default([]),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const SearchQuerySchema = z.object({
  query: z.string().default(''),
  entities: z.array(SearchEntity).optional(),
  sources: z.array(z.string()).optional(),
  privacyScopes: z.array(PrivacyScope).optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  limit: z.number().int().positive().max(200).default(50),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const SearchResponseSchema = z.object({
  results: z.array(SearchResultSchema),
  total: z.number().int().nonnegative(),
  tookMs: z.number().nonnegative(),
  /** Sources that were skipped and why — no silent partial results. */
  skippedSources: z.array(z.object({ source: z.string(), reason: z.string() })).default([]),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;
