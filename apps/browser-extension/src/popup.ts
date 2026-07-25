import { loadSettings } from './shared.js';

/** Popup: one action, plus an honest note about what is currently enabled. */
document.addEventListener('DOMContentLoaded', () => {
  const status = document.getElementById('status');
  const button = document.getElementById('send') as HTMLButtonElement | null;

  void (async () => {
    const settings = await loadSettings();
    const active = Object.entries(settings.enabled)
      .filter(([, enabled]) => enabled)
      .map(([capability]) => capability);

    const summary = document.getElementById('summary');
    if (summary) {
      summary.textContent =
        active.length === 0
          ? 'Keine Berechtigung aktiviert — es werden keine Daten erfasst.'
          : `Aktiv: ${active.join(', ')}`;
    }
    if (button) button.disabled = !settings.enabled.tabs;
  })();

  button?.addEventListener('click', () => {
    if (status) status.textContent = 'Wird gesendet …';
    chrome.runtime.sendMessage({ type: 'send-active-tab' }, (result) => {
      if (status) status.textContent = result?.message ?? 'Fehlgeschlagen.';
    });
  });

  document.getElementById('options')?.addEventListener('click', (event) => {
    event.preventDefault();
    void chrome.runtime.openOptionsPage();
  });
});
