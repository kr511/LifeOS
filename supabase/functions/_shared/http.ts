/**
 * Shared helpers for LifeOS edge functions.
 *
 * The functions exist for exactly one reason: to hold OAuth client secrets
 * that must not live in a client bundle. They are deliberately small — no
 * data of the user's ever passes through them beyond the token exchange.
 */

/**
 * CORS.
 *
 * The allow-list comes from the `ALLOWED_ORIGINS` secret. There is no `*`
 * fallback: an unknown origin gets no CORS headers and the browser blocks it.
 */
export function allowedOrigins(): string[] {
  const configured = Deno.env.get('ALLOWED_ORIGINS') ?? '';
  return configured
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const allowed = allowedOrigins();
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
    },
  });
}

export function errorResponse(request: Request, message: string, status = 400): Response {
  return jsonResponse(request, { error: message }, status);
}

export function handlePreflight(request: Request): Response | null {
  if (request.method !== 'OPTIONS') return null;
  const headers = corsHeaders(request);
  if (Object.keys(headers).length === 0) {
    return new Response('Origin nicht erlaubt', { status: 403 });
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Verify the caller's Supabase session.
 *
 * Every function requires a signed-in user. The user's own JWT is forwarded
 * to the Auth API, so a forged or expired token fails here rather than deeper
 * in the flow.
 */
export interface AuthenticatedUser {
  id: string;
  email: string | null;
  token: string;
}

export async function requireUser(request: Request): Promise<AuthenticatedUser> {
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new HttpError('Nicht angemeldet', 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) throw new HttpError('Serverkonfiguration unvollständig', 500);

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: anonKey },
  });
  if (!response.ok) throw new HttpError('Sitzung ungültig', 401);

  const user = (await response.json()) as { id: string; email?: string };
  return { id: user.id, email: user.email ?? null, token };
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/**
 * Fixed-window rate limit, per user, held in memory.
 *
 * An edge instance is short-lived, so this is a speed bump rather than a
 * guarantee — enough to stop a runaway client loop from hammering an OAuth
 * provider and getting the app's credentials throttled.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit = 20, windowMs = 60_000): void {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    throw new HttpError('Zu viele Anfragen — bitte kurz warten', 429);
  }
}
