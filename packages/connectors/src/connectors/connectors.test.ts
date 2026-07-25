import { describe, expect, it, vi } from 'vitest';
import { MemoryStore, Repository, WebPlatformBridge, DESKTOP_CAPABILITIES } from '@lifeos/core';
import { MemorySecretStore } from '@lifeos/security';
import type { ConnectorContext } from '../sdk/types.js';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildRfc822,
  extractPlainText,
  parseAddress,
  splitAddresses,
} from './gmail.js';
import { normalizeVercelState } from './infrastructure.js';
import { TelegramConnector, DiscordConnector } from './messaging.js';
import { parseIsoDuration } from './media.js';
import { SteamConnector } from './steam.js';
import { BrowserExtensionConnector } from './browser.js';
import { OAuthManager, OAUTH_ENDPOINTS } from '../sdk/oauth.js';

/** A context whose platform reports desktop capabilities (native HTTP available). */
async function context(overrides: Partial<ConnectorContext> = {}): Promise<ConnectorContext> {
  const store = new MemoryStore();
  await store.init();
  const secrets = new MemorySecretStore();
  const platform = new WebPlatformBridge(secrets);
  return {
    repository: new Repository(store),
    store,
    secrets,
    platform,
    account: null,
    fetch: globalThis.fetch,
    now: () => new Date('2026-03-10T12:00:00Z'),
    settings: {},
    audit: async () => {},
    confirm: async () => true,
    ...overrides,
  };
}

async function desktopContext(
  overrides: Partial<ConnectorContext> = {},
): Promise<ConnectorContext> {
  const base = await context(overrides);
  return {
    ...base,
    platform: { ...base.platform, capabilities: DESKTOP_CAPABILITIES } as ConnectorContext['platform'],
  };
}

/* -------------------------------------------------------------------------- */
/* Gmail                                                                       */
/* -------------------------------------------------------------------------- */

describe('Gmail helpers', () => {
  it('splits a display name from an address', () => {
    expect(parseAddress('Elias Kummel <elias@example.org>')).toEqual({
      name: 'Elias Kummel',
      address: 'elias@example.org',
    });
    expect(parseAddress('plain@example.org')).toEqual({
      name: null,
      address: 'plain@example.org',
    });
  });

  it('splits a recipient list without breaking on commas inside quotes', () => {
    expect(splitAddresses('"Nachname, Vorname" <a@x.de>, b@y.de')).toEqual([
      'a@x.de',
      'b@y.de',
    ]);
  });

  it('returns an empty list for an empty header', () => {
    expect(splitAddresses('')).toEqual([]);
  });

  it('round-trips base64url without padding characters', () => {
    const encoded = base64UrlEncode('Grüße aus München ?+/');
    expect(encoded).not.toMatch(/[+/=]/);
    expect(base64UrlDecode(encoded)).toBe('Grüße aus München ?+/');
  });

  it('builds an RFC822 message with the headers Gmail needs', () => {
    const raw = buildRfc822({
      to: 'a@example.org',
      subject: 'Betreff',
      body: 'Hallo',
    });
    expect(raw).toContain('To: a@example.org');
    expect(raw).toContain('Subject: ');
    expect(raw).toContain('Hallo');
  });

  it('prefers the plain-text part of a multipart body', () => {
    const message = {
      id: '1',
      payload: {
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/plain', body: { data: base64UrlEncode('Nur Text') } },
          { mimeType: 'text/html', body: { data: base64UrlEncode('<b>HTML</b>') } },
        ],
      },
    };
    expect(extractPlainText(message as never)).toContain('Nur Text');
  });

  it('falls back to the snippet when there is no text part', () => {
    expect(extractPlainText({ id: '1', snippet: 'Vorschau' } as never)).toBe('Vorschau');
  });
});

/* -------------------------------------------------------------------------- */
/* Vercel                                                                      */
/* -------------------------------------------------------------------------- */

