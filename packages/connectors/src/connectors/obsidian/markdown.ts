import type { WikiLink } from '@lifeos/schemas';

/**
 * Markdown parsing for Obsidian vaults.
 *
 * The desktop indexer (Rust) does the bulk scan; this TypeScript
 * implementation handles single documents read at runtime — a note being
 * previewed, a daily note being merged, a memory file being rewritten — and
 * serves as the executable specification the Rust side is tested against.
 */

export interface ParsedMarkdown {
  frontmatter: Record<string, unknown>;
  /** Body with the frontmatter block removed. */
  body: string;
  title: string;
  tags: string[];
  links: WikiLink[];
  attachments: string[];
  excerpt: string;
  wordCount: number;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * Minimal YAML subset: scalars, inline arrays, block arrays and one level of
 * nesting. Obsidian frontmatter in practice never needs more, and a full YAML
 * parser would be a dependency (and an attack surface) for no benefit.
 */
export function parseFrontmatter(source: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const match = FRONTMATTER_PATTERN.exec(source);
  if (!match) return { frontmatter: {}, body: source };

  const frontmatter: Record<string, unknown> = {};
  const lines = (match[1] ?? '').split(/\r?\n/);
  let currentKey: string | null = null;
  let currentList: string[] | null = null;

  const flush = () => {
    if (currentKey && currentList) frontmatter[currentKey] = currentList;
    currentList = null;
  };

  for (const line of lines) {
    if (!line.trim()) continue;

    const listItem = /^\s*-\s+(.*)$/.exec(line);
    if (listItem && currentKey) {
      currentList ??= [];
      currentList.push(parseScalar(listItem[1] ?? '') as string);
      continue;
    }

    const entry = /^([A-Za-z0-9_\-. ]+):\s*(.*)$/.exec(line);
    if (!entry) continue;
    flush();
    currentKey = (entry[1] ?? '').trim();
    const rawValue = (entry[2] ?? '').trim();
    if (rawValue === '') {
      currentList = [];
    } else {
      frontmatter[currentKey] = parseScalar(rawValue);
      currentKey = null;
    }
  }
  flush();

  return { frontmatter, body: source.slice(match[0].length) };
}

function parseScalar(value: string): unknown {
  const trimmed = value.trim().replace(/^["'](.*)["']$/, '$1');
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^\[.*\]$/.test(trimmed)) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((part) => part.trim().replace(/^["'](.*)["']$/, '$1'))
      .filter(Boolean);
  }
  if (/^-?\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  if (/^-?\d*\.\d+$/.test(trimmed)) return Number.parseFloat(trimmed);
  return trimmed;
}

const WIKILINK_PATTERN = /(!?)\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;
const MARKDOWN_IMAGE_PATTERN = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const INLINE_TAG_PATTERN = /(?:^|\s)#([\p{L}\p{N}][\p{L}\p{N}_/-]*)/gu;
const CODE_BLOCK_PATTERN = /```[\s\S]*?```|`[^`\n]*`/g;

/** `[[Note]]`, `[[Note#Heading|Alias]]` and `![[embedded.png]]`. */
export function extractWikilinks(body: string): WikiLink[] {
  const links: WikiLink[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(WIKILINK_PATTERN)) {
    const target = (match[2] ?? '').trim();
    if (!target) continue;
    const key = `${match[1]}|${target}|${match[3] ?? ''}|${match[4] ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      target,
      anchor: match[3]?.trim() ?? null,
      alias: match[4]?.trim() ?? null,
      embed: match[1] === '!',
    });
  }
  return links;
}

const ATTACHMENT_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'bmp',
  'avif',
  'pdf',
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'flac',
  'mp4',
  'webm',
  'mov',
  'mkv',
]);

/** Embedded binaries, from both wiki-embeds and standard markdown images. */
export function extractAttachments(body: string): string[] {
  const attachments = new Set<string>();
  for (const link of extractWikilinks(body)) {
    if (!link.embed) continue;
    if (hasAttachmentExtension(link.target)) attachments.add(link.target);
  }
  for (const match of body.matchAll(MARKDOWN_IMAGE_PATTERN)) {
    const target = match[1];
    if (target && !target.startsWith('http') && hasAttachmentExtension(target)) {
      attachments.add(decodeURIComponent(target));
    }
  }
  return [...attachments];
}

function hasAttachmentExtension(path: string): boolean {
  const extension = path.split('.').pop()?.toLowerCase();
  return Boolean(extension && ATTACHMENT_EXTENSIONS.has(extension));
}

/**
 * Tags from frontmatter plus inline `#tags`. Code blocks are stripped first
 * so a `#include` in a snippet never becomes a tag.
 */
export function extractTags(body: string, frontmatter: Record<string, unknown>): string[] {
  const tags = new Set<string>();

  const fromFrontmatter = frontmatter.tags ?? frontmatter.tag;
  if (typeof fromFrontmatter === 'string') {
    for (const tag of fromFrontmatter.split(/[,\s]+/)) {
      if (tag) tags.add(tag.replace(/^#/, ''));
    }
  } else if (Array.isArray(fromFrontmatter)) {
    for (const tag of fromFrontmatter) {
      if (typeof tag === 'string' && tag) tags.add(tag.replace(/^#/, ''));
    }
  }

  const withoutCode = body.replace(CODE_BLOCK_PATTERN, ' ');
  for (const match of withoutCode.matchAll(INLINE_TAG_PATTERN)) {
    const tag = match[1];
    // A pure number is a heading anchor or an issue reference, not a tag.
    if (tag && !/^\d+$/.test(tag)) tags.add(tag);
  }
  return [...tags].sort();
}

export function extractTitle(body: string, fallbackPath: string): string {
  const heading = /^#\s+(.+)$/m.exec(body);
  if (heading?.[1]) return heading[1].trim();
  const fileName = fallbackPath.split(/[\\/]/).pop() ?? fallbackPath;
  return fileName.replace(/\.md$/i, '');
}

export function buildExcerpt(body: string, maxLength = 320): string {
  const plain = body
    .replace(CODE_BLOCK_PATTERN, ' ')
    .replace(WIKILINK_PATTERN, (_full, _embed, target, _anchor, alias) => alias || target)
    .replace(MARKDOWN_IMAGE_PATTERN, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= maxLength ? plain : `${plain.slice(0, maxLength - 1).trimEnd()}…`;
}

export function countWords(body: string): number {
  const plain = body.replace(CODE_BLOCK_PATTERN, ' ');
  const matches = plain.match(/[\p{L}\p{N}'’-]+/gu);
  return matches ? matches.length : 0;
}

export function parseMarkdown(source: string, path: string): ParsedMarkdown {
  const { frontmatter, body } = parseFrontmatter(source);
  const frontmatterTitle = frontmatter.title;
  return {
    frontmatter,
    body,
    title:
      typeof frontmatterTitle === 'string' && frontmatterTitle
        ? frontmatterTitle
        : extractTitle(body, path),
    tags: extractTags(body, frontmatter),
    links: extractWikilinks(body),
    attachments: extractAttachments(body),
    excerpt: buildExcerpt(body),
    wordCount: countWords(body),
  };
}

/* -------------------------------------------------------------------------- */
/* Link resolution                                                             */
/* -------------------------------------------------------------------------- */

export interface LinkableDocument {
  path: string;
  outgoingLinks: WikiLink[];
}

/**
 * Resolve `[[Wikilinks]]` to vault paths and invert them into backlinks.
 *
 * Obsidian resolves a bare link by file name (shortest unique path wins), so
 * that is what we replicate: exact path first, then basename.
 */
export function resolveBacklinks(documents: LinkableDocument[]): Map<string, string[]> {
  const byPath = new Map<string, string>();
  const byBasename = new Map<string, string[]>();

  for (const document of documents) {
    const withoutExtension = document.path.replace(/\.md$/i, '');
    byPath.set(withoutExtension.toLowerCase(), document.path);
    const basename = (withoutExtension.split('/').pop() ?? '').toLowerCase();
    const bucket = byBasename.get(basename);
    if (bucket) bucket.push(document.path);
    else byBasename.set(basename, [document.path]);
  }

  const backlinks = new Map<string, string[]>();
  for (const document of documents) {
    for (const link of document.outgoingLinks) {
      const target = resolveTarget(link.target, byPath, byBasename);
      if (!target || target === document.path) continue;
      const bucket = backlinks.get(target);
      if (bucket) {
        if (!bucket.includes(document.path)) bucket.push(document.path);
      } else {
        backlinks.set(target, [document.path]);
      }
    }
  }
  return backlinks;
}

function resolveTarget(
  target: string,
  byPath: Map<string, string>,
  byBasename: Map<string, string[]>,
): string | null {
  const normalized = target.replace(/\.md$/i, '').toLowerCase();
  const exact = byPath.get(normalized);
  if (exact) return exact;
  const candidates = byBasename.get(normalized.split('/').pop() ?? normalized);
  if (!candidates || candidates.length === 0) return null;
  // Shortest path wins, matching Obsidian's "shortest unique" resolution.
  return [...candidates].sort((a, b) => a.length - b.length)[0] ?? null;
}
