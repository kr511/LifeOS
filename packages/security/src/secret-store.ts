/**
 * Secret storage contract.
 *
 * Non-negotiables encoded here:
 *  - LifeOS never persists a credential in `localStorage` or `sessionStorage`
 *  - the app holds a *reference* (`secretRef`), never the value, in any record
 *  - on the desktop the value lives in the OS keychain (Windows Credential
 *    Manager via the Rust `keyring` crate); in the browser it lives in an
 *    encrypted IndexedDB entry unlocked by a user passphrase, or not at all
 *  - passwords of third-party services are never stored, only tokens the user
 *    can revoke upstream
 */

export interface SecretMetadata {
  ref: string;
  label: string;
  connectorId: string;
  createdAt: string;
  expiresAt: string | null;
  /** Never the value — just enough to recognise it, e.g. "ghp_…4f2a". */
  hint: string | null;
}

export interface SecretStore {
  readonly kind: 'os-keychain' | 'encrypted-indexeddb' | 'memory' | 'unavailable';
  readonly available: boolean;

  get(ref: string): Promise<string | null>;
  set(ref: string, value: string, metadata?: Partial<SecretMetadata>): Promise<void>;
  delete(ref: string): Promise<boolean>;
  list(): Promise<SecretMetadata[]>;
  /** Remove everything belonging to a connector — used by "disconnect". */
  deleteForConnector(connectorId: string): Promise<number>;
}

export class SecretStoreUnavailableError extends Error {
  constructor(message = 'Kein sicherer Speicher verfügbar') {
    super(message);
    this.name = 'SecretStoreUnavailableError';
  }
}

/** Build a stable reference for a connector credential. */
export function secretRef(connectorId: string, accountId: string, purpose = 'token'): string {
  return `lifeos:${connectorId}:${accountId}:${purpose}`;
}

/** Last four characters only — enough to recognise, useless if leaked. */
export function secretHint(value: string): string {
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

/**
 * In-memory store. Used in tests and as an explicit, clearly-labelled
 * fallback in the browser when the user has not set up an encrypted store —
 * secrets vanish when the tab closes, which is the safe failure mode.
 */
export class MemorySecretStore implements SecretStore {
  readonly kind = 'memory' as const;
  readonly available = true;

  private readonly values = new Map<string, string>();
  private readonly meta = new Map<string, SecretMetadata>();

  async get(ref: string): Promise<string | null> {
    return this.values.get(ref) ?? null;
  }

  async set(ref: string, value: string, metadata: Partial<SecretMetadata> = {}): Promise<void> {
    this.values.set(ref, value);
    this.meta.set(ref, {
      ref,
      label: metadata.label ?? ref,
      connectorId: metadata.connectorId ?? ref.split(':')[1] ?? 'unknown',
      createdAt: metadata.createdAt ?? new Date().toISOString(),
      expiresAt: metadata.expiresAt ?? null,
      hint: metadata.hint ?? secretHint(value),
    });
  }

  async delete(ref: string): Promise<boolean> {
    this.meta.delete(ref);
    return this.values.delete(ref);
  }

  async list(): Promise<SecretMetadata[]> {
    return [...this.meta.values()];
  }

  async deleteForConnector(connectorId: string): Promise<number> {
    let removed = 0;
    for (const meta of [...this.meta.values()]) {
      if (meta.connectorId === connectorId) {
        await this.delete(meta.ref);
        removed += 1;
      }
    }
    return removed;
  }
}

/** Store that refuses every operation, so the UI can say why. */
export class UnavailableSecretStore implements SecretStore {
  readonly kind = 'unavailable' as const;
  readonly available = false;

  constructor(readonly reason: string) {}

  async get(): Promise<string | null> {
    return null;
  }
  async set(): Promise<void> {
    throw new SecretStoreUnavailableError(this.reason);
  }
  async delete(): Promise<boolean> {
    return false;
  }
  async list(): Promise<SecretMetadata[]> {
    return [];
  }
  async deleteForConnector(): Promise<number> {
    return 0;
  }
}
