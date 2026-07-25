import { z } from 'zod';
import {
  BaseRecordFields,
  ExternalRecordFields,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
  TagList,
} from './common.js';

/**
 * DocumentIndex — the *index* of a document, not the document.
 *
 * This is the record that makes local knowledge searchable without the file
 * itself ever leaving the machine. Binary content, extracted text and
 * thumbnails stay on disk; only these fields (and only when the user opts in)
 * are candidates for cloud sync.
 */
export const DocumentKind = z.enum([
  'markdown',
  'pdf',
  'text',
  'office',
  'image',
  'audio',
  'video',
  'code',
  'other',
]);
export type DocumentKind = z.infer<typeof DocumentKind>;

export const WikiLinkSchema = z.object({
  target: z.string(),
  alias: z.string().nullable().default(null),
  /** Heading or block reference after `#`, when present. */
  anchor: z.string().nullable().default(null),
  embed: z.boolean().default(false),
});
export type WikiLink = z.infer<typeof WikiLinkSchema>;

export const DocumentIndexSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  /** Vault- or root-relative path. Never an absolute path in synced data. */
  path: z.string().min(1),
  /** Absolute path, local-only, never synced. */
  absolutePath: z.string().nullable().default(null),
  title: z.string(),
  kind: DocumentKind,
  mimeType: z.string().nullable().default(null),
  sizeBytes: z.number().int().nonnegative().nullable().default(null),
  tags: TagList,
  frontmatter: z.record(z.string(), z.unknown()).default({}),
  /** Content hash — drives "changed since last index" and conflict detection. */
  checksum: z.string(),
  modifiedAt: IsoDateTime,
  localOnly: z.boolean().default(true),
  extractedTextAvailable: z.boolean().default(false),
  thumbnailAvailable: z.boolean().default(false),
  /** Short preview kept for search results; full text stays on disk. */
  excerpt: z.string().nullable().default(null),
  wordCount: z.number().int().nonnegative().nullable().default(null),
  outgoingLinks: z.array(WikiLinkSchema).default([]),
  /** Resolved incoming links, recomputed after each index run. */
  backlinks: z.array(z.string()).default([]),
  /** Attachments embedded by this document (images, audio, PDFs, video). */
  attachments: z.array(z.string()).default([]),
  privacyScope: PrivacyScope,
  metadata: MetadataSchema,
});
export type DocumentIndex = z.infer<typeof DocumentIndexSchema>;

export const DocumentQuerySchema = z.object({
  search: z.string().optional(),
  kinds: z.array(DocumentKind).optional(),
  tags: z.array(z.string()).optional(),
  sources: z.array(z.string()).optional(),
  pathPrefix: z.string().optional(),
  limit: z.number().int().positive().max(1000).default(100),
  offset: z.number().int().nonnegative().default(0),
});
export type DocumentQuery = z.infer<typeof DocumentQuerySchema>;

/** Payload returned by the desktop indexer for a single file. */
export const IndexedFileSchema = z.object({
  path: z.string(),
  absolutePath: z.string(),
  title: z.string(),
  kind: DocumentKind,
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative(),
  checksum: z.string(),
  modifiedAt: IsoDateTime,
  tags: z.array(z.string()),
  frontmatter: z.record(z.string(), z.unknown()),
  excerpt: z.string().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  outgoingLinks: z.array(WikiLinkSchema),
  attachments: z.array(z.string()),
  extractedTextAvailable: z.boolean(),
});
export type IndexedFile = z.infer<typeof IndexedFileSchema>;

export const VaultIndexResultSchema = z.object({
  root: z.string(),
  files: z.array(IndexedFileSchema),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })).default([]),
  scannedAt: IsoDateTime,
  durationMs: z.number().nonnegative(),
});
export type VaultIndexResult = z.infer<typeof VaultIndexResultSchema>;
