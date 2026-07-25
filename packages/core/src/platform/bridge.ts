import type { SecretStore } from '@lifeos/security';
import type { VaultIndexResult } from '@lifeos/schemas';

/**
 * Platform bridge.
 *
 * The same React app runs in the browser (PWA) and inside Tauri (desktop).
 * Anything that only one of them can do goes through this interface, and
 * `capabilities` lets the UI *disable* a control with an explanation instead
 * of letting the user click something that will throw.
 *
 * The desktop implementation lives in the web app (it needs `@tauri-apps/api`
 * at runtime); this package only owns the contract and the browser fallback.
 */

export interface PlatformCapabilities {
  filesystem: boolean;
  vaultIndexing: boolean;
  fileWatching: boolean;
  osKeychain: boolean;
  sqlite: boolean;
  openExternal: boolean;
  notifications: boolean;
  backgroundSync: boolean;
  /**
   * HTTP requests that bypass the browser's CORS rules.
   *
   * Several official APIs — Steam's Web API and Discord's bot endpoints among
   * them — send no CORS headers at all. From a browser tab they are simply
   * unreachable, whatever the credentials. The desktop app can perform the
   * request natively; the web app must say so instead of failing obscurely.
   */
  nativeHttp: boolean;
  /** Local receiver for the browser extension. */
  localReceiver: boolean;
}

export const WEB_CAPABILITIES: PlatformCapabilities = {
  filesystem: false,
  vaultIndexing: false,
  fileWatching: false,
  osKeychain: false,
  sqlite: false,
  openExternal: true,
  notifications: true,
  backgroundSync: false,
  nativeHttp: false,
  localReceiver: false,
};

export const DESKTOP_CAPABILITIES: PlatformCapabilities = {
  filesystem: true,
  vaultIndexing: true,
  fileWatching: true,
  osKeychain: true,
  sqlite: true,
  openExternal: true,
  notifications: true,
  backgroundSync: true,
  nativeHttp: true,
  localReceiver: true,
};

export interface IndexOptions {
  /** Glob patterns to skip, e.g. `.obsidian/**`. */
  ignoredGlobs?: string[];
  /** Index binary media as metadata only. Always true for videos/audio. */
  metadataOnlyExtensions?: string[];
  maxFileSizeBytes?: number;
}

export interface WriteFileOptions {
  /**
   * Writes to an existing file fail unless this is set. The Obsidian
   * connector uses that failure to raise a confirmation dialog rather than
   * silently clobbering a note.
   */
  overwrite?: boolean;
  /** Expected checksum of the file we think we are updating. */
  expectedChecksum?: string | null;
  createDirectories?: boolean;
}

export interface WriteFileResult {
  path: string;
  written: boolean;
  /** Set when the write was refused because the file changed underneath us. */
  conflict?: { expectedChecksum: string | null; actualChecksum: string };
}

export interface FileChangeEvent {
  kind: 'created' | 'modified' | 'removed';
  path: string;
  at: string;
}

export class PlatformUnavailableError extends Error {
  constructor(feature: string) {
    super(`"${feature}" ist nur in der Desktop-App verfügbar`);
    this.name = 'PlatformUnavailableError';
  }
}

export interface PlatformBridge {
  readonly kind: 'web' | 'desktop';
  readonly capabilities: PlatformCapabilities;
  readonly secrets: SecretStore;

  /** Native folder picker. Returns null when the user cancels. */
  pickDirectory(title?: string): Promise<string | null>;

  /**
   * Walk a directory the user has explicitly granted and produce index
   * records. Binary files contribute metadata only.
   */
  indexDirectory(root: string, options?: IndexOptions): Promise<VaultIndexResult>;

  readTextFile(path: string): Promise<string>;
  writeTextFile(
    path: string,
    contents: string,
    options?: WriteFileOptions,
  ): Promise<WriteFileResult>;
  fileChecksum(path: string): Promise<string | null>;

  /** Reveal a file in the OS file manager / open with the default app. */
  openPath(path: string): Promise<void>;
  openExternal(url: string): Promise<void>;

  /** Subscribe to changes under a granted root. Returns an unsubscribe fn. */
  watchDirectory(root: string, onChange: (event: FileChangeEvent) => void): Promise<() => void>;

  /**
   * Fetch-compatible request that is not subject to browser CORS.
   *
   * Present only when `capabilities.nativeHttp` is true. The host allow-list
   * is enforced on the native side, so this is not a general-purpose proxy.
   */
  nativeFetch?: typeof globalThis.fetch;
}

/**
 * Browser implementation.
 *
 * Every desktop-only call throws a typed error rather than silently doing
 * nothing — a feature that quietly no-ops is worse than one that says it is
 * unavailable.
 */
export class WebPlatformBridge implements PlatformBridge {
  readonly kind = 'web' as const;
  readonly capabilities = WEB_CAPABILITIES;

  constructor(readonly secrets: SecretStore) {}

  async pickDirectory(): Promise<string | null> {
    throw new PlatformUnavailableError('Ordnerauswahl');
  }

  async indexDirectory(): Promise<VaultIndexResult> {
    throw new PlatformUnavailableError('Lokale Indexierung');
  }

  async readTextFile(): Promise<string> {
    throw new PlatformUnavailableError('Dateizugriff');
  }

  async writeTextFile(): Promise<WriteFileResult> {
    throw new PlatformUnavailableError('Dateizugriff');
  }

  async fileChecksum(): Promise<string | null> {
    return null;
  }

  async openPath(): Promise<void> {
    throw new PlatformUnavailableError('Datei öffnen');
  }

  async openExternal(url: string): Promise<void> {
    globalThis.open?.(url, '_blank', 'noopener,noreferrer');
  }

  async watchDirectory(): Promise<() => void> {
    throw new PlatformUnavailableError('Dateiüberwachung');
  }
}

/** True when running inside the Tauri shell. */
export function isDesktopRuntime(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    ('__TAURI_INTERNALS__' in globalThis || '__TAURI__' in globalThis)
  );
}
