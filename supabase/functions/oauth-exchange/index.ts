import {
  errorResponse,
  handlePreflight,
  HttpError,
  jsonResponse,
  rateLimit,
  requireUser,
} from '../_shared/http.ts';

/**
 * OAuth token exchange.
 *
 * Needed only when a provider's client type requires a client secret (for
 * example a Google "Web application" client). The secret lives in this
 * function's environment and never reaches the browser or the desktop app.
 *
 * The flow is still PKCE: the client generates the verifier, keeps it, and
 * sends it here together with the code. This function adds the secret and
 * forwards the request — it cannot start a flow on its own, and it returns
 * tokens only to the authenticated user who initiated it.
 *
 * Deploy:
 *   supabase functions deploy oauth-exchange
 *   supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... \
 *     ALLOWED_ORIGINS=https://your-app.vercel.app,http://localhost:5173
 */

interface ExchangeRequest {
  provider: 'google' | 'spotify' | 'github';
  code: string;
  codeVerifier: string;
  redirectUri: string;
  /** Present when refreshing instead of exchanging an authorization code. */
  refreshToken?: string;
}

interface ProviderConfig {
  tokenEndpoint: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  /** Some providers want the client credentials as HTTP Basic auth. */
  useBasicAuth: boolean;
}

const PROVIDERS: Record<ExchangeRequest['provider'], ProviderConfig> = {
  google: {
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    clientIdEnv: 'GOOGLE_CLIENT_ID',
    clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
    useBasicAuth: false,
  },
  spotify: {
    tokenEndpoint: 'https://accounts.spotify.com/api/token',
    clientIdEnv: 'SPOTIFY_CLIENT_ID',
    clientSecretEnv: 'SPOTIFY_CLIENT_SECRET',
    useBasicAuth: true,
  },
  github: {
    tokenEndpoint: 'https://github.com/login/oauth/access_token',
    clientIdEnv: 'GITHUB_CLIENT_ID',
    clientSecretEnv: 'GITHUB_CLIENT_SECRET',
    useBasicAuth: false,
  },
};

function allowedRedirects(): string[] {
  return (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Redirect URIs are checked against the same allow-list as CORS. Without
 * this, an attacker could ask the function to exchange a code against a
 * redirect they control.
 */
function isAllowedRedirect(redirectUri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    return false;
  }
  return allowedRedirects().some((origin) => {
    try {
      return new URL(origin).origin === parsed.origin;
    } catch {
      return false;
    }
  });
}

Deno.serve(async (request: Request): Promise<Response> => {
  const preflight = handlePreflight(request);
  if (preflight) return preflight;

  if (request.method !== 'POST') {
    return errorResponse(request, 'Nur POST wird unterstützt', 405);
  }

  try {
    const user = await requireUser(request);
    rateLimit(`oauth:${user.id}`, 20, 60_000);

    const body = (await request.json()) as ExchangeRequest;
    const config = PROVIDERS[body.provider];
    if (!config) return errorResponse(request, 'Unbekannter Anbieter', 400);

    if (!isAllowedRedirect(body.redirectUri)) {
      return errorResponse(request, 'Redirect-URI ist nicht freigegeben', 400);
    }

    const clientId = Deno.env.get(config.clientIdEnv);
    const clientSecret = Deno.env.get(config.clientSecretEnv);
    if (!clientId || !clientSecret) {
      return errorResponse(
        request,
        `Für "${body.provider}" sind auf dem Server keine Zugangsdaten hinterlegt`,
        501,
      );
    }

    const params = new URLSearchParams();
    if (body.refreshToken) {
      params.set('grant_type', 'refresh_token');
      params.set('refresh_token', body.refreshToken);
    } else {
      if (!body.code || !body.codeVerifier) {
        return errorResponse(request, 'code und codeVerifier sind erforderlich', 400);
      }
      params.set('grant_type', 'authorization_code');
      params.set('code', body.code);
      params.set('code_verifier', body.codeVerifier);
      params.set('redirect_uri', body.redirectUri);
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };
    if (config.useBasicAuth) {
      headers.Authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
    } else {
      params.set('client_id', clientId);
      params.set('client_secret', clientSecret);
    }

    const response = await fetch(config.tokenEndpoint, {
      method: 'POST',
      headers,
      body: params.toString(),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) {
      // Never echo the provider's raw body: it can contain the client secret
      // reflected back in an error message.
      return errorResponse(request, `Token-Austausch fehlgeschlagen (${response.status})`, 502);
    }

    return jsonResponse(request, {
      access_token: payload.access_token,
      refresh_token: payload.refresh_token ?? null,
      expires_in: payload.expires_in ?? 3600,
      scope: payload.scope ?? '',
      token_type: payload.token_type ?? 'Bearer',
    });
  } catch (error) {
    if (error instanceof HttpError) return errorResponse(request, error.message, error.status);
    return errorResponse(request, 'Unerwarteter Fehler', 500);
  }
});
