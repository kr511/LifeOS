import { z } from 'zod';
import {
  BaseRecordFields,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
  TagList,
} from './common.js';

/**
 * Memory — a durable fact LifeOS agents may recall.
 *
 * Memories are stored as human-readable Markdown files under
 * `LifeOS/Memory` in the vault; this record is the derived index. That
 * ordering matters: the file is the truth, the row is a cache. Every
 * automatically created memory is visible, editable and deletable, and
 * persisting one always requires confirmation.
 */
export const MemoryKind = z.enum([
  'preference',
  'fact',
  'person',
  'project-context',
  'decision',
  'routine',
  'note',
]);
export type MemoryKind = z.infer<typeof MemoryKind>;

export const MemorySchema = z.object({
  ...BaseRecordFields,
  title: z.string().min(1),
  content: z.string(),
  kind: MemoryKind.default('fact'),
  /** Markdown file backing this memory, relative to the vault root. */
  vaultPath: z.string().nullable().default(null),
  /** Which agent proposed it — null when the user wrote it themselves. */
  createdByAgent: z.string().nullable().default(null),
  confirmedByUser: z.boolean().default(false),
  confirmedAt: IsoDateTime.nullable().default(null),
  lastUsedAt: IsoDateTime.nullable().default(null),
  useCount: z.number().int().nonnegative().default(0),
  expiresAt: IsoDateTime.nullable().default(null),
  tags: TagList,
  /** Memories may contain private detail; they stay on the device. */
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type Memory = z.infer<typeof MemorySchema>;

export const MemoryDraftSchema = MemorySchema.partial({
  id: true,
  userId: true,
  createdAt: true,
  updatedAt: true,
});
export type MemoryDraft = z.input<typeof MemoryDraftSchema>;
