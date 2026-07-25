import {
  CAPABILITY_DESCRIPTORS,
  isLocalEndpoint,
  loadSettings,
  pingLifeOs,
  saveSettings,
  type Capability,
} from './shared.js';

/**
 * Options page.
 *
 * Each capability is a separate switch that requests its Chrome permission at
 * the moment it is turned on and drops it again when turned off. Nothing is
 * granted up front, and turning something off actually revokes access rather
 * than just hiding a feature.
 */

const status = (message: string) => {
  const element = document.getElementById('status');
  if (element) element.textContent = message;
};

async function render(): Promise<void> {
  const settings = await loadSettings();
  const container = document.getElementById('capabilities');
  if (!container) return;
  container.innerHTML = '';

  for (const descriptor of CAPABILITY_DESCRIPTORS) {
    const granted = await chrome.permissions.contains({ permissions: [descriptor.permission] });
    const active = settings.enabled[descriptor.id] && granted;

    const row = document.createElement('label');
    row.className = 'row';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = active;
    input.addEventListener('change', () => void toggle(descriptor.id, input.checked));

    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = descriptor.label;
    const description = document.createElement('p');
    description.textContent = descriptor.description;
    if (settings.enabled[descriptor.id] && !granted) {
      description.textContent += ' — Berechtigung wurde in Chrome entzogen.';
    }
    text.append(title, description);

    row.append(input, text);
    container.append(row);
  }

  const endpoint = document.getElementById('endpoint') as HTMLInputElement | null;
  if (endpoint) endpoint.value = settings.endpoint;

  const pairingToken = document.getElementById('pairing-token') as HTMLInputElement | null;
  if (pairingToken) pairingToken.value = settings.pairingToken;

  const auto = document.getElementById('auto-history') as HTMLInputElement | null;
  if (auto) auto.checked = settings.autoCollectHistory;

  const blocklist = document.getElementById('blocklist') as HTMLTextAreaElement | null;
  if (blocklist) blocklist.value = settings.blocklist.join('\n');
}

async function toggle(capability: Capability, enabled: boolean): Promise<void> {
  const descriptor = CAPABILITY_DESCRIPTORS.find((entry) => entry.id === capability);
  if (!descriptor) return;
  const settings = await loadSettings();

  if (enabled) {
    const granted = await chrome.permissions.request({ permissions: [descriptor.permission] });
    if (!granted) {
      status(`Berechtigung für „${descriptor.label}“ wurde abgelehnt.`);
      await render();
      return;
    }
    settings.enabled[capability] = true;
    status(`„${descriptor.label}“ aktiviert.`);
  } else {
    // Actually hand the permission back, not just flip a flag.
    await chrome.permissions.remove({ permissions: [descriptor.permission] });
    settings.enabled[capability] = false;
    status(`„${descriptor.label}“ deaktiviert und Berechtigung entzogen.`);
  }

  await saveSettings(settings);
  await render();
}

document.addEventListener('DOMContentLoaded', () => {
  void render();

  document.getElementById('save')?.addEventListener('click', () => {
    void (async () => {
      const settings = await loadSettings();
      const endpoint = (document.getElementById('endpoint') as HTMLInputElement).value.trim();
      if (!isLocalEndpoint(endpoint)) {
        status('Nur lokale Adressen (localhost oder 127.0.0.1) sind erlaubt.');
        return;
      }
      settings.endpoint = endpoint;
      settings.pairingToken = (
        document.getElementById('pairing-token') as HTMLInputElement
      ).value.trim();
      settings.autoCollectHistory = (
        document.getElementById('auto-history') as HTMLInputElement
      ).checked;
      settings.blocklist = (document.getElementById('blocklist') as HTMLTextAreaElement).value
        .split('\n')
        .map((entry) => entry.trim())
        .filter(Boolean);
      await saveSettings(settings);

      // Manifest V3 will not let the extension reach the loopback endpoint
      // until the matching host permission is granted, and it is optional on
      // purpose: an unconfigured extension can talk to nothing at all.
      const origin = `${new URL(settings.endpoint).origin}/*`;
      const granted = await chrome.permissions.request({ origins: [origin] });
      status(
        granted
          ? 'Einstellungen gespeichert.'
          : `Gespeichert, aber der Zugriff auf ${origin} wurde abgelehnt — LifeOS ist damit nicht erreichbar.`,
      );
    })();
  });

  document.getElementById('test')?.addEventListener('click', () => {
    void (async () => {
      status('Teste …');
      const result = await pingLifeOs(await loadSettings());
      status(result.message);
    })();
  });

  document.getElementById('import-bookmarks')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'import-bookmarks' }, (result) => {
      status(result?.message ?? 'Import fehlgeschlagen.');
    });
  });

  document.getElementById('flush')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'flush-queue' }, (result) => {
      status(result?.message ?? 'Übertragung fehlgeschlagen.');
    });
  });
});
