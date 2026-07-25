import {
  isDesktopRuntime,
  DESKTOP_CAPABILITIES,
  WebPlatformBridge,
  type FileChangeEvent,
  type IndexOptions,
  type PlatformBridge,
  type PlatformCapabilities,
  type WriteFileOptions,
  type WriteFileResult,
} from '@lifeos/core';
import type { VaultIndexResult } from '@lifeos/schemas';
import {
  MemorySecretStore,
  secretHint,
  type SecretMetadata,
  type SecretStore,
} from '@lifeos/security';

/**
 * Runtime bridges.
 *
 * The same React app runs in a browser tab and inside the Tauri shell. This
 * module is the only place that knows the difference: it picks a
 * {@link PlatformBridge} and a {@link SecretStore} at startup, and every
 * desktop-only capability is advertised through `capabilities` so the UI can
 * disable a control instead of throwing at the user.
 */

type InvokeFn = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

let cachedInvoke: InvokeFn | null = null;

async function getInvoke(): Promise<InvokeFn> {
  if (cachedInvoke) return cachedInvoke;
  const module = await import('@tauri-apps/api/core');
  cachedInvoke = module.invoke as InvokeFn;
  return cachedInvoke;
}

/* -------------------------------------------------------------------------- */
/* Desktop secret store — OS keychain via the Rust `keyring` crate             */
/* -------------------------------------------------------------------------- */

export class TauriSecretStore implements SecretStore {
  readonly kind = 'os-keychain' as const;
  readonly available = true;

  async get(ref: string): Promise<string | null> {
    const invoke = await getInvoke();
    return invoke<string | null>('secret_get', { ref });
  }

  async set(ref: string, value: string, metadata: Partial<SecretMetadata> = {}): Promise<void> {
    const invoke = await getInvoke();
    await invoke('secret_set', {
      ref,
      value,
      metadata: {
        ref,
        label: metadata.label ?? ref,
        connectorId: metadata.connectorId ?? ref.split(':')[1] ?? 'unknown',
        createdAt: metadata.createdAt ?? new Date().toISOString(),
        expiresAt: metadata.expiresAt ?? null,
        hint: metadata.hint ?? secretHint(value),
      },
    });
  }

  async delete(ref: string): Promise<boolean> {
    const invoke = await getInvoke();
    return invoke<boolean>('secret_delete', { ref });
  }

  async list(): Promise<SecretMetadata[]> {
    const invoke = await getInvoke();
    return invoke<SecretMetadata[]>('secret_list');
  }

  async deleteForConnector(connectorId: string): Promise<number> {
    const invoke = await getInvoke();
    return invoke<number>('secret_delete_for_connector', { connectorId });
  }
}

/* -------------------------------------------------------------------------- */
/* Browser secret store                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Browser fallback: secrets live in memory for the lifetime of the tab.
 *
 * Deliberately *not* persisted. `localStorage` is readable by any script that
 * gets injected, and a browser tab has no OS keychain. Losing the token on
 * reload is the honest trade: connectors that need real credentials are
 * marked `desktopOnly`, and the UI says so.
 */
export class BrowserSessionSecretStore extends MemorySecretStore {
  override readonly kind = 'memory' as const;
}

/* -------------------------------------------------------------------------- */
/* Desktop platform bridge                                                     */
/* -------------------------------------------------------------------------- */

export class TauriPlatformBridge implements PlatformBridge {
  readonly kind = 'desktop' as const;
  readonly capabilities: PlatformCapabilities = DESKTOP_CAPABILITIES;

  constructor(readonly secrets: SecretStore) {}

  /**
   * Fetch-compatible wrapper around the native HTTP command.
   *
   * Steam's Web API and Discord's bot endpoints send no CORS headers, so a
   * browser tab cannot reach them at all. The Rust side performs the request
   * against a host allow-list and hands back the raw status and body, which
   * we re-wrap as a `Response` so connectors need no special case.
   */
  nativeFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const invoke = await getInvoke();
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    const headers: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((value, key) => {
      headers[key] = value;
    });

