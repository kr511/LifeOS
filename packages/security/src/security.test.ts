import { describe, expect, it } from 'vitest';
import {
  decryptFields,
  decryptString,
  encryptFields,
  encryptString,
  isEncryptedEnvelope,
  randomUrlSafeString,
} from './crypto.js';
import { createPkcePair, isAllowedRedirect, prepareAuthorization, verifyState } from './pkce.js';
import { maskEmail, redactObject, redactString, safeErrorMessage } from './redaction.js';
import {
  MemorySecretStore,
  secretHint,
  secretRef,
  UnavailableSecretStore,
} from './secret-store.js';

describe('field encryption', () => {
  it('round-trips a string', async () => {
    const envelope = await encryptString('geheime Notiz', 'passphrase');
    expect(isEncryptedEnvelope(envelope)).toBe(true);
    expect(JSON.stringify(envelope)).not.toContain('geheime');
    expect(await decryptString(envelope, 'passphrase')).toBe('geheime Notiz');
  });

  it('fails with the wrong passphrase', async () => {
    const envelope = await encryptString('geheim', 'richtig');
    await expect(decryptString(envelope, 'falsch')).rejects.toThrow();
  });

  it('uses a fresh salt and IV per encryption', async () => {
    const a = await encryptString('gleich', 'pw');
    const b = await encryptString('gleich', 'pw');
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
  });

  it('encrypts only the named fields and leaves the rest queryable', async () => {
    const record = { id: 'a', title: 'sichtbar', content: 'geheim' };
    const encrypted = await encryptFields(record, ['content'], 'pw');

    expect(encrypted.id).toBe('a');
    expect(encrypted.title).toBe('sichtbar');
    expect(isEncryptedEnvelope(encrypted.content)).toBe(true);

    const decrypted = await decryptFields(encrypted, ['content'], 'pw');
    expect(decrypted.content).toBe('geheim');
  });

  it('produces url-safe random strings', () => {
    const value = randomUrlSafeString(32);
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(value).not.toBe(randomUrlSafeString(32));
  });
});

describe('PKCE', () => {
  it('creates an S256 challenge distinct from the verifier', async () => {
    const pair = await createPkcePair();
    expect(pair.method).toBe('S256');
    expect(pair.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.challenge).not.toBe(pair.verifier);
    expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('builds an authorization URL with all required parameters', async () => {
    const prepared = await prepareAuthorization({
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      clientId: 'client-123',
      redirectUri: 'http://localhost:5173/oauth/callback/google',
      scopes: ['calendar.readonly'],
      extraParams: { access_type: 'offline' },
    });

    const url = new URL(prepared.url);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(prepared.state);
    expect(url.searchParams.get('access_type')).toBe('offline');
    // The verifier must never appear in the URL.
    expect(prepared.url).not.toContain(prepared.verifier);
  });

  it('rejects a mismatched or missing state', () => {
    expect(() => verifyState('abc', 'abc')).not.toThrow();
    expect(() => verifyState('abc', 'abd')).toThrow(/State/);
    expect(() => verifyState('abc', null)).toThrow();
    expect(() => verifyState('abc', 'ab')).toThrow();
  });

  it('only allows redirects back to our own origins', () => {
    const allowed = ['http://localhost:5173', 'https://lifeos.example'];
    expect(isAllowedRedirect('http://localhost:5173/oauth/callback/google', allowed)).toBe(true);
    expect(isAllowedRedirect('https://lifeos.example/oauth/callback/google', allowed)).toBe(true);
    expect(isAllowedRedirect('https://evil.example/steal', allowed)).toBe(false);
    expect(isAllowedRedirect('not a url', allowed)).toBe(false);
  });

  it('allows the desktop deep link scheme', () => {
    expect(isAllowedRedirect('lifeos://oauth/callback', ['lifeos://'])).toBe(true);
  });
});

describe('redaction', () => {
  it('masks tokens that must never reach a log', () => {
    expect(redactString('token ghp_abcdefghijklmnopqrstuvwxyz0123')).toContain('[github-token]');
    expect(redactString('sk-abcdefghijklmnopqrstuvwxyz0123')).toContain('[openai-key]');
    expect(redactString('ya29.a0AfH6SMBexample-token-value')).toContain('[google-token]');
    expect(redactString('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijklmnop')).toContain(
      '[jwt]',
    );
  });

  it('masks card numbers and IBANs', () => {
    expect(redactString('4111 1111 1111 1111')).toContain('[card-number]');
    expect(redactString('DE89370400440532013000')).toContain('[iban]');
  });

  it('redacts by key name as well as by value shape', () => {
    const redacted = redactObject({
      user: 'anna',
      access_token: 'irgendwas',
      nested: { password: 'hunter2', note: 'harmlos' },
    });
    expect(redacted.access_token).toBe('[redacted]');
    expect(redacted.nested.password).toBe('[redacted]');
    expect(redacted.nested.note).toBe('harmlos');
    expect(redacted.user).toBe('anna');
  });

  it('walks arrays and stops at a sane depth', () => {
    const redacted = redactObject({ items: [{ token: 'x' }, { ok: 'y' }] });
    expect(redacted.items[0]!.token).toBe('[redacted]');
    expect(redacted.items[1]!.ok).toBe('y');
  });

  it('masks emails for display', () => {
    expect(maskEmail('anna@example.com')).toBe('a***@example.com');
    expect(maskEmail('kaputt')).toBe('[email]');
  });

  it('produces safe error messages', () => {
    expect(safeErrorMessage(new Error('failed with ghp_abcdefghijklmnopqrstuvwxyz0123'))).toContain(
      '[github-token]',
    );
    expect(safeErrorMessage(42)).toBe('Unbekannter Fehler');
  });
});

describe('secret store', () => {
  it('stores, lists and deletes secrets with a safe hint', async () => {
    const store = new MemorySecretStore();
    const ref = secretRef('github', 'octocat');

    await store.set(ref, 'ghp_supersecretvalue', { connectorId: 'github', label: 'GitHub' });
    expect(await store.get(ref)).toBe('ghp_supersecretvalue');

    const [meta] = await store.list();
    expect(meta!.hint).toBe('••••alue');
    expect(JSON.stringify(meta)).not.toContain('supersecret');

    expect(await store.delete(ref)).toBe(true);
    expect(await store.get(ref)).toBeNull();
  });

  it('deletes everything belonging to one connector', async () => {
    const store = new MemorySecretStore();
    await store.set(secretRef('github', 'a'), 'x', { connectorId: 'github' });
    await store.set(secretRef('github', 'b'), 'y', { connectorId: 'github' });
    await store.set(secretRef('google-calendar', 'c'), 'z', { connectorId: 'google-calendar' });

    expect(await store.deleteForConnector('github')).toBe(2);
    expect(await store.list()).toHaveLength(1);
  });

  it('builds stable references', () => {
    expect(secretRef('github', 'octocat')).toBe('lifeos:github:octocat:token');
    expect(secretHint('abc')).toBe('••••');
  });

  it('an unavailable store refuses writes loudly', async () => {
    const store = new UnavailableSecretStore('kein Schlüsselbund');
    expect(store.available).toBe(false);
    await expect(store.set()).rejects.toThrow(/kein Schlüsselbund/);
    expect(await store.get()).toBeNull();
  });
});
