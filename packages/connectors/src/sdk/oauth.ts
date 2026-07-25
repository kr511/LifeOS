import { prepareAuthorization, secretRef, verifyState } from '@lifeos/security';
import { requestJson } from './http.js';
import { ConnectorError, type ConnectorContext } from './types.js';

/**
 * Reusable OAuth 2.0 / PKCE token management.
 *
 * Google Calendar, Gmail, YouTube and Spotify all need the same three things:
 * build an authorization URL, exchange a code, and hand out a live access
 * token while transparently refreshing it. Duplicating that four times is how
 * one of the four ends up with a subtly different refresh path that only
 * fails after an hour.
 *
 * Tokens live in the secret store. Only a `secretRef` ever reaches a record.
 */

export interface OAuthEndpoints {
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

export interface OAuthClientConfig {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  /** Provider-specific authorization parameters (`access_type`, `prompt`, …). */
  extraAuthParams?: Record<string, string>;
  /**
   * Server-side exchange endpoint. Set when the provider's client type
   * requires a client secret; the secret then lives in the edge function and
   * never in the bundle.
   */
  tokenExchangeUrl?: string | null;
  /** Sent to the exchange endpoint so it knows which credentials to use. */
  providerKey?: string;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
  scope: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

export class OAuthManager {
  constructor(
    private readonly connectorId: string,
    private readonly endpoints: OAuthEndpoints,
    private readonly config: OAuthClientConfig,
  ) {}

  get configured(): boolean {
    return Boolean(this.config.clientId && this.config.redirectUri);
  }

  get scopes(): string[] {
    return this.config.scopes;
  }

  /** Reference under which this connector's tokens are stored. */
  secretRef(accountKey = 'primary'): string {
    return secretRef(this.connectorId, accountKey, 'oauth');
  }

  async startAuthorization(): Promise<{ url: string; state: string; verifier: string }> {
    if (!this.configured) {
      throw new ConnectorError(
        `Keine Client-ID für "${this.connectorId}" konfiguriert.`,
        { connectorId: this.connectorId, kind: 'config', retryable: false },
      );
    }
    return prepareAuthorization({
      authorizationEndpoint: this.endpoints.authorizationEndpoint,
      clientId: this.config.clientId,
      redirectUri: this.config.redirectUri,
      scopes: this.config.scopes,
      ...(this.config.extraAuthParams ? { extraParams: this.config.extraAuthParams } : {}),
    });
  }

  /**
   * Verify the returned `state` before anything else happens. A mismatch
   * means the callback did not originate from the flow we started.
   *
   * A *missing* expectation is a failure too, not a free pass: if we have no
   * record of having started this flow, an attacker-supplied callback would
   * otherwise sail through whenever the handshake state had been cleared.
   */
  verifyCallbackState(expected: string | undefined, received: string): void {
    if (!expected) {
      throw new ConnectorError(
        'Zu diesem Rücksprung gibt es keinen gespeicherten Anmeldevorgang. Bitte die Verbindung erneut in LifeOS starten.',
        { connectorId: this.connectorId, kind: 'auth' },
      );
    }
    verifyState(expected, received);
  }

  async exchangeCode(
    context: ConnectorContext,
    code: string,
    verifier: string,
  ): Promise<StoredTokens> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
    });
    return this.postToken(context, body);
  }

  async persist(
    context: ConnectorContext,
    tokens: StoredTokens,
    label: string,
    accountKey = 'primary',
  ): Promise<string> {
    const ref = this.secretRef(accountKey);
    await context.secrets.set(ref, JSON.stringify(tokens), {
      label,
      connectorId: this.connectorId,
      expiresAt: tokens.expiresAt,
      hint: null,
    });
    return ref;
  }

  async read(context: ConnectorContext): Promise<StoredTokens | null> {
    const ref = context.account?.secretRef;
    if (!ref) return null;
    const stored = await context.secrets.get(ref);
    if (!stored) return null;
    try {
      return JSON.parse(stored) as StoredTokens;
    } catch {
      return null;
    }
  }

  /**
   * A usable access token, refreshed when it is about to expire.
   *
   * Returns null rather than throwing when there is nothing to refresh with —
   * the caller then reports "not connected", which is more useful than an
   * exception the user cannot act on.
   */
  async accessToken(context: ConnectorContext): Promise<string | null> {
    const tokens = await this.read(context);
    if (!tokens) return null;

    const expiresSoon = Date.parse(tokens.expiresAt) - Date.now() < 60_000;
    if (!expiresSoon) return tokens.accessToken;

    const refreshed = await this.refresh(context);
    return refreshed?.accessToken ?? null;
  }

  async refresh(context: ConnectorContext): Promise<StoredTokens | null> {
    const ref = context.account?.secretRef;
    const tokens = await this.read(context);
    if (!ref || !tokens?.refreshToken) return null;

    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
        client_id: this.config.clientId,
      });
      const next = await this.postToken(context, body);
      // Providers often omit the refresh token on renewal; keep the old one.
      const merged: StoredTokens = {
        ...next,
        refreshToken: next.refreshToken ?? tokens.refreshToken,
      };
      await context.secrets.set(ref, JSON.stringify(merged), {
        connectorId: this.connectorId,
        expiresAt: merged.expiresAt,
      });
      return merged;
    } catch {
      return null;
    }
  }

  private async postToken(
    context: ConnectorContext,
    body: URLSearchParams,
  ): Promise<StoredTokens> {
    const useProxy = Boolean(this.config.tokenExchangeUrl);
    const endpoint = this.config.tokenExchangeUrl ?? this.endpoints.tokenEndpoint;

    const init: RequestInit = useProxy
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: this.config.providerKey ?? this.connectorId,
            code: body.get('code'),
            codeVerifier: body.get('code_verifier'),
            refreshToken: body.get('refresh_token'),
            redirectUri: this.config.redirectUri,
          }),
        }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        };

    const response = await requestJson<TokenResponse>(endpoint, {
      ...init,
      connectorId: this.connectorId,
      fetchImpl: context.fetch,
    });

    if (!response.data?.access_token) {
      throw new ConnectorError('Token-Antwort ohne access_token', {
        connectorId: this.connectorId,
        kind: 'auth',
        retryable: false,
      });
    }

    return {
      accessToken: response.data.access_token,
      refreshToken: response.data.refresh_token ?? null,
      expiresAt: new Date(Date.now() + (response.data.expires_in ?? 3600) * 1000).toISOString(),
      scope: response.data.scope ?? this.config.scopes.join(' '),
    };
  }
}

/** Provider endpoint constants, kept together so they are easy to audit. */
export const OAUTH_ENDPOINTS = {
  google: {
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
  },
  spotify: {
    authorizationEndpoint: 'https://accounts.spotify.com/authorize',
    tokenEndpoint: 'https://accounts.spotify.com/api/token',
  },
} as const satisfies Record<string, OAuthEndpoints>;

/**
 * Google asks for offline access and a forced consent screen, otherwise a
 * second authorization returns no refresh token and the connection silently
 * dies an hour later.
 */
export const GOOGLE_AUTH_PARAMS = {
  access_type: 'offline',
  prompt: 'consent',
  include_granted_scopes: 'true',
} as const;
