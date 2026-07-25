import { isBlocked, loadSettings, sendToLifeOs, type CapturePayload } from './shared.js';

/**
 * Background service worker.
 *
 * Every listener starts by checking two things: is the capability enabled in
 * settings, and does Chrome actually still hold the permission. Both must be
 * true — a user who revokes a permission in Chrome's UI must not keep being
 * tracked because a stale setting says otherwise.
 */

async function hasPermission(permission: chrome.runtime.ManifestPermissions): Promise<boolean> {
  return chrome.permissions.contains({ permissions: [permission] });
}

async function capabilityActive(
  capability: 'tabs' | 'bookmarks' | 'history' | 'downloads',
): Promise<boolean> {
  const settings = await loadSettings();
  if (!settings.enabled[capability]) return false;
  return hasPermission(capability);
}

/** Send the active tab. Triggered from the popup or the keyboard shortcut. */
async function sendActiveTab(): Promise<{ ok: boolean; message: string }> {
  if (!(await capabilityActive('tabs'))) {
    return { ok: false, message: 'Berechtigung „Aktuelle Tabs“ ist nicht aktiviert.' };
  }
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return { ok: false, message: 'Kein aktiver Tab.' };

  return sendToLifeOs(settings, {
    kind: 'saved-to-brain',
    url: tab.url,
    title: tab.title ?? tab.url,
    visitedAt: new Date().toISOString(),
  });
}

chrome.commands?.onCommand.addListener((command) => {
  if (command === 'send-current-tab') void sendActiveTab();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'send-active-tab') {
    void sendActiveTab().then(sendResponse);
    return true; // keep the channel open for the async reply
  }
  if (message?.type === 'import-bookmarks') {
    void importBookmarks().then(sendResponse);
    return true;
  }
  if (message?.type === 'flush-queue') {
    void flushQueue().then(sendResponse);
    return true;
  }
  return false;
});

/* -------------------------------------------------------------------------- */
/* Passive collection — only when explicitly switched on                       */
/* -------------------------------------------------------------------------- */

chrome.history?.onVisited.addListener((item) => {
  void (async () => {
    const settings = await loadSettings();
    if (!settings.autoCollectHistory) return;
    if (!(await capabilityActive('history'))) return;
    if (!item.url || isBlocked(item.url, settings.blocklist)) return;

    await sendToLifeOs(settings, {
      kind: 'visit',
      url: item.url,
      title: item.title ?? item.url,
      visitedAt: new Date(item.lastVisitTime ?? Date.now()).toISOString(),
    });
  })();
});

chrome.downloads?.onChanged.addListener((delta) => {
  void (async () => {
    if (delta.state?.current !== 'complete') return;
    if (!(await capabilityActive('downloads'))) return;
    const settings = await loadSettings();
    const [item] = await chrome.downloads.search({ id: delta.id });
    if (!item?.url || isBlocked(item.url, settings.blocklist)) return;

    await sendToLifeOs(settings, {
      kind: 'download',
      url: item.url,
      title: item.filename?.split(/[\\/]/).pop() ?? item.url,
      visitedAt: new Date().toISOString(),
    });
  })();
});

/** One-shot bookmark import. Never automatic. */
async function importBookmarks(): Promise<{ ok: boolean; message: string }> {
  if (!(await capabilityActive('bookmarks'))) {
    return { ok: false, message: 'Berechtigung „Lesezeichen“ ist nicht aktiviert.' };
  }
  const settings = await loadSettings();
  const tree = await chrome.bookmarks.getTree();
  const collected: CapturePayload[] = [];

  const walk = (nodes: chrome.bookmarks.BookmarkTreeNode[]) => {
    for (const node of nodes) {
      if (node.url && !isBlocked(node.url, settings.blocklist)) {
        collected.push({
          kind: 'bookmark',
          url: node.url,
          title: node.title || node.url,
          visitedAt: new Date(node.dateAdded ?? Date.now()).toISOString(),
        });
      }
      if (node.children) walk(node.children);
    }
  };
  walk(tree);

  let sent = 0;
  for (const payload of collected) {
    const result = await sendToLifeOs(settings, payload);
    if (result.ok) sent += 1;
  }
  return { ok: sent > 0, message: `${sent} von ${collected.length} Lesezeichen übertragen.` };
}

/** Retry captures that were queued while LifeOS was closed. */
async function flushQueue(): Promise<{ ok: boolean; message: string }> {
  const settings = await loadSettings();
  const stored = await chrome.storage.local.get('queue');
  const queue = (stored.queue ?? []) as CapturePayload[];
  if (queue.length === 0) return { ok: true, message: 'Warteschlange ist leer.' };

  const remaining: CapturePayload[] = [];
  let sent = 0;
  for (const payload of queue) {
    const result = await sendToLifeOs(settings, payload);
    if (result.ok) sent += 1;
    else remaining.push(payload);
  }
  await chrome.storage.local.set({ queue: remaining });
  return { ok: sent > 0, message: `${sent} übertragen, ${remaining.length} verbleiben.` };
}

/** Revoking a Chrome permission must also switch the capability off. */
chrome.permissions?.onRemoved.addListener((removed) => {
  void (async () => {
    const settings = await loadSettings();
    let changed = false;
    for (const permission of removed.permissions ?? []) {
      const capability = permission as keyof typeof settings.enabled;
      if (capability in settings.enabled && settings.enabled[capability]) {
        settings.enabled[capability] = false;
        changed = true;
      }
    }
    if (changed) await chrome.storage.local.set({ settings });
  })();
});
