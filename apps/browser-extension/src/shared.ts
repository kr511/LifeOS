/**
 * Shared types and storage for the LifeOS browser extension.
 *
 * The governing rule: **nothing is collected before the matching permission
 * has been switched on by the user.** Permissions are declared as
 * `optional_permissions` in the manifest, so Chrome itself will not grant
 * them at install time — the extension has to ask, per capability, and every
 * capability can be revoked independently.
 */

export const CAPABILITIES = ['tabs', 'bookmarks', 'history', 'downloads'] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface CapabilityDescriptor {
  id: Capability;
  label: string;
  description: string;
  /** Chrome permission requested when this capability is enabled. */
  permission: chrome.runtime.ManifestPermissions;
}

export const CAPABILITY_DESCRIPTORS: CapabilityDescriptor[] = [
  {
    id: 'tabs',
    label: 'Aktuelle Tabs',
    description: 'Titel und URL des aktiven Tabs lesen, um ihn an LifeOS zu senden.',
    permission: 'tabs',
  },
  {
    id: 'bookmarks',
    label: 'Lesezeichen',
    description: 'Lesezeichen einmalig importieren.',
    permission: 'bookmarks',
  },
  {
    id: 'history',
    label: 'Browserverlauf',
    description: 'Besuchte Seiten erfassen. Der Verlauf verlässt dieses Gerät nie.',
    permission: 'history',
  },
  {
    id: 'downloads',
    label: 'Downloads',
    description: 'Heruntergeladene Dateien erfassen.',
    permission: 'downloads',
  },
];

export interface ExtensionSettings {
  /** Local LifeOS endpoint. Only localhost is accepted. */
  endpoint: string;
  /**
   * Pairing token issued by the desktop app's receiver.
   *
   * Without it the receiver rejects every request, so an extension that has
   * not been paired cannot deliver anything — even from this machine.
   */
  pairingToken: string;
  enabled: Record<Capability, boolean>;
  /** Domains that are never reported, whatever the capability. */
  blocklist: string[];
  /** Off by default: passive collection needs an explicit decision. */
  autoCollectHistory: boolean;
}

export const DEFAULT_PORT = 41789;

export const DEFAULT_SETTINGS: ExtensionSettings = {
  endpoint: `http://127.0.0.1:${DEFAULT_PORT}`,
  pairingToken: '',
  enabled: { tabs: false, bookmarks: false, history: false, downloads: false },
  blocklist: ['localhost', '127.0.0.1'],
  autoCollectHistory: false,
};

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get('settings');
  const settings = (stored.settings ?? {}) as Partial<ExtensionSettings>;
  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    enabled: { ...DEFAULT_SETTINGS.enabled, ...(settings.enabled ?? {}) },
  };
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ settings });
}

/**
 * Only a loopback endpoint is ever accepted.
 *
 * This is the extension's whole security model: the data it collects can go
 * to the LifeOS instance running on this machine and nowhere else. A remote
 * URL in the settings field is rejected rather than trusted.
 */
export function isLocalEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  } catch {
    return false;
  }
}

export function isBlocked(url: string, blocklist: string[]): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    // Never report the browser's own pages.
    if (!protocol.startsWith('http')) return true;
    return blocklist.some((entry) => hostname === entry || hostname.endsWith(`.${entry}`));
  } catch {
    return true;
  }
}

export interface CapturePayload {
  kind: 'visit' | 'bookmark' | 'download' | 'saved-to-brain';
  url: string;
  title: string;
  visitedAt: string;
  dwellSeconds?: number | null;
  selection?: string | null;
}

/**
 * Check that the receiver is up and the pairing token is accepted.
 *
 * Sends no captured data — it exists so the user can tell "LifeOS is closed"
 * apart from "the token is wrong" without having to browse somewhere first.
 */
export async function pingLifeOs(
  settings: ExtensionSettings,
): Promise<{ ok: boolean; message: string }> {
  if (!isLocalEndpoint(settings.endpoint)) {
    return { ok: false, message: 'Nur lokale Adressen (localhost) sind erlaubt.' };
  }
  if (!settings.pairingToken) {
    return { ok: false, message: 'Kein Kopplungstoken hinterlegt.' };
  }
  try {
    const response = await fetch(`${settings.endpoint.replace(/\/$/, '')}/api/extension/ping`, {
      headers: { 'X-LifeOS-Token': settings.pairingToken },
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: 'Token wurde abgelehnt. In LifeOS erneut kopieren.' };
    }
    if (!response.ok) return { ok: false, message: `LifeOS antwortete mit ${response.status}.` };
    return { ok: true, message: 'Verbunden — LifeOS akzeptiert diese Erweiterung.' };
  } catch {
    return { ok: false, message: 'LifeOS ist nicht erreichbar. Läuft die Desktop-App?' };
  }
}

/** Post a capture to the local LifeOS instance. */
export async function sendToLifeOs(
  settings: ExtensionSettings,
  payload: CapturePayload,
): Promise<{ ok: boolean; message: string }> {
  if (!isLocalEndpoint(settings.endpoint)) {
    return { ok: false, message: 'Nur lokale Adressen (localhost) sind erlaubt.' };
  }
  if (isBlocked(payload.url, settings.blocklist)) {
    return { ok: false, message: 'Diese Domain steht auf deiner Sperrliste.' };
  }
  if (!settings.pairingToken) {
    return {
      ok: false,
      message: 'Kein Kopplungstoken hinterlegt — in LifeOS unter Integrationen kopieren.',
    };
  }

  try {
    const response = await fetch(`${settings.endpoint.replace(/\/$/, '')}/api/extension/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LifeOS-Token': settings.pairingToken,
      },
      body: JSON.stringify(payload),
    });
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: 'LifeOS hat die Kopplung abgelehnt — Token stimmt nicht mehr.',
      };
    }
    if (!response.ok) {
      return { ok: false, message: `LifeOS antwortete mit ${response.status}.` };
    }
    return { ok: true, message: 'An LifeOS gesendet.' };
  } catch {
    // Queue locally so a closed LifeOS window does not lose the capture.
    const stored = await chrome.storage.local.get('queue');
    const queue = (stored.queue ?? []) as CapturePayload[];
    queue.push(payload);
    await chrome.storage.local.set({ queue: queue.slice(-200) });
    return { ok: false, message: 'LifeOS nicht erreichbar — lokal zwischengespeichert.' };
  }
}
