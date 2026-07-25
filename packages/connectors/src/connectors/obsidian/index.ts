import type {
  ConnectorHealth,
  ConnectorManifest,
  DocumentIndex,
  IndexedFile,
  Memory,
} from '@lifeos/schemas';
import { documentToEvent, hashPayload, nowIso, toDayKey } from '@lifeos/core';
import { BaseConnector } from '../../sdk/base.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
  type PushAction,
  type PushResult,
} from '../../sdk/types.js';
import { parseMarkdown, resolveBacklinks } from './markdown.js';

/**
 * Obsidian — the source of the Second Brain, and the highest-priority
 * connector.
 *
 * Behaviour that is not negotiable:
 *  - the vault folder is chosen explicitly by the user, nothing else is read
 *  - binary attachments are recorded as metadata and never leave the device
 *  - new daily notes may be created freely; existing notes are only modified
 *    after an explicit confirmation, and never when the file changed on disk
 *    since we last read it
 */

export const OBSIDIAN_MANIFEST: ConnectorManifest = {
  id: 'obsidian',
  name: 'Obsidian',
  category: 'knowledge',
  status: 'official',
  authenticationType: 'local-filesystem',
  capabilities: ['read', 'write', 'files', 'search', 'polling'],
  description:
    'Indexiert dein Obsidian-Vault: Markdown, Frontmatter, Tags, Wikilinks, Backlinks und eingebettete Medien. Erstellt Daily Notes und speichert KI-Erinnerungen als lesbare Markdown-Dateien.',
  limitations: [
    'Nur in der Desktop-App verfügbar (benötigt Dateisystemzugriff).',
    'Binärdateien (Bilder, Audio, Video, PDF) werden nur als Metadaten erfasst.',
    'Bestehende Notizen werden ausschließlich nach ausdrücklicher Bestätigung verändert.',
  ],
  reads: [
    {
      label: 'Markdown-Dateien (Titel, Tags, Frontmatter, Links, Auszug)',
      entity: 'documents',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Eingebettete Medien (nur Dateiname und Größe)',
      entity: 'documents',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
      notes: 'Der Dateiinhalt wird niemals gelesen oder übertragen.',
    },
  ],
  writes: [
    {
      label: 'Neue Daily Notes in LifeOS/Daily',
      entity: 'documents',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: true,
      requiresConfirmation: false,
      notes: 'Nur wenn die Datei noch nicht existiert.',
    },
    {
      label: 'Bestehende Notizen ändern',
      entity: 'documents',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
    {
      label: 'KI-Erinnerungen in LifeOS/Memory',
      entity: 'memories',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [],
  docsUrl: 'https://help.obsidian.md/',
  setupUrl: null,
  desktopOnly: true,
  featureFlag: null,
  pollIntervalMinutes: 15,
  rateLimit: null,
  phase: 1,
};

/** Folders LifeOS owns inside the vault. */
export const DEFAULT_VAULT_FOLDERS = {
  inbox: 'LifeOS/Inbox',
  daily: 'LifeOS/Daily',
  projects: 'LifeOS/Projects',
  knowledge: 'LifeOS/Knowledge',
  goals: 'LifeOS/Goals',
  memory: 'LifeOS/Memory',
  reports: 'LifeOS/Reports',
  attachments: 'LifeOS/Attachments',
} as const;

export interface ObsidianSettings {
  vaultPath: string;
  ignoredGlobs: string[];
  folders: Record<string, string>;
}

export class ObsidianConnector extends BaseConnector {
  readonly manifest = OBSIDIAN_MANIFEST;

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    this.requireDesktop(context);

    let path: string | null = null;
    if (input.kind === 'directory') path = input.path;
    else if (input.kind === 'oauth-start')
      path = await context.platform.pickDirectory('Obsidian-Vault auswählen');

    if (!path) return { kind: 'failed', message: 'Kein Vault-Ordner ausgewählt.' };

    const label = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    const account = await this.createAccount(context, {
      label,
      settings: {
        vaultPath: path,
        folders: DEFAULT_VAULT_FOLDERS,
        ignoredGlobs: ['.obsidian/**', '.trash/**', '.git/**'],
      },
    });

    await context.audit({
      action: 'connector.connect',
      summary: `Obsidian-Vault verbunden: ${label}`,
      dataSources: ['obsidian'],
      outcome: 'success',
      metadata: { vaultPath: path },
    });

    return { kind: 'connected', account };
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    const vaultPath = this.vaultPath(context);
    if (!vaultPath) {
      return { ...base, reachable: false, message: 'Kein Vault ausgewählt' };
    }
    if (!context.platform.capabilities.filesystem) {
      return { ...base, reachable: false, message: 'Nur in der Desktop-App verfügbar' };
    }
    const documentCount = await context.store.count(
      'documents',
      (document) => document.source === this.id,
    );
    return {
      ...base,
      reachable: true,
      message: `${documentCount} Dateien indexiert`,
      itemsLastSync: documentCount,
    };
  }

  /**
   * Full vault scan.
   *
   * Runs the native indexer, upserts one DocumentIndex per file, resolves
   * backlinks across the whole set, projects new/updated notes onto the
   * timeline and removes records for files that disappeared.
   */
  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    this.requireDesktop(context);
    const vaultPath = this.vaultPath(context);
    if (!vaultPath) {
      return [this.emptyResult('documents', ['Kein Vault ausgewählt'])];
    }

    const warnings: string[] = [];
    let scan;
    try {
      scan = await context.platform.indexDirectory(vaultPath, {
        ignoredGlobs: this.settingArray(context, 'ignoredGlobs', [
          '.obsidian/**',
          '.trash/**',
          '.git/**',
        ]),
      });
    } catch (error) {
      await this.recordFailure(context, error);
      throw error instanceof ConnectorError
        ? error
        : new ConnectorError(`Vault konnte nicht gelesen werden: ${String(error)}`, {
            connectorId: this.id,
            kind: 'config',
            retryable: false,
          });
    }

    for (const skipped of scan.skipped) {
      warnings.push(`${skipped.path}: ${skipped.reason}`);
    }

    const limit = options.limit ?? Number.POSITIVE_INFINITY;
    const files = scan.files.slice(0, limit);

    let created = 0;
    let updated = 0;
    let unchanged = 0;
    const records: DocumentIndex[] = [];

    for (const file of files) {
      const result = await context.repository.upsertExternal({
        collection: 'documents',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId: file.path,
        rawPayload: { checksum: file.checksum, modifiedAt: file.modifiedAt },
        data: this.toDocument(file),
      });
      records.push(result.record);
      if (result.outcome === 'created') created += 1;
      else if (result.outcome === 'updated') updated += 1;
      else unchanged += 1;

      if (result.outcome !== 'unchanged') {
        const event = documentToEvent(result.record, result.outcome === 'created');
        await context.store.put('events', event);
      }
    }

    // Backlinks can only be computed once every document is known.
    const backlinks = resolveBacklinks(
      records.map((record) => ({ path: record.path, outgoingLinks: record.outgoingLinks })),
    );
    for (const record of records) {
      const incoming = backlinks.get(record.path) ?? [];
      if (incoming.join('|') !== record.backlinks.join('|')) {
        await context.store.put('documents', { ...record, backlinks: incoming });
      }
    }

    // Files removed from disk must disappear from the index too.
    const known = new Set(files.map((file) => file.path));
    const removed = await context.store.deleteWhere(
      'documents',
      (document) => document.source === this.id && !known.has(document.path),
    );
    if (removed > 0) warnings.push(`${removed} gelöschte Datei(en) aus dem Index entfernt`);

    await this.recordSuccess(context, files.length);
    await context.audit({
      action: 'connector.pull',
      summary: `Obsidian indexiert: ${files.length} Dateien (${created} neu, ${updated} geändert)`,
      dataSources: ['obsidian'],
      outcome: 'success',
    });

    return [
      {
        entity: 'documents',
        itemsRead: files.length,
        created,
        updated,
        unchanged,
        cursor: scan.scannedAt,
        hasMore: scan.files.length > files.length,
        warnings,
      },
    ];
  }

  /**
   * Write actions.
   *
   * `create-daily-note` refuses to touch an existing file. `write-note` and
   * `append-note` always go through `context.confirm` first, and both pass
   * the checksum we last saw so the platform layer can reject the write if
   * the file changed underneath us.
   */
  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    this.requireDesktop(context);
    const vaultPath = this.vaultPath(context);
    if (!vaultPath) return { ok: false, message: 'Kein Vault ausgewählt.' };

    switch (action.type) {
      case 'create-daily-note':
        return this.createDailyNote(
          context,
          vaultPath,
          action.payload as { date?: string; contents: string },
        );
      case 'write-note':
        return this.writeNote(context, vaultPath, action.payload as WriteNotePayload);
      case 'save-memory':
        return this.saveMemory(context, vaultPath, action.payload as Memory);
      default:
        return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }
  }

  private async createDailyNote(
    context: ConnectorContext,
    vaultPath: string,
    payload: { date?: string; contents: string },
  ): Promise<PushResult> {
    const date = payload.date ?? toDayKey(context.now());
    const folder = this.folder(context, 'daily');
    const relativePath = `${folder}/${date}.md`;
    const absolutePath = joinPath(vaultPath, relativePath);

    const existing = await context.platform.fileChecksum(absolutePath);
    if (existing) {
      return {
        ok: false,
        message: `Daily Note ${date} existiert bereits — bestehende Notizen werden nicht überschrieben.`,
      };
    }

    const result = await context.platform.writeTextFile(absolutePath, payload.contents, {
      overwrite: false,
      createDirectories: true,
    });

    await context.audit({
      action: 'obsidian.create-daily-note',
      summary: `Daily Note erstellt: ${relativePath}`,
      dataSources: ['obsidian'],
      targetEntity: 'documents',
      outcome: result.written ? 'success' : 'failed',
    });

    return {
      ok: result.written,
      message: result.written
        ? `Daily Note erstellt: ${relativePath}`
        : 'Datei konnte nicht geschrieben werden.',
      externalId: relativePath,
    };
  }

  private async writeNote(
    context: ConnectorContext,
    vaultPath: string,
    payload: WriteNotePayload,
  ): Promise<PushResult> {
    const absolutePath = joinPath(vaultPath, payload.path);
    const currentChecksum = await context.platform.fileChecksum(absolutePath);
    const isNew = currentChecksum === null;

    if (!isNew) {
      const approved = await context.confirm({
        action: 'obsidian.overwrite',
        summary: `Notiz "${payload.path}" ändern`,
        preview: buildDiffPreview(payload.previousContents ?? '', payload.contents),
        risk: 'high',
        payload: { path: payload.path },
      });
      if (!approved) {
        await context.audit({
          action: 'obsidian.overwrite',
          summary: `Änderung an ${payload.path} abgelehnt`,
          dataSources: ['obsidian'],
          requiredConfirmation: true,
          confirmedByUser: false,
          outcome: 'denied',
        });
        return { ok: false, message: 'Änderung abgebrochen.', awaitingConfirmation: false };
      }
    }

    const result = await context.platform.writeTextFile(absolutePath, payload.contents, {
      overwrite: !isNew,
      createDirectories: true,
      expectedChecksum: payload.expectedChecksum ?? currentChecksum,
    });

    if (!result.written && result.conflict) {
      return {
        ok: false,
        message:
          'Die Datei wurde seit dem letzten Lesen geändert. LifeOS überschreibt nichts unbemerkt — bitte Konflikt prüfen.',
      };
    }

    await context.audit({
      action: isNew ? 'obsidian.create-note' : 'obsidian.overwrite',
      summary: `${isNew ? 'Notiz erstellt' : 'Notiz geändert'}: ${payload.path}`,
      dataSources: ['obsidian'],
      targetEntity: 'documents',
      requiredConfirmation: !isNew,
      confirmedByUser: !isNew,
      outcome: result.written ? 'success' : 'failed',
    });

    return {
      ok: result.written,
      message: result.written ? `Gespeichert: ${payload.path}` : 'Schreiben fehlgeschlagen.',
      externalId: payload.path,
    };
  }

  /** Memories are Markdown files first, index rows second. */
  private async saveMemory(
    context: ConnectorContext,
    vaultPath: string,
    memory: Memory,
  ): Promise<PushResult> {
    const approved = await context.confirm({
      action: 'memory.persist',
      summary: `Erinnerung dauerhaft speichern: "${memory.title}"`,
      preview: memory.content,
      risk: 'medium',
      payload: memory,
    });
    if (!approved) {
      return { ok: false, message: 'Erinnerung nicht gespeichert.' };
    }

    const folder = this.folder(context, 'memory');
    const fileName = `${slugify(memory.title)}.md`;
    const relativePath = `${folder}/${fileName}`;
    const contents = renderMemoryMarkdown(memory);

    const result = await context.platform.writeTextFile(
      joinPath(vaultPath, relativePath),
      contents,
      {
        overwrite: true,
        createDirectories: true,
      },
    );

    await context.store.put('memories', {
      ...memory,
      vaultPath: relativePath,
      confirmedByUser: true,
      confirmedAt: nowIso(),
      updatedAt: nowIso(),
    });

    await context.audit({
      action: 'memory.persist',
      summary: `Erinnerung gespeichert: ${relativePath}`,
      dataSources: ['obsidian'],
      targetEntity: 'memories',
      targetEntityId: memory.id,
      requiredConfirmation: true,
      confirmedByUser: true,
      outcome: result.written ? 'success' : 'failed',
    });

    return {
      ok: result.written,
      message: `Erinnerung gespeichert: ${relativePath}`,
      externalId: relativePath,
    };
  }

  /** Parse a single note read at runtime (preview, merge, memory rewrite). */
  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'documents' || typeof raw !== 'object' || raw === null) return raw;
    const input = raw as { path: string; contents: string };
    if (typeof input.contents !== 'string') return raw;
    return parseMarkdown(input.contents, input.path);
  }

  private toDocument(
    file: IndexedFile,
  ): Omit<
    DocumentIndex,
    | 'id'
    | 'userId'
    | 'createdAt'
    | 'updatedAt'
    | 'source'
    | 'sourceAccountId'
    | 'externalId'
    | 'importedAt'
    | 'lastSyncedAt'
    | 'rawPayloadHash'
  > {
    const isBinary = file.kind !== 'markdown' && file.kind !== 'text' && file.kind !== 'code';
    return {
      path: file.path,
      absolutePath: file.absolutePath,
      title: file.title,
      kind: file.kind,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      tags: file.tags,
      frontmatter: file.frontmatter,
      checksum: file.checksum,
      modifiedAt: file.modifiedAt,
      localOnly: true,
      extractedTextAvailable: file.extractedTextAvailable,
      thumbnailAvailable: false,
      excerpt: isBinary ? null : file.excerpt,
      wordCount: file.wordCount,
      outgoingLinks: file.outgoingLinks,
      backlinks: [],
      attachments: file.attachments,
      privacyScope: 'local-only',
      metadata: { binary: isBinary },
    };
  }

  private vaultPath(context: ConnectorContext): string | null {
    const value = context.account?.settings.vaultPath ?? context.settings.vaultPath;
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  private folder(context: ConnectorContext, key: keyof typeof DEFAULT_VAULT_FOLDERS): string {
    const folders = (context.account?.settings.folders ?? {}) as Record<string, string>;
    return folders[key] ?? DEFAULT_VAULT_FOLDERS[key];
  }

  private settingArray(context: ConnectorContext, key: string, fallback: string[]): string[] {
    const value = context.account?.settings[key];
    return Array.isArray(value) ? (value as string[]) : fallback;
  }
}

