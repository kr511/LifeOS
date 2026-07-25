/**
 * Stable references into the secret store.
 *
 * Only the *reference* is ever written to settings or the database; the value
 * behind it lives in the OS keychain on the desktop and in memory for the
 * session in a browser tab. Keeping the identifiers here means a rename
 * cannot silently orphan a stored secret.
 */
export const OPENAI_KEY_REF = 'ai:openai:api-key';
