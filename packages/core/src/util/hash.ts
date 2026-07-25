/**
 * Deterministic, dependency-free hashing.
 *
 * Used for two things that must never disagree between the desktop (Rust) and
 * the web (TypeScript) implementations:
 *  - `rawPayloadHash`, which answers "did this upstream record change?"
 *  - `dedupeKey`, which makes re-imports idempotent.
 *
 * FNV-1a/64 is not cryptographic — and it does not need to be. It is a
 * change-detector, not a security boundary. Where a real digest is required
 * (file checksums, secret derivation) we use SHA-256 via WebCrypto/Rust.
 */

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/** FNV-1a 64-bit, returned as a zero-padded 16-char hex string. */
export function fnv1a64(input: string): string {
  let hash = FNV_OFFSET_64;
  for (let i = 0; i < input.length; i += 1) {
    // Hash UTF-16 code units byte-wise so the result matches a UTF-8 byte
    // walk for the ASCII-dominant payloads we deal with.
    const code = input.charCodeAt(i);
    hash ^= BigInt(code & 0xff);
    hash = (hash * FNV_PRIME_64) & MASK_64;
    if (code > 0xff) {
      hash ^= BigInt((code >> 8) & 0xff);
      hash = (hash * FNV_PRIME_64) & MASK_64;
    }
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * JSON.stringify with sorted object keys, so `{a:1,b:2}` and `{b:2,a:1}`
 * hash identically. Without this, key order noise from an API would look
 * like a change on every poll.
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    const entry = source[key];
    if (entry === undefined) continue;
    out[key] = sortValue(entry);
  }
  return out;
}

/** Stable content hash of an arbitrary upstream payload. */
export function hashPayload(payload: unknown): string {
  return fnv1a64(stableStringify(payload));
}

/**
 * Idempotency key for an externally-sourced record.
 *
 * Two records with the same key are the same upstream object, so an import
 * updates rather than duplicates. When a source gives us no stable id we fall
 * back to hashing the payload itself — imperfect, but it keeps repeated
 * imports of the same CSV from multiplying rows.
 */
export function dedupeKey(source: string, externalId: string | null, payload?: unknown): string {
  if (externalId && externalId.length > 0) return `${source}:${externalId}`;
  return `${source}:hash:${hashPayload(payload ?? null)}`;
}

/** SHA-256 hex digest. Async because WebCrypto is. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const buffer = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
