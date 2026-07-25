import { ConnectorError } from './types.js';

/**
 * HTTP helpers shared by every network connector.
 *
 * Three behaviours are enforced centrally rather than per connector, because
 * getting any of them wrong quietly is how you get rate-limited or banned:
 * a client-side token bucket, retry with exponential backoff + jitter that
 * honours `Retry-After`, and a hard request timeout.
 */

export class RateLimiter {
  private tokens: number;
  private lastRefill: number;

  /**
   * `startedAt` exists so the clock can be injected. Reading `Date.now()` in
   * the constructor while accepting a `now` argument on every method would
   * mix two clocks, which is both untestable and wrong for any caller using a
   * monotonic time source.
   */
  constructor(
    private readonly capacity: number,
    private readonly windowMs: number,
    startedAt: number = Date.now(),
  ) {
    this.tokens = capacity;
    this.lastRefill = startedAt;
  }

  /** Milliseconds the caller must wait before the next request is allowed. */
  delayForNext(now = Date.now()): number {
    this.refill(now);
    if (this.tokens >= 1) return 0;
    const perToken = this.windowMs / this.capacity;
    return Math.ceil(perToken - (now - this.lastRefill));
  }

  tryTake(now = Date.now()): boolean {
    this.refill(now);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  async take(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (this.tryTake()) return;
      await sleep(Math.max(10, this.delayForNext()));
    }
    throw new Error('Rate limiter konnte kein Token vergeben');
  }

  private refill(now: number): void {
    const elapsed = now - this.lastRefill;
    if (elapsed <= 0) return;
    const refilled = (elapsed / this.windowMs) * this.capacity;
    if (refilled >= 1) {
      this.tokens = Math.min(this.capacity, this.tokens + refilled);
      this.lastRefill = now;
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 30_000;

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const retryable = error instanceof ConnectorError ? error.options.retryable !== false : true;
      const isLast = attempt === attempts;
      if (!retryable || isLast) throw error;

      const explicit =
        error instanceof ConnectorError && error.options.retryAfterSeconds
          ? error.options.retryAfterSeconds * 1000
          : null;
      const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delay = explicit ?? Math.round(exponential / 2 + Math.random() * (exponential / 2));
      options.onRetry?.(attempt, error, delay);
      await sleep(delay);
    }
  }
  throw lastError;
}

export interface HttpRequestOptions extends RequestInit {
  timeoutMs?: number;
  connectorId: string;
  fetchImpl?: typeof globalThis.fetch;
  rateLimiter?: RateLimiter;
}

export interface HttpResponse<T> {
  data: T;
  status: number;
  headers: Headers;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
}

/**
 * JSON request with connector-aware error mapping.
 *
 * The mapping matters: `401` must surface as an auth error so the UI offers a
 * reconnect, `429` as a rate-limit error carrying `Retry-After` so the retry
 * loop waits the requested time instead of hammering.
 */
export async function requestJson<T>(
  url: string,
  options: HttpRequestOptions,
): Promise<HttpResponse<T>> {
  const {
    timeoutMs = 20_000,
    connectorId,
    fetchImpl = globalThis.fetch,
    rateLimiter,
    ...init
  } = options;

  if (rateLimiter) await rateLimiter.take();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    clearTimeout(timer);
    const aborted = error instanceof Error && error.name === 'AbortError';
    throw new ConnectorError(
      aborted ? `Zeitüberschreitung nach ${timeoutMs} ms` : 'Netzwerkfehler',
      { connectorId, kind: 'network', retryable: true },
    );
  } finally {
    clearTimeout(timer);
  }

  const rateLimitRemaining = readInt(
    response.headers.get('x-ratelimit-remaining') ?? response.headers.get('x-rate-limit-remaining'),
  );
  const resetHeader = response.headers.get('x-ratelimit-reset');
  const rateLimitResetAt = resetHeader ? new Date(Number(resetHeader) * 1000).toISOString() : null;

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const detail = body.slice(0, 400);

    if (response.status === 401 || response.status === 403) {
      const isRateLimit = response.status === 403 && /rate limit/i.test(body);
      throw new ConnectorError(
        isRateLimit ? 'API-Limit erreicht' : `Nicht autorisiert (${response.status}): ${detail}`,
        {
          connectorId,
          kind: isRateLimit ? 'rate-limit' : 'auth',
          retryable: isRateLimit,
          retryAfterSeconds: isRateLimit
            ? (readInt(response.headers.get('retry-after')) ?? 60)
            : null,
        },
      );
    }
    if (response.status === 429) {
      throw new ConnectorError('Zu viele Anfragen', {
        connectorId,
        kind: 'rate-limit',
        retryable: true,
        retryAfterSeconds: readInt(response.headers.get('retry-after')) ?? 30,
      });
    }
    throw new ConnectorError(`HTTP ${response.status}: ${detail}`, {
      connectorId,
      kind: 'upstream',
      retryable: response.status >= 500,
    });
  }

  const text = await response.text();
  const data = (text ? JSON.parse(text) : null) as T;
  return {
    data,
    status: response.status,
    headers: response.headers,
    rateLimitRemaining,
    rateLimitResetAt,
  };
}

function readInt(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}
