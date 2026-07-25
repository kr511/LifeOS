import { describe, expect, it, vi } from 'vitest';
import { MemoryStore, Repository, WebPlatformBridge } from '@lifeos/core';
import { MemorySecretStore } from '@lifeos/security';
import { RateLimiter, requestJson, withRetry } from './http.js';
import { ConnectorError, type ConnectorContext } from './types.js';
import { createConnectorRegistry } from '../index.js';
import { GitHubConnector } from '../connectors/github.js';
import { ObsidianConnector } from '../connectors/obsidian/index.js';

async function context(overrides: Partial<ConnectorContext> = {}): Promise<ConnectorContext> {
  const store = new MemoryStore();
  await store.init();
  const secrets = new MemorySecretStore();
  return {
    repository: new Repository(store),
    store,
    secrets,
    platform: new WebPlatformBridge(secrets),
    account: null,
    fetch: globalThis.fetch,
    now: () => new Date('2026-03-10T12:00:00Z'),
    settings: {},
    audit: async () => {},
    confirm: async () => true,
    ...overrides,
  };
}

describe('RateLimiter', () => {
  it('allows up to the capacity then refuses', () => {
    const limiter = new RateLimiter(3, 1000, 0);
    expect(limiter.tryTake(0)).toBe(true);
    expect(limiter.tryTake(0)).toBe(true);
    expect(limiter.tryTake(0)).toBe(true);
    expect(limiter.tryTake(0)).toBe(false);
  });

  it('refills over time', () => {
    const limiter = new RateLimiter(2, 1000, 0);
    limiter.tryTake(0);
    limiter.tryTake(0);
    expect(limiter.tryTake(0)).toBe(false);
    expect(limiter.tryTake(1500)).toBe(true);
  });
});

describe('withRetry', () => {
  it('retries a retryable failure and eventually succeeds', async () => {
    let attempts = 0;
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) throw new Error('flaky');
        return 'ok';
      },
      { attempts: 5, baseDelayMs: 1 },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(3);
  });

  it('does not retry an auth error — a wrong token stays wrong', async () => {
    let attempts = 0;
    await expect(
      withRetry(
        async () => {
          attempts += 1;
          throw new ConnectorError('nope', {
            connectorId: 'github',
            kind: 'auth',
            retryable: false,
          });
        },
        { attempts: 4, baseDelayMs: 1 },
      ),
    ).rejects.toThrow('nope');
    expect(attempts).toBe(1);
  });

  it('gives up after the configured number of attempts', async () => {
    let attempts = 0;
    await expect(
      withRetry(
        async () => {
          attempts += 1;
          throw new Error('immer kaputt');
        },
        { attempts: 3, baseDelayMs: 1 },
      ),
    ).rejects.toThrow();
    expect(attempts).toBe(3);
  });
});

describe('requestJson error mapping', () => {
  const respond = (status: number, body = '', headers: Record<string, string> = {}) =>
    vi.fn(async () => new Response(body, { status, headers }));

  it('maps 401 to an auth error so the UI can offer a reconnect', async () => {
    await expect(
      requestJson('https://api.example/x', { connectorId: 'github', fetchImpl: respond(401) }),
    ).rejects.toMatchObject({ options: { kind: 'auth', retryable: false } });
  });

  it('maps 429 to a rate limit error carrying Retry-After', async () => {
    await expect(
      requestJson('https://api.example/x', {
        connectorId: 'github',
        fetchImpl: respond(429, '', { 'retry-after': '17' }),
      }),
    ).rejects.toMatchObject({
      options: { kind: 'rate-limit', retryable: true, retryAfterSeconds: 17 },
    });
  });

  it('recognises GitHub secondary rate limits sent as 403', async () => {
    await expect(
      requestJson('https://api.example/x', {
        connectorId: 'github',
        fetchImpl: respond(403, 'You have exceeded a secondary rate limit'),
      }),
    ).rejects.toMatchObject({ options: { kind: 'rate-limit', retryable: true } });
  });

  it('treats 5xx as retryable and 4xx as not', async () => {
    await expect(
      requestJson('https://api.example/x', { connectorId: 'x', fetchImpl: respond(503) }),
    ).rejects.toMatchObject({ options: { retryable: true } });
    await expect(
      requestJson('https://api.example/x', { connectorId: 'x', fetchImpl: respond(422) }),
    ).rejects.toMatchObject({ options: { retryable: false } });
  });

  it('parses a successful body and surfaces rate limit headers', async () => {
    const response = await requestJson<{ login: string }>('https://api.example/user', {
      connectorId: 'github',
      fetchImpl: vi.fn(
        async () =>
          new Response(JSON.stringify({ login: 'octocat' }), {
            status: 200,
            headers: { 'x-ratelimit-remaining': '4999' },
          }),
      ),
    });
    expect(response.data.login).toBe('octocat');
    expect(response.rateLimitRemaining).toBe(4999);
  });
});

