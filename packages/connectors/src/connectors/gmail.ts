import type { ConnectorHealth, ConnectorManifest, EmailReference } from '@lifeos/schemas';
import { nowIso } from '@lifeos/core';
import { BaseConnector } from '../sdk/base.js';
import { RateLimiter, requestJson, withRetry } from '../sdk/http.js';
import { GOOGLE_AUTH_PARAMS, OAUTH_ENDPOINTS, OAuthManager } from '../sdk/oauth.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
  type PushAction,
  type PushResult,
} from '../sdk/types.js';

/**
 * Gmail.
 *
 * Only headers are stored: sender, subject, date, snippet, labels. The
 * message body is fetched on demand, kept for the length of the session and
 * never written to the store — `EmailReference` has no body field, and the
 * entity is locked out of cloud sync entirely.
 *
 * LifeOS creates drafts. It does not send. There is no send call in this
 * file, and `gmail.send` is not among the requested scopes.
 *
 * Endpoints (Gmail API v1, all documented):
 *   GET  /users/me/messages
 *   GET  /users/me/messages/{id}?format=metadata
 *   GET  /users/me/messages/{id}?format=full   (on demand only)
 *   GET  /users/me/labels
 *   POST /users/me/drafts
 */

const API_BASE = 'https://gmail.googleapis.com/gmail/v1';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
];

export const GMAIL_MANIFEST: ConnectorManifest = {
  id: 'gmail',
  name: 'Gmail',
  category: 'communication',
  status: 'official',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'write', 'polling', 'search'],
  description:
    'Zeigt ungelesene und wichtige Nachrichten mit Absender, Betreff, Datum und Snippet. Vollständige Inhalte werden nur auf Anforderung geladen. Antworten entstehen ausschließlich als Entwurf.',
  limitations: [
    'Vollständige E-Mail-Inhalte werden nie gespeichert und nie synchronisiert.',
    'LifeOS versendet nichts — es legt ausschließlich Entwürfe an.',
    'Benötigt eine eigene Google-OAuth-Client-ID (kostenlos).',
  ],
  reads: [
    {
      label: 'Nachrichtenkopf (Absender, Betreff, Datum, Snippet, Labels)',
      entity: 'emails',
      privacyScope: 'sensitive',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Vollständiger Nachrichtentext (nur auf Anforderung, nicht gespeichert)',
      entity: 'emails',
      privacyScope: 'sensitive',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: true,
    },
  ],
  writes: [
    {
      label: 'Antwort als Entwurf anlegen',
      entity: 'emails',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
      notes: 'Der Entwurf wird nicht versendet.',
    },
  ],
  requiredScopes: [
    {
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      reason: 'Nachrichtenkopfdaten lesen',
      optional: false,
    },
    {
      scope: 'https://www.googleapis.com/auth/gmail.compose',
      reason: 'Entwürfe anlegen (kein Versand)',
      optional: true,
    },
  ],
  docsUrl: 'https://developers.google.com/gmail/api/reference/rest',
  setupUrl: 'https://console.cloud.google.com/apis/credentials',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 10,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 2,
};

interface GmailMessageList {
  messages?: Array<{ id: string; threadId: string }>;
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
    parts?: GmailPart[];
    body?: { data?: string; size?: number };
    mimeType?: string;
    filename?: string;
  };
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

export interface GmailConfig {
  clientId: string;
  redirectUri: string;
  tokenExchangeUrl?: string | null;
}

export class GmailConnector extends BaseConnector {
  readonly manifest = GMAIL_MANIFEST;
  private readonly limiter = new RateLimiter(30, 60_000);
  private readonly oauth: OAuthManager;

