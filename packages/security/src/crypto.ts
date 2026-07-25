/**
 * Field-level encryption for sensitive local data.
 *
 * AES-256-GCM with a PBKDF2-derived key. The key never leaves memory; only
 * the ciphertext envelope is persisted. This protects data at rest on a
 * shared or backed-up machine — it is not a substitute for the OS keychain,
 * which is where actual credentials belong.
 */

const PBKDF2_ITERATIONS = 310_000; // OWASP 2023 guidance for PBKDF2-HMAC-SHA256
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_LENGTH_BITS = 256;

export interface EncryptedEnvelope {
  /** Versioned so the format can change without breaking old records. */
  v: 1;
  alg: 'AES-GCM';
  salt: string;
  iv: string;
  ciphertext: string;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as EncryptedEnvelope).v === 1 &&
    (value as EncryptedEnvelope).alg === 'AES-GCM' &&
    typeof (value as EncryptedEnvelope).ciphertext === 'string'
  );
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) {
    throw new Error('WebCrypto ist in dieser Umgebung nicht verfügbar');
  }
  return c.subtle;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  if (typeof btoa === 'function') return btoa(binary);
  return Buffer.from(bytes).toString('base64');
}

export function fromBase64(value: string): Uint8Array {
  if (typeof atob === 'function') {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(value, 'base64'));
}

export async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await subtle().importKey(
    'raw',
    new TextEncoder().encode(passphrase) as unknown as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return subtle().deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptString(
  plaintext: string,
  passphrase: string,
): Promise<EncryptedEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt);
  const ciphertext = await subtle().encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    new TextEncoder().encode(plaintext) as unknown as BufferSource,
  );
  return {
    v: 1,
    alg: 'AES-GCM',
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptString(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  const key = await deriveKey(passphrase, fromBase64(envelope.salt));
  const plaintext = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.iv) as unknown as BufferSource },
    key,
    fromBase64(envelope.ciphertext) as unknown as BufferSource,
  );
  return new TextDecoder().decode(plaintext);
}

/** Encrypt selected fields of a record, leaving the rest queryable. */
export async function encryptFields<T extends Record<string, unknown>>(
  record: T,
  fields: Array<keyof T & string>,
  passphrase: string,
): Promise<T> {
  const copy: Record<string, unknown> = { ...record };
  for (const field of fields) {
    const value = copy[field];
    if (typeof value !== 'string' || value.length === 0) continue;
    copy[field] = await encryptString(value, passphrase);
  }
  return copy as T;
}

export async function decryptFields<T extends Record<string, unknown>>(
  record: T,
  fields: Array<keyof T & string>,
  passphrase: string,
): Promise<T> {
  const copy: Record<string, unknown> = { ...record };
  for (const field of fields) {
    const value = copy[field];
    if (!isEncryptedEnvelope(value)) continue;
    copy[field] = await decryptString(value, passphrase);
  }
  return copy as T;
}

/** Cryptographically random string, used for PKCE verifiers and state. */
export function randomUrlSafeString(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
