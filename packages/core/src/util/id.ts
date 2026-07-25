import { fnv1a64 } from './hash.js';

/** Random identifier. Uses the platform UUID generator where available. */
export function createId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  if (c && typeof c.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    // RFC 4122 version 4 bits.
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Stable id derived from a namespace and a key.
 *
 * Used for imported records so that the same upstream object always lands on
 * the same primary key — which is what makes re-running a sync a no-op
 * instead of a duplication event.
 */
export function deterministicId(namespace: string, key: string): string {
  const a = fnv1a64(`${namespace}|${key}`);
  const b = fnv1a64(`${key}|${namespace}`);
  const hex = `${a}${b}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const nowIso = (): string => new Date().toISOString();