describe('Vercel', () => {
  it('maps deployment states onto the shared conclusion vocabulary', () => {
    expect(normalizeVercelState('READY')).toBe('success');
    expect(normalizeVercelState('ERROR')).toBe('failure');
    expect(normalizeVercelState('BUILDING')).toBe('pending');
    expect(normalizeVercelState('CANCELED')).toBe('cancelled');
    // A state Vercel adds later must not silently become "success".
    expect(normalizeVercelState('SOMETHING_NEW' as never)).toBe('unknown');
  });
});

/* -------------------------------------------------------------------------- */
/* Messaging                                                                   */
/* -------------------------------------------------------------------------- */

describe('Telegram', () => {
  it('rejects something that is not a bot token', async () => {
    const connector = new TelegramConnector();
    const result = await connector.connect(await context(), {
      kind: 'token',
      token: 'nicht-echt',
    });
    expect(result.kind).toBe('failed');
  });

  it('reads nothing before it is connected', async () => {
    const connector = new TelegramConnector();
    const results = await connector.pull(await context());
    expect(results.every((entry) => entry.itemsRead === 0)).toBe(true);
  });
});

describe('Discord', () => {
  it('refuses a user token and says why', async () => {
    const connector = new DiscordConnector();
    // Discord only reveals whether a token belongs to a bot on /users/@me,
    // so the check is against that response rather than the token's shape.
    const ctx = await desktopContext({
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ id: '1', username: 'mensch', bot: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ) as unknown as typeof globalThis.fetch,
    });

    const result = await connector.connect(ctx, { kind: 'token', token: 'mfa.usertoken' });
    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.message.toLowerCase()).toMatch(/bot|nutzungsbedingungen/);
    }
    // Nothing is persisted for a rejected token.
    expect(await ctx.store.count('connectorAccounts')).toBe(0);
  });

  it('is desktop-only because Discord sends no CORS headers', () => {
    expect(new DiscordConnector().manifest.desktopOnly).toBe(true);
  });

  it('watches no channel until one is named', async () => {
    const connector = new DiscordConnector();
    const results = await connector.pull(await desktopContext());
    expect(results.every((entry) => entry.itemsRead === 0)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Media                                                                       */
/* -------------------------------------------------------------------------- */

describe('YouTube duration parsing', () => {
  it('parses hours, minutes and seconds', () => {
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('PT10M')).toBe(600);
  });

  it('returns null for something it cannot parse rather than 0', () => {
    expect(parseIsoDuration('kaputt')).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Steam                                                                       */
/* -------------------------------------------------------------------------- */

describe('Steam', () => {
  it('requires the native HTTP path', async () => {
    const connector = new SteamConnector();
    const result = await connector.connect(await context(), {
      kind: 'token',
      token: 'KEY:76561198000000000',
    });
    expect(result.kind).toBe('failed');
  });

  it('rejects a token that is not key:steamid', async () => {
    const connector = new SteamConnector();
    const result = await connector.connect(await desktopContext(), {
      kind: 'token',
      token: 'nur-ein-key',
    });
    expect(result.kind).toBe('failed');
  });
});

/* -------------------------------------------------------------------------- */
/* Browser extension                                                           */
/* -------------------------------------------------------------------------- */

describe('Browser extension connector', () => {
  it('cannot connect without the loopback receiver', async () => {
    const connector = new BrowserExtensionConnector();
    const result = await connector.connect(await context(), { kind: 'manual', values: {} });
    expect(result.kind).toBe('failed');
  });

  it('stores captures as local-only records and deduplicates repeats', async () => {
    const connector = new BrowserExtensionConnector();
    const ctx = await desktopContext();
    await connector.connect(ctx, { kind: 'manual', values: {} });

    const capture = {
      kind: 'saved-to-brain' as const,
      url: 'https://example.org/artikel',
      title: 'Artikel',
      visitedAt: '2026-03-10T11:00:00.000Z',
    };

    await connector.push(ctx, { type: 'ingest', payload: { captures: [capture] } });
    await connector.push(ctx, { type: 'ingest', payload: { captures: [capture] } });

    const rows = await ctx.store.list('browser', { limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.privacyScope).toBe('local-only');
    expect(rows[0]?.domain).toBe('example.org');
  });

  it('skips a capture with an unusable URL instead of storing junk', async () => {
    const connector = new BrowserExtensionConnector();
    const ctx = await desktopContext();
    await connector.connect(ctx, { kind: 'manual', values: {} });

    await connector.push(ctx, {
      type: 'ingest',
      payload: {
        captures: [{ kind: 'visit', url: 'nicht-mal-eine-url', visitedAt: '2026-03-10T11:00:00Z' }],
      },
    });
    expect(await ctx.store.count('browser')).toBe(0);
  });

  it('rejects an unknown action', async () => {
    const connector = new BrowserExtensionConnector();
    const result = await connector.push(await desktopContext(), {
      type: 'irgendwas',
      payload: {},
    });
    expect(result.ok).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* OAuth manager                                                               */
/* -------------------------------------------------------------------------- */

describe('OAuthManager', () => {
  const config = {
    clientId: 'client-123',
    redirectUri: 'http://localhost:5173/oauth/callback/spotify',
    scopes: ['user-read-recently-played'],
    tokenExchangeUrl: null,
  };

  it('reports itself unconfigured without a client id', () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, {
      ...config,
      clientId: '',
    });
    expect(manager.configured).toBe(false);
  });

  it('builds an authorisation URL with PKCE S256', async () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    const { url, state, verifier } = await manager.startAuthorization();

    const parsed = new URL(url);
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('client_id')).toBe('client-123');
    expect(parsed.searchParams.get('state')).toBe(state);
    // The verifier itself must never appear in the redirect.
    expect(url).not.toContain(verifier);
  });

  it('rejects a callback whose state does not match', () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    expect(() => manager.verifyCallbackState('erwartet', 'gefälscht')).toThrow();
  });

  it('rejects a callback for a flow it never started', () => {
    // Without a stored expectation there is nothing to compare against, and
    // accepting the received value as its own expectation would make the
    // CSRF check a no-op exactly when it matters.
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    expect(() => manager.verifyCallbackState(undefined, 'irgendwas')).toThrow();
    expect(() => manager.verifyCallbackState('', 'irgendwas')).toThrow();
  });

  it('accepts a matching state', () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    expect(() => manager.verifyCallbackState('gleich', 'gleich')).not.toThrow();
  });

  it('refreshes an access token that is about to expire', async () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    const ref = manager.secretRef();
    const ctx = await context({
      account: { secretRef: ref } as never,
      fetch: vi.fn(async () =>
        new Response(
          JSON.stringify({ access_token: 'neu', expires_in: 3600, token_type: 'Bearer' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ) as unknown as typeof globalThis.fetch,
    });

    await ctx.secrets.set(
      ref,
      JSON.stringify({
        accessToken: 'alt',
        refreshToken: 'refresh-token',
        // Already expired, so `accessToken` must go and fetch a new one.
        expiresAt: new Date(Date.now() - 1000).toISOString(),
        scopes: config.scopes,
      }),
    );

    const token = await manager.accessToken(ctx);
    expect(token).toBe('neu');
    expect(ctx.fetch).toHaveBeenCalledTimes(1);
  });

  it('uses a still-valid token without hitting the network', async () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    const ref = manager.secretRef();
    const fetchImpl = vi.fn();
    const ctx = await context({
      account: { secretRef: ref } as never,
      fetch: fetchImpl as unknown as typeof globalThis.fetch,
    });

    await ctx.secrets.set(
      ref,
      JSON.stringify({
        accessToken: 'noch-gültig',
        refreshToken: 'refresh-token',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        scopes: config.scopes,
      }),
    );

    expect(await manager.accessToken(ctx)).toBe('noch-gültig');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns null when nothing is stored', async () => {
    const manager = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, config);
    expect(await manager.accessToken(await context())).toBeNull();
  });
});