export interface WriteNotePayload {
  path: string;
  contents: string;
  previousContents?: string;
  expectedChecksum?: string | null;
}

export function joinPath(root: string, relative: string): string {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const trimmedRoot = root.replace(/[\\/]+$/, '');
  const trimmedRelative = relative.replace(/^[\\/]+/, '');
  return `${trimmedRoot}${separator}${separator === '\\' ? trimmedRelative.replace(/\//g, '\\') : trimmedRelative}`;
}

export function slugify(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'notiz'
  );
}

export function renderMemoryMarkdown(memory: Memory): string {
  return [
    '---',
    `title: ${memory.title}`,
    `kind: ${memory.kind}`,
    `created: ${memory.createdAt}`,
    `agent: ${memory.createdByAgent ?? 'user'}`,
    `confirmed: ${memory.confirmedByUser}`,
    `tags: [${['lifeos', 'memory', ...memory.tags].join(', ')}]`,
    '---',
    '',
    `# ${memory.title}`,
    '',
    memory.content,
    '',
    '> Diese Erinnerung wurde von LifeOS angelegt. Du kannst sie hier jederzeit bearbeiten oder löschen.',
    '',
  ].join('\n');
}

/** Compact line-level diff used as the confirmation preview. */
export function buildDiffPreview(before: string, after: string, maxLines = 40): string {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  const lines: string[] = [];
  const max = Math.max(beforeLines.length, afterLines.length);

  for (let i = 0; i < max && lines.length < maxLines; i += 1) {
    const left = beforeLines[i];
    const right = afterLines[i];
    if (left === right) continue;
    if (left !== undefined) lines.push(`- ${left}`);
    if (right !== undefined) lines.push(`+ ${right}`);
  }
  if (lines.length === 0) return '(keine inhaltlichen Änderungen)';
  if (max > maxLines) lines.push(`… ${max - maxLines} weitere Zeilen`);
  return lines.join('\n');
}

/** Stable checksum for content we produced, comparable with the indexer's. */
export function contentChecksum(contents: string): string {
  return hashPayload(contents);
}