describe('connector registry', () => {
  const registry = createConnectorRegistry();

  it('registers every planned and implemented connector', () => {
    const ids = registry.list({ includeHidden: true }).map((connector) => connector.id);
    for (const expected of [
      'obsidian',
      'local-files',
      'github',
      'google-calendar',
      'gmail',
      'vercel',
      'supabase',
      'yazio',
      'paypal',
      'youtube',
      'netflix',
      'spotify',
      'steam',
      'discord',
      'telegram',
      'browser-extension',
      'openai',
    ]) {
      expect(ids).toContain(expected);
    }
  });

  it('hides feature-flagged connectors until the flag is set', () => {
    const withoutFlag = registry.list().map((connector) => connector.id);
    expect(withoutFlag).not.toContain('openai');

    const withFlag = registry.list({ featureFlags: ['ai-api-mode'] }).map((c) => c.id);
    expect(withFlag).toContain('openai');
  });

  it('refuses to register the same id twice', () => {
    expect(() => registry.register(new GitHubConnector())).toThrow(/bereits registriert/);
  });

  it('every manifest declares its reads, storage location and phase', () => {
    for (const connector of registry.list({ includeHidden: true })) {
      const manifest = connector.manifest;
      expect(manifest.description.length).toBeGreaterThan(20);
      expect(manifest.phase).toBeGreaterThanOrEqual(1);
      for (const flow of [...manifest.reads, ...manifest.writes]) {
        expect(flow.privacyScope).toBeTruthy();
        expect(flow.storage).toBeTruthy();
      }
      // Anything that writes to a third party must require confirmation.
      for (const flow of manifest.writes) {
        if (flow.writesToSource && flow.storage === 'remote-only') {
          expect(flow.requiresConfirmation).toBe(true);
        }
      }
    }
  });

  it('read-only connectors declare no writes', () => {
    for (const id of ['github', 'paypal', 'netflix', 'steam', 'spotify', 'youtube']) {
      expect(registry.require(id).manifest.writes).toHaveLength(0);
    }
  });
});

describe('connector behaviour without a connection', () => {
  it('an unconfigured OAuth connector refuses to start and says what is missing', async () => {
    // The registry is built without a Google client id here, which is exactly
    // the state of a fresh checkout with an empty .env.
    const registry = createConnectorRegistry();
    const gmail = registry.require('gmail');
    const result = await gmail.connect(await context(), { kind: 'manual', values: {} });

    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') {
      expect(result.message).toMatch(/client-id|konfigur/i);
    }
  });

  it('an unconnected connector reports zero items with a reason, never invented data', async () => {
    const registry = createConnectorRegistry();
    const results = await registry.require('spotify').pull(await context());

    expect(results.every((entry) => entry.itemsRead === 0)).toBe(true);
    expect(results.every((entry) => entry.created === 0 && entry.updated === 0)).toBe(true);
    // The emptiness must be explained rather than left ambiguous.
    expect(results.flatMap((entry) => entry.warnings).join(' ')).toMatch(/angemeldet/i);
  });

  it('the only remaining contract-without-implementation is the Phase 4 AI connector', async () => {
    const registry = createConnectorRegistry();
    await expect(
      registry.require('openai').pull(await context()),
    ).rejects.toThrow(/Phase 4/);
  });

  it('Obsidian refuses to run in the browser instead of failing obscurely', async () => {
    const connector = new ObsidianConnector();
    await expect(connector.pull(await context())).rejects.toThrow(/Desktop-App/);
  });

  it('GitHub reports a missing token rather than throwing', async () => {
    const connector = new GitHubConnector();
    const results = await connector.pull(await context());
    expect(results[0]!.itemsRead).toBe(0);
    expect(results[0]!.warnings[0]).toContain('Kein GitHub-Token');
  });

  it('disconnect clears secrets even when nothing is connected', async () => {
    const connector = new GitHubConnector();
    const ctx = await context();
    await ctx.secrets.set('lifeos:github:me:token', 'ghp_secret', { connectorId: 'github' });

    await connector.disconnect(ctx, { deleteData: true });
    expect(await ctx.secrets.list()).toHaveLength(0);
  });
});