  constructor(config: GmailConfig) {
    super();
    this.oauth = new OAuthManager('gmail', OAUTH_ENDPOINTS.google, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scopes: GMAIL_SCOPES,
      extraAuthParams: GOOGLE_AUTH_PARAMS,
      tokenExchangeUrl: config.tokenExchangeUrl ?? null,
      providerKey: 'google',
    });
  }

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!this.oauth.configured) {
      return {
        kind: 'failed',
        message:
          'Keine Google-Client-ID konfiguriert. Trage VITE_GOOGLE_CLIENT_ID in deine .env.local ein.',
      };
    }

    if (input.kind === 'oauth-start') {
      const prepared = await this.oauth.startAuthorization();
      return { kind: 'redirect', ...prepared };
    }
    if (input.kind !== 'oauth-callback') {
      return { kind: 'failed', message: 'Gmail benötigt den OAuth-Ablauf.' };
    }

    try {
      this.oauth.verifyCallbackState(context.settings.oauthState as string | undefined, input.state);
      const tokens = await this.oauth.exchangeCode(context, input.code, input.verifier);

      const profile = await this.request<{ emailAddress: string; messagesTotal: number }>(
        context,
        '/users/me/profile',
        tokens.accessToken,
      );

      const ref = await this.oauth.persist(context, tokens, `Gmail · ${profile.data.emailAddress}`);
      const account = await this.createAccount(context, {
        label: profile.data.emailAddress,
        secretRef: ref,
        grantedScopes: tokens.scope.split(' ').filter(Boolean),
        settings: {
          emailAddress: profile.data.emailAddress,
          query: 'is:unread',
          maxMessages: 50,
        },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Gmail verbunden: ${profile.data.emailAddress}`,
        dataSources: ['gmail'],
        outcome: 'success',
      });

      return { kind: 'connected', account };
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'Verbindung fehlgeschlagen.',
      };
    }
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!this.oauth.configured) {
      return { ...base, reachable: false, message: 'Keine Google-Client-ID konfiguriert' };
    }
    const token = await this.oauth.accessToken(context);
    if (!token) return { ...base, reachable: false, message: 'Nicht angemeldet' };

    try {
      const profile = await this.request<{ emailAddress: string }>(
        context,
        '/users/me/profile',
        token,
      );
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Verbunden als ${profile.data.emailAddress}`,
      };
    } catch (error) {
      return {
        ...base,
        status: error instanceof ConnectorError && error.options.kind === 'auth' ? 'expired' : 'error',
        reachable: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Pull message *metadata* only.
   *
   * `format=metadata` with an explicit header list means the API never sends
   * us a body in the first place — the safest way to guarantee we do not
   * store one is not to receive it.
   */
  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.oauth.accessToken(context);
    if (!token) return [this.emptyResult('emails', ['Nicht bei Google angemeldet'])];

    const query = String(context.account?.settings.query ?? 'is:unread');
    const limit = options.limit ?? Number(context.account?.settings.maxMessages ?? 50);
    const warnings: string[] = [];

    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let itemsRead = 0;

    try {
      const list = await this.request<GmailMessageList>(
        context,
        `/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${limit}`,
        token,
      );
      const messages = list.data.messages ?? [];

      for (const stub of messages) {
        try {
          const detail = await this.request<GmailMessage>(
            context,
            `/users/me/messages/${stub.id}?format=metadata` +
              '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date',
            token,
          );
          itemsRead += 1;

          const data = this.normalize(detail.data, 'emails') as Omit<
            EmailReference,
            | 'id' | 'userId' | 'createdAt' | 'updatedAt'
            | 'source' | 'sourceAccountId' | 'externalId'
            | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
          > | null;
          if (!data) continue;

          const result = await context.repository.upsertExternal({
            collection: 'emails',
            source: this.id,
            sourceAccountId: context.account?.id ?? null,
            externalId: stub.id,
            // The raw payload is metadata only — no body ever reaches storage.
            rawPayload: { labelIds: detail.data.labelIds, internalDate: detail.data.internalDate },
            data,
          });

          if (result.outcome === 'created') created += 1;
          else if (result.outcome === 'updated') updated += 1;
          else unchanged += 1;
        } catch (error) {
          warnings.push(`${stub.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'emails',
        itemsRead,
        created,
        updated,
        unchanged,
        cursor: nowIso(),
        hasMore: false,
        warnings,
      },
    ];
  }

  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    const token = await this.oauth.accessToken(context);
    if (!token) return { ok: false, message: 'Nicht bei Google angemeldet.' };

    if (action.type === 'load-body') {
      return this.loadBody(context, token, action.payload as { messageId: string });
    }
    if (action.type !== 'create-draft') {
      return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }

    const payload = action.payload as {
      to: string;
      subject: string;
      body: string;
      threadId?: string | null;
      inReplyTo?: string | null;
    };

    const approved = await context.confirm({
      action: 'email.draft',
      summary: `E-Mail-Entwurf anlegen an ${payload.to}`,
      preview: [`An: ${payload.to}`, `Betreff: ${payload.subject}`, '', payload.body].join('\n'),
      risk: 'medium',
      payload,
    });
    if (!approved) {
      await context.audit({
        action: 'email.draft',
        summary: 'Entwurf abgelehnt',
        dataSources: ['gmail'],
        requiredConfirmation: true,
        confirmedByUser: false,
        outcome: 'denied',
      });
      return { ok: false, message: 'Entwurf nicht angelegt.' };
    }

    try {
      const raw = base64UrlEncode(buildRfc822(payload));
      const response = await this.request<{ id: string; message?: { id: string } }>(
        context,
        '/users/me/drafts',
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: { raw, ...(payload.threadId ? { threadId: payload.threadId } : {}) },
          }),
        },
      );

      await context.audit({
        action: 'email.draft',
        summary: `Entwurf angelegt an ${payload.to}`,
        dataSources: ['gmail'],
        targetEntity: 'emails',
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'success',
      });

      return {
        ok: true,
        message: 'Entwurf in Gmail angelegt — er wurde nicht versendet.',
        externalId: response.data.id,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await context.audit({
        action: 'email.draft',
        summary: 'Entwurf fehlgeschlagen',
        dataSources: ['gmail'],
        outcome: 'failed',
        errorMessage: message,
      });
      return { ok: false, message };
    }
  }

  /**
   * Fetch a body on demand. It is returned to the caller and deliberately
   * never written to the store.
   */
  private async loadBody(
    context: ConnectorContext,
    token: string,
    payload: { messageId: string },
  ): Promise<PushResult> {
    const approved = await context.confirm({
      action: 'email.read-body',
      summary: 'Vollständigen Nachrichtentext laden',
      preview:
        'Der Text wird nur angezeigt und nicht gespeichert. Er verlässt dieses Gerät nicht.',
      risk: 'low',
    });
    if (!approved) return { ok: false, message: 'Abgebrochen.' };

    try {
      const response = await this.request<GmailMessage>(
        context,
        `/users/me/messages/${payload.messageId}?format=full`,
        token,
      );
      await context.audit({
        action: 'email.read-body',
        summary: 'Nachrichtentext geladen (nicht gespeichert)',
        dataSources: ['gmail'],
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'success',
      });
      return { ok: true, message: extractPlainText(response.data) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'emails') return raw;
    const message = raw as GmailMessage;
    if (!message?.id) return null;

    const headers = new Map(
      (message.payload?.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]),
    );
    const from = headers.get('from') ?? '';
    const { name, address } = parseAddress(from);
    const labels = message.labelIds ?? [];

    const receivedAt = message.internalDate
      ? new Date(Number(message.internalDate)).toISOString()
      : (headers.get('date') ? new Date(headers.get('date') as string).toISOString() : nowIso());

    return {
      threadId: message.threadId ?? null,
      fromAddress: address,
      fromName: name,
      toAddresses: splitAddresses(headers.get('to') ?? ''),
      subject: headers.get('subject') ?? '',
      snippet: message.snippet ?? '',
      receivedAt,
      unread: labels.includes('UNREAD'),
      starred: labels.includes('STARRED'),
      important: labels.includes('IMPORTANT'),
      labels,
      hasAttachments: false,
      bodyCachedLocally: false,
      webUrl: `https://mail.google.com/mail/u/0/#inbox/${message.id}`,
      privacyScope: 'sensitive' as const,
      metadata: {},
    };
  }

  override async refreshAuthentication(context: ConnectorContext): Promise<boolean> {
    return (await this.oauth.refresh(context)) !== null;
  }

  private request<T>(
    context: ConnectorContext,
    path: string,
    token: string,
    init: RequestInit = {},
  ) {
    return withRetry(() =>
      requestJson<T>(`${API_BASE}${path}`, {
        ...init,
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(init.headers ?? {}),
        },
      }),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

export function parseAddress(value: string): { name: string | null; address: string | null } {
  const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/.exec(value);
  if (match) {
    return { name: match[1]?.trim() || null, address: match[2]?.trim() ?? null };
  }
  const trimmed = value.trim();
  return trimmed ? { name: null, address: trimmed } : { name: null, address: null };
}

/**
 * Split a recipient header into addresses.
 *
 * Splitting on every comma is wrong: `"Nachname, Vorname" <a@x.de>` is one
 * recipient, and naive splitting turns the display name into a bogus second
 * address. Commas inside quotes or angle brackets are therefore ignored.
 */
export function splitAddresses(value: string): string[] {
  if (!value) return [];

  const entries: string[] = [];
  let current = '';
  let inQuotes = false;
  let inAngles = false;

  for (const character of value) {
    if (character === '"') inQuotes = !inQuotes;
    else if (character === '<') inAngles = true;
    else if (character === '>') inAngles = false;

    if (character === ',' && !inQuotes && !inAngles) {
      entries.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  entries.push(current);

  return entries
    .map((entry) => parseAddress(entry).address)
    .filter((entry): entry is string => Boolean(entry));
}

/** RFC 822 message for the drafts endpoint. */
export function buildRfc822(input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string | null;
}): string {
  const lines = [
    `To: ${input.to}`,
    `Subject: ${encodeHeader(input.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
  ];
  if (input.inReplyTo) {
    lines.push(`In-Reply-To: ${input.inReplyTo}`, `References: ${input.inReplyTo}`);
  }
  lines.push('', input.body);
  return lines.join('\r\n');
}

/** Non-ASCII subjects need MIME encoded-word form (RFC 2047). */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${base64Encode(value)}?=`;
}

function base64Encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

export function base64UrlEncode(value: string): string {
  return base64Encode(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

/** Depth-first search for the first `text/plain` part. */
export function extractPlainText(message: GmailMessage): string {
  const visit = (part: GmailPart | undefined): string | null => {
    if (!part) return null;
    if (part.mimeType === 'text/plain' && part.body?.data) {
      return base64UrlDecode(part.body.data);
    }
    for (const child of part.parts ?? []) {
      const found = visit(child);
      if (found) return found;
    }
    return null;
  };

  const payload = message.payload;
  if (payload?.body?.data && payload.mimeType === 'text/plain') {
    return base64UrlDecode(payload.body.data);
  }
  return visit(payload as GmailPart | undefined) ?? message.snippet ?? '';
}
