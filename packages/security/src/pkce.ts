import { randomUrlSafeString, toBase64 } from './crypto.js';

/**
 * OAuth 2.0 Authorization Code flow with PKCE (RFC 7636).
 *
 * PKCE is what lets LifeOS run an OAuth flow from a desktop app and a PWA
 * without embedding a client secret anywhere. `state` is generated and
 * verified on return to block CSRF, and redirect targets are checked against
 * an allow-list so a crafted callback cannot bounce a code somewhere else.
 */

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export async function createPkcePair(): Promise<PkcePair> {
  const verifier = randomUrlSafeString(48);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier) as unknown as BufferSource,
  );
  const challenge = toBase64(new Uint8Array(digest))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { verifier, challenge, method: 'S256' };
}

export interface AuthorizationRequest {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  extraParams?: Record<string, string>;
}

export interface PreparedAuthorization {
  url: string;
  state: string;
  verifier: string;
}

export async function prepareAuthorization(
  request: AuthorizationRequest,
): Promise<PreparedAuthorization> {
  const pkce = await createPkcePair();
  const state = randomUrlSafeString(16);
  const url = new URL(request.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', request.clientId);
  url.searchParams.set('redirect_uri', request.redirectUri);
  url.searchParams.set('scope', request.scopes.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', pkce.challenge);
  url.searchParams.set('code_challenge_method', pkce.method);
  for (const [key, value] of Object.entries(request.extraParams ?? {})) {
    url.searchParams.set(key, value);
  }
  return { url: url.toString(), state, verifier: pkce.verifier };
}

export class OAuthStateMismatchError extends Error {
  constructor() {
    super('OAuth-State stimmt nicht überein — Anfrage abgebrochen');
    this.name = 'OAuthStateMismatchError';
  }
}

/** Constant-time-ish comparison; lengths differ rarely enough to leak little. */
export function verifyState(expected: string, received: string | null): void {
  if (!received || expected.length !== received.length) throw new OAuthStateMismatchError();
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) {
    mismatch |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  if (mismatch !== 0) throw new OAuthStateMismatchError();
}

/**
 * Reject open redirects. Only exact origins we control are acceptable
 * targets for an authorization response.
 */
export function isAllowedRedirect(redirectUri: string, allowedOrigins: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== 'https:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    // Desktop deep links are the one non-https exception we allow.
    if (parsed.protocol !== 'lifeos:') return false;
  }
  return allowedOrigins.some((origin) => {
    if (origin.endsWith(':') || origin.startsWith('lifeos:')) return redirectUri.startsWith(origin);
    try {
      return new URL(origin).origin === parsed.origin;
    } catch {
      return false;
    }
  });
}
