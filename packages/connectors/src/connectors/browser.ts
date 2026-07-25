import type { BrowserActivity, ConnectorHealth, ConnectorManifest } from '@lifeos/schemas';
import { nowIso } from '@lifeos/core';
import { BaseConnector } from '../sdk/base.js';
import {
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullResult,
  type PushAction,
  type PushResult,
} from '../sdk/types.js';

/**
 * Browser extension.
 *
 * The extension does not talk to any server. It posts to a loopback listener
 * inside the desktop app, authenticated with a pairing token the user copies
 * across once. This connector is the receiving half: it turns queued captures
 * into `BrowserActivity` records.
 *
 * Browser history is one of the categories locked out of cloud sync entirely,
 * which is why every record here is `local-only` and why the entity has no
 * table in the Supabase schema.
 */

export const BROWSER_MANIFEST: ConnectorManifest = {
  id: 'browser-extension',
  name: 'Browser-Erweiterung',
  category: 'browser',
  status: 'official',
  authenticationType: 'none',
  capabilities: ['read', 'import'],
  description:
    'Chrome-/Edge-Erweiterung mit einzeln aktivierbaren Berechtigungen: aktuelle Tabs, Lesezeichen, Verlauf, Downloads und „An LifeOS senden".',
  limitations: [
    'Die Erweiterung erfasst nichts, bevor du die jeweilige Berechtigung einzeln aktivierst.',
    'Sie sendet ausschließlich an eine LifeOS-Instanz auf diesem Gerät (127.0.0.1).',
    'Der Empfänger läuft nur in der Desktop-App und benötigt einen Kopplungstoken.',
    'Browserverlauf verlässt dieses Gerät niemals — die Kategorie ist vom Cloud-Sync ausgeschlossen.',
  ],
  reads: [
    {
      label: 'Besuchte Seiten, Lesezeichen, Downloads (je nach Freigabe)',
      entity: 'browser',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Als Second-Brain-Quelle gespeicherte Seiten',
      entity: 'browser',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'tabs', reason: 'Aktuellen Tab an LifeOS senden', optional: true },
    { scope: 'bookmarks', reason: 'Lesezeichen importieren', optional: true },
    { scope: 'history', reason: 'Browserverlauf erfassen', optional: true },
    { scope: 'downloads', reason: 'Downloads erfassen', optional: true },
  ],
  docsUrl: null,
  setupUrl: null,
  desktopOnly: true,
  featureFlag: null,
  pollIntervalMinutes: 5,
  rateLimit: null,
  phase: 2,
};

/** Shape the extension posts; mirrored in `apps/browser-extension/src/shared.ts`. */
export interface ExtensionCapture {
  kind: 'visit' | 'bookmark' | 'download' | 'saved-to-brain';
  url: string;
  title?: string;
  visitedAt: string;
  dwellSeconds?: number | null;
  selection?: string | null;
}

export class BrowserExtensionConnector extends BaseConnector {
  readonly manifest = BROWSER_MANIFEST;

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!context.platform.capabilities.localReceiver) {
      return {
        kind: 'failed',
        message:
          'Der Empfänger für die Erweiterung läuft nur in der Desktop-App. Im Browser kann LifeOS keinen lokalen Port öffnen.',
      };
    }
    if (input.kind !== 'manual' && input.kind !== 'oauth-start') {
      return { kind: 'failed', message: 'Die Erweiterung wird über den Kopplungstoken verbunden.' };
    }

    const account = await this.createAccount(context, {
      label: 'Browser-Erweiterung',
      settings: {
        port: Number(context.settings.receiverPort ?? 41789),
        // Recorded so the Privacy Centre can show what is actually flowing.
        acceptedKinds: ['saved-to-brain', 'bookmark', 'download', 'visit'],
      },
    });

    await context.audit({
      action: 'connector.connect',
      summary: 'Browser-Erweiterung gekoppelt',
      dataSources: ['browser-extension'],
      outcome: 'success',
    });
    return { kind: 'connected', account };
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!context.platform.capabilities.localReceiver) {
      return { ...base, reachable: false, message: 'Nur in der Desktop-App verfügbar' };
    }
    const count = await context.store.count('browser', (entry) => entry.source === this.id);
    return {
      ...base,
      reachable: true,
      message: `${count} erfasste Seite(n) · Empfänger auf 127.0.0.1:${context.account?.settings.port ?? 41789}`,
      itemsLastSync: count,
    };
  }

  /**
   * There is nothing to poll — the extension pushes. The pull path exists so
   * a scheduled sync can drain whatever arrived while the UI was closed; the
   * shell hands those captures in through `push({ type: 'ingest' })`.
   */
  override async pull(_context: ConnectorContext): Promise<PullResult[]> {
    return [
      this.emptyResult('browser', [
        'Die Erweiterung sendet aktiv an LifeOS; es gibt nichts abzurufen.',
      ]),
    ];
  }

  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    if (action.type !== 'ingest') {
      return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }

    const captures = (action.payload as { captures?: ExtensionCapture[] }).captures ?? [];
    if (captures.length === 0) return { ok: true, message: 'Nichts zu übernehmen.' };

    let stored = 0;
    for (const capture of captures) {
      const data = this.normalize(capture, 'browser') as Omit<
        BrowserActivity,
        | 'id' | 'userId' | 'createdAt' | 'updatedAt'
        | 'source' | 'sourceAccountId' | 'externalId'
        | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
      > | null;
      if (!data) continue;

      await context.repository.upsertExternal({
        collection: 'browser',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        // Same page visited twice at the same second is the same capture.
        externalId: `${capture.kind}:${capture.visitedAt}:${capture.url}`,
        rawPayload: capture,
        data,
      });
      stored += 1;
    }

    await context.audit({
      action: 'connector.ingest',
      summary: `${stored} Erfassung(en) aus der Browser-Erweiterung übernommen`,
      dataSources: ['browser-extension'],
      outcome: 'success',
    });

    return { ok: true, message: `${stored} Erfassung(en) übernommen.` };
  }

  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'browser') return raw;
    const capture = raw as ExtensionCapture;
    if (!capture?.url) return null;

    let domain: string;
    try {
      domain = new URL(capture.url).hostname;
    } catch {
      return null;
    }

    return {
      url: capture.url,
      domain,
      title: capture.title ?? capture.url,
      visitedAt: capture.visitedAt,
      dwellSeconds: capture.dwellSeconds ?? null,
      kind: capture.kind,
      privacyScope: 'local-only' as const,
      metadata: capture.selection ? { selection: capture.selection.slice(0, 2000) } : {},
      // Recorded so a later import can tell push-captures from a bulk import.
      ...(capture.kind === 'saved-to-brain' ? { savedAt: nowIso() } : {}),
    };
  }
}