    const result = await invoke<{
      status: number;
      headers: Record<string, string>;
      body: string;
      url: string;
    }>('http_fetch', {
      request: {
        url,
        method: (init.method ?? 'GET').toUpperCase(),
        headers,
        body: typeof init.body === 'string' ? init.body : null,
        timeoutMs: 20_000,
      },
    });

    return new Response(result.body, {
      status: result.status,
      headers: new Headers(result.headers),
    });
  };

  async pickDirectory(title = 'Ordner auswählen'): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({ directory: true, multiple: false, title });
    return typeof selected === 'string' ? selected : null;
  }

  async indexDirectory(root: string, options: IndexOptions = {}): Promise<VaultIndexResult> {
    const invoke = await getInvoke();
    return invoke<VaultIndexResult>('index_directory', {
      root,
      options: {
        ignoredGlobs: options.ignoredGlobs ?? [],
        metadataOnlyExtensions: options.metadataOnlyExtensions ?? [],
        maxFileSizeBytes: options.maxFileSizeBytes ?? 20 * 1024 * 1024,
      },
    });
  }

  async readTextFile(path: string): Promise<string> {
    const invoke = await getInvoke();
    return invoke<string>('read_text_file', { path });
  }

  async writeTextFile(
    path: string,
    contents: string,
    options: WriteFileOptions = {},
  ): Promise<WriteFileResult> {
    const invoke = await getInvoke();
    return invoke<WriteFileResult>('write_text_file', {
      path,
      contents,
      options: {
        overwrite: options.overwrite ?? false,
        expectedChecksum: options.expectedChecksum ?? null,
        createDirectories: options.createDirectories ?? true,
      },
    });
  }

  async fileChecksum(path: string): Promise<string | null> {
    const invoke = await getInvoke();
    return invoke<string | null>('file_checksum', { path });
  }

  async openPath(path: string): Promise<void> {
    const { openPath } = await import('@tauri-apps/plugin-opener');
    await openPath(path);
  }

  async openExternal(url: string): Promise<void> {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  }

  async watchDirectory(
    root: string,
    onChange: (event: FileChangeEvent) => void,
  ): Promise<() => void> {
    const invoke = await getInvoke();
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<FileChangeEvent>('lifeos://file-changed', (event) => {
      onChange(event.payload);
    });
    await invoke('watch_directory', { root });
    return () => {
      unlisten();
      void invoke('unwatch_directory', { root });
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Browser-extension receiver (desktop only)                                   */
/* -------------------------------------------------------------------------- */

export interface ReceiverStatus {
  running: boolean;
  port: number;
  /** Pairing token the user copies into the extension. */
  token: string | null;
  pending: number;
}

export interface ExtensionCapture {
  kind: 'visit' | 'bookmark' | 'download' | 'saved-to-brain';
  url: string;
  title: string;
  visitedAt: string;
  dwellSeconds?: number | null;
  selection?: string | null;
}

export const extensionReceiver = {
  async start(port?: number): Promise<ReceiverStatus> {
    const invoke = await getInvoke();
    return invoke<ReceiverStatus>('receiver_start', { port: port ?? null });
  },
  async stop(): Promise<boolean> {
    const invoke = await getInvoke();
    return invoke<boolean>('receiver_stop');
  },
  async status(): Promise<ReceiverStatus> {
    const invoke = await getInvoke();
    return invoke<ReceiverStatus>('receiver_status');
  },
  /** Drains the queue — captures are handed over exactly once. */
  async takeCaptures(): Promise<ExtensionCapture[]> {
    const invoke = await getInvoke();
    return invoke<ExtensionCapture[]>('receiver_take_captures');
  },
};

/* -------------------------------------------------------------------------- */
/* Selection                                                                   */
/* -------------------------------------------------------------------------- */

export interface RuntimeBridges {
  platform: PlatformBridge;
  secrets: SecretStore;
  isDesktop: boolean;
}

export function createRuntimeBridges(): RuntimeBridges {
  if (isDesktopRuntime()) {
    const secrets = new TauriSecretStore();
    return { platform: new TauriPlatformBridge(secrets), secrets, isDesktop: true };
  }
  const secrets = new BrowserSessionSecretStore();
  return { platform: new WebPlatformBridge(secrets), secrets, isDesktop: false };
}

/** Copy helper that degrades gracefully when the clipboard API is blocked. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
