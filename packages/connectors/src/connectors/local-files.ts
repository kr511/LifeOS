import type { ConnectorHealth, ConnectorManifest, DocumentIndex } from '@lifeos/schemas';
import { documentToEvent } from '@lifeos/core';
import { BaseConnector } from '../sdk/base.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
} from '../sdk/types.js';

/**
 * Local files.
 *
 * Indexes directories the user has explicitly granted — never the whole disk.
 * Text-like files contribute an excerpt; audio and video are recorded as
 * metadata only. Nothing here is ever uploaded.
 */

export const LOCAL_FILES_MANIFEST: ConnectorManifest = {
  id: 'local-files',
  name: 'Lokale Dateien',
  category: 'files',
  status: 'official',
  authenticationType: 'local-filesystem',
  capabilities: ['read', 'files', 'search', 'polling'],
  description:
    'Indexiert ausgewählte Ordner: PDF, Markdown, Text, Office-Dateien und Bilder. Videos und Audios werden nur mit Metadaten erfasst.',
  limitations: [
    'Nur in der Desktop-App verfügbar.',
    'Nur ausdrücklich freigegebene Ordner werden gelesen.',
    'Für Videos und Audios werden keine Inhalte, sondern nur Metadaten erfasst.',
    'Transkripte und Vorschauen werden — falls aktiviert — ausschließlich lokal erzeugt.',
  ],
  reads: [
    {
      label: 'Dateimetadaten und Textauszüge aus freigegebenen Ordnern',
      entity: 'documents',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [],
  docsUrl: null,
  setupUrl: null,
  desktopOnly: true,
  featureFlag: null,
  pollIntervalMinutes: 60,
  rateLimit: null,
  phase: 1,
};

export class LocalFilesConnector extends BaseConnector {
  readonly manifest = LOCAL_FILES_MANIFEST;

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    this.requireDesktop(context);

    let path: string | null = null;
    if (input.kind === 'directory') path = input.path;
    else if (input.kind === 'oauth-start')
      path = await context.platform.pickDirectory('Ordner freigeben');
    if (!path) return { kind: 'failed', message: 'Kein Ordner ausgewählt.' };

    const existing = this.roots(context);
    const roots = existing.includes(path) ? existing : [...existing, path];

    const account = await this.createAccount(context, {
      label: roots.length === 1 ? path : `${roots.length} Ordner`,
      settings: { roots },
    });

    await context.audit({
      action: 'connector.connect',
      summary: `Ordner freigegeben: ${path}`,
      dataSources: ['local-files'],
      outcome: 'success',
      metadata: { roots },
    });

    return { kind: 'connected', account };
  }

  /** Revoke a single root without disconnecting the whole connector. */
  async revokeRoot(context: ConnectorContext, path: string): Promise<string[]> {
    const roots = this.roots(context).filter((root) => root !== path);
    if (context.account) {
      await context.store.put('connectorAccounts', {
        ...context.account,
        settings: { ...context.account.settings, roots },
        updatedAt: new Date().toISOString(),
      });
    }
    await context.store.deleteWhere(
      'documents',
      (document) => document.source === this.id && Boolean(document.absolutePath?.startsWith(path)),
    );
    await context.audit({
      action: 'connector.revoke-directory',
      summary: `Ordnerfreigabe entzogen: ${path}`,
      dataSources: ['local-files'],
      outcome: 'success',
    });
    return roots;
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    const roots = this.roots(context);
    if (roots.length === 0) {
      return { ...base, reachable: false, message: 'Keine Ordner freigegeben' };
    }
    const count = await context.store.count('documents', (document) => document.source === this.id);
    return {
      ...base,
      reachable: context.platform.capabilities.filesystem,
      message: `${roots.length} Ordner · ${count} Dateien indexiert`,
      itemsLastSync: count,
    };
  }

  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    this.requireDesktop(context);
    const roots = this.roots(context);
    if (roots.length === 0) return [this.emptyResult('documents', ['Keine Ordner freigegeben'])];

    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let itemsRead = 0;
    const warnings: string[] = [];
    const seen = new Set<string>();

    for (const root of roots) {
      let scan;
      try {
        scan = await context.platform.indexDirectory(root, {
          ignoredGlobs: ['node_modules/**', '.git/**', '**/.DS_Store'],
          metadataOnlyExtensions: ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'wav', 'flac', 'm4a'],
          maxFileSizeBytes: 25 * 1024 * 1024,
        });
      } catch (error) {
        warnings.push(`${root}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }

      for (const skipped of scan.skipped) warnings.push(`${skipped.path}: ${skipped.reason}`);

      const limit = options.limit ?? Number.POSITIVE_INFINITY;
      for (const file of scan.files.slice(0, limit)) {
        itemsRead += 1;
        seen.add(file.absolutePath);
        const isTextual = ['markdown', 'text', 'code', 'pdf', 'office'].includes(file.kind);
        const data: Omit<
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
        > = {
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
          excerpt: isTextual ? file.excerpt : null,
          wordCount: file.wordCount,
          outgoingLinks: [],
          backlinks: [],
          attachments: [],
          privacyScope: 'local-only',
          metadata: { root, metadataOnly: !isTextual },
        };

        const result = await context.repository.upsertExternal({
          collection: 'documents',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: file.absolutePath,
          rawPayload: { checksum: file.checksum, modifiedAt: file.modifiedAt },
          data,
        });

        if (result.outcome === 'created') created += 1;
        else if (result.outcome === 'updated') updated += 1;
        else unchanged += 1;

        if (result.outcome === 'created') {
          await context.store.put('events', documentToEvent(result.record, true));
        }
      }
    }

    const removed = await context.store.deleteWhere(
      'documents',
      (document) =>
        document.source === this.id &&
        Boolean(document.absolutePath) &&
        !seen.has(document.absolutePath as string),
    );
    if (removed > 0) warnings.push(`${removed} gelöschte Datei(en) aus dem Index entfernt`);

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'documents',
        itemsRead,
        created,
        updated,
        unchanged,
        cursor: new Date().toISOString(),
        hasMore: false,
        warnings,
      },
    ];
  }

  override async disconnect(
    context: ConnectorContext,
    options: { deleteData?: boolean } = {},
  ): Promise<void> {
    await super.disconnect(context, options);
    if (context.account) {
      await context.store.put('connectorAccounts', {
        ...context.account,
        status: 'disconnected',
        settings: { ...context.account.settings, roots: [] },
        updatedAt: new Date().toISOString(),
      });
    }
  }

  private roots(context: ConnectorContext): string[] {
    const value = context.account?.settings.roots ?? context.settings.roots;
    return Array.isArray(value) ? (value as string[]) : [];
  }

  protected override requireDesktop(context: ConnectorContext): void {
    if (!context.platform.capabilities.filesystem) {
      throw new ConnectorError('Lokale Dateien benötigen die Desktop-App.', {
        connectorId: this.id,
        kind: 'not-supported',
        retryable: false,
      });
    }
  }
}
