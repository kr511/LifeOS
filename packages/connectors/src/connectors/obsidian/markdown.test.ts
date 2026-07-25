import { describe, expect, it } from 'vitest';
import {
  buildExcerpt,
  countWords,
  extractAttachments,
  extractTags,
  extractTitle,
  extractWikilinks,
  parseFrontmatter,
  parseMarkdown,
  resolveBacklinks,
} from './markdown.js';

/**
 * These assertions are the shared contract with the Rust indexer
 * (`apps/desktop/crates/lifeos-indexer/src/markdown.rs`), which has the same
 * cases. If the two ever disagree, a note's tags would change depending on
 * which side parsed it.
 */

const SAMPLE = `---
title: Local-First
tags: [architektur, second-brain]
status: draft
count: 42
---

# Local-First-Architektur

Ein Text über #wissen und [[Connector-SDK|das SDK]].
Siehe auch [[Notes/Deep#Abschnitt]] und ![[diagram.png]].

\`\`\`ts
const x = '#keintag';
\`\`\`
`;

describe('frontmatter', () => {
  it('parses scalars, numbers, booleans and inline arrays', () => {
    const { frontmatter } = parseFrontmatter(SAMPLE);
    expect(frontmatter.title).toBe('Local-First');
    expect(frontmatter.status).toBe('draft');
    expect(frontmatter.count).toBe(42);
    expect(frontmatter.tags).toEqual(['architektur', 'second-brain']);
  });

  it('parses block arrays', () => {
    const { frontmatter } = parseFrontmatter('---\ntags:\n  - eins\n  - zwei\n---\nText');
    expect(frontmatter.tags).toEqual(['eins', 'zwei']);
  });

  it('returns the whole document when there is no frontmatter', () => {
    const { frontmatter, body } = parseFrontmatter('# Titel\n\nText');
    expect(frontmatter).toEqual({});
    expect(body).toBe('# Titel\n\nText');
  });

  it('does not treat a mid-document --- as a frontmatter fence', () => {
    const { frontmatter, body } = parseFrontmatter('Text\n\n---\n\nMehr');
    expect(frontmatter).toEqual({});
    expect(body).toContain('Mehr');
  });
});

describe('wikilinks', () => {
  it('extracts targets, aliases, anchors and embeds', () => {
    const links = extractWikilinks(SAMPLE);
    expect(links).toHaveLength(3);

    expect(links.find((link) => link.target === 'Connector-SDK')).toMatchObject({
      alias: 'das SDK',
      embed: false,
    });
    expect(links.find((link) => link.target === 'Notes/Deep')).toMatchObject({
      anchor: 'Abschnitt',
    });
    expect(links.find((link) => link.target === 'diagram.png')).toMatchObject({ embed: true });
  });

  it('de-duplicates identical links', () => {
    expect(extractWikilinks('[[A]] und nochmal [[A]]')).toHaveLength(1);
  });

  it('ignores unterminated links', () => {
    expect(extractWikilinks('[[kaputt')).toHaveLength(0);
  });
});

describe('attachments', () => {
  it('collects embedded binaries from wiki embeds', () => {
    expect(extractAttachments(SAMPLE)).toEqual(['diagram.png']);
  });

  it('collects markdown images but skips remote URLs', () => {
    const attachments = extractAttachments('![a](assets/foto.jpg) ![b](https://x/y.png)');
    expect(attachments).toEqual(['assets/foto.jpg']);
  });

  it('ignores linked notes that are not binaries', () => {
    expect(extractAttachments('![[Eine Notiz]]')).toEqual([]);
  });
});

describe('tags', () => {
  it('merges frontmatter and inline tags, ignoring code blocks', () => {
    const parsed = parseMarkdown(SAMPLE, 'x.md');
    expect(parsed.tags).toEqual(['architektur', 'second-brain', 'wissen']);
  });

  it('ignores numeric references and mid-word hashes', () => {
    expect(extractTags('Siehe #123 und issue#45 aber #echt', {})).toEqual(['echt']);
  });

  it('accepts a comma separated frontmatter string', () => {
    expect(extractTags('', { tags: 'eins, zwei' })).toEqual(['eins', 'zwei']);
  });

  it('strips a leading hash from frontmatter tags', () => {
    expect(extractTags('', { tags: ['#eins'] })).toEqual(['eins']);
  });
});

describe('title, excerpt and word count', () => {
  it('prefers frontmatter title, then heading, then filename', () => {
    expect(parseMarkdown(SAMPLE, 'a/b.md').title).toBe('Local-First');
    expect(parseMarkdown('# Überschrift\ntext', 'a/b.md').title).toBe('Überschrift');
    expect(extractTitle('kein heading', 'a/b/datei.md')).toBe('datei');
  });

  it('strips markup and truncates the excerpt', () => {
    const excerpt = buildExcerpt('# Titel\n\n**Fett** und `code` und [Link](https://x)', 320);
    expect(excerpt).not.toContain('**');
    expect(excerpt).not.toContain('`');
    expect(excerpt).toContain('Link');

    const long = buildExcerpt('wort '.repeat(300), 50);
    expect(long.length).toBeLessThanOrEqual(50);
    expect(long.endsWith('…')).toBe(true);
  });

  it('counts words outside code blocks', () => {
    expect(countWords('eins zwei drei')).toBe(3);
    expect(countWords('eins ```ignoriert das``` zwei')).toBe(2);
  });
});

describe('backlink resolution', () => {
  it('resolves links by full path and by basename', () => {
    const backlinks = resolveBacklinks([
      {
        path: 'LifeOS/Knowledge/A.md',
        outgoingLinks: [{ target: 'B', alias: null, anchor: null, embed: false }],
      },
      {
        path: 'LifeOS/Knowledge/B.md',
        outgoingLinks: [{ target: 'LifeOS/Knowledge/A', alias: null, anchor: null, embed: false }],
      },
    ]);

    expect(backlinks.get('LifeOS/Knowledge/B.md')).toEqual(['LifeOS/Knowledge/A.md']);
    expect(backlinks.get('LifeOS/Knowledge/A.md')).toEqual(['LifeOS/Knowledge/B.md']);
  });

  it('prefers the shortest path when a basename is ambiguous', () => {
    const backlinks = resolveBacklinks([
      { path: 'Note.md', outgoingLinks: [] },
      { path: 'deep/nested/Note.md', outgoingLinks: [] },
      {
        path: 'Source.md',
        outgoingLinks: [{ target: 'Note', alias: null, anchor: null, embed: false }],
      },
    ]);
    expect(backlinks.get('Note.md')).toEqual(['Source.md']);
    expect(backlinks.get('deep/nested/Note.md')).toBeUndefined();
  });

  it('ignores self-links and unresolvable targets', () => {
    const backlinks = resolveBacklinks([
      {
        path: 'A.md',
        outgoingLinks: [
          { target: 'A', alias: null, anchor: null, embed: false },
          { target: 'Existiert nicht', alias: null, anchor: null, embed: false },
        ],
      },
    ]);
    expect(backlinks.size).toBe(0);
  });
});
