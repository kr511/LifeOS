import {
  AppSettingsSchema,
  type AppSettings,
  type ConnectorAccount,
  type ConnectorHealth,
} from '@lifeos/schemas';
import {
  GlobalSearchIndex,
  IndexedDbStore,
  MemoryStore,
  Repository,
  clearDemoData,
  defaultWidgetLayout,
  isDesktopRuntime,
  reconcileWidgetLayout,
  seedDemoData,
  type LifeOsStore,
  type PlatformBridge,
} from '@lifeos/core';
import {
  createConnectorRegistry,
  type ConnectInput,
  type ConnectResult,
  type Connector,
  type ConnectorContext,
  type ConnectorRegistry,
  type PullOptions,
  type PullResult,
  type PushAction,
  type PushResult,
} from '@lifeos/connectors';
import { AuditLogger, AutomationEngine, ConfirmationQueue } from '@lifeos/agents';
import { configureCloud, Outbox, SyncEngine } from '@lifeos/sync';
import type { SecretStore } from '@lifeos/security';
import { ConfirmDialog } from '@lifeos/ui';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { cloudConfigured, env, googleTokenExchangeUrl } from './env.js';
import { createRuntimeBridges } from './platform.js';
import { TauriSqliteStore } from './tauri-store.js';

/**
 * The application container.
 *
 * Everything stateful is assembled once here and handed down through context:
 * the local store, the repository, the connector registry, settings, the
 * search index, the audit log and the confirmation flow. Components never
 * construct any of it themselves, which is what keeps a UI component from
 * accidentally reaching a connector or the network.
 */

const SETTINGS_KEY = 'settings';

export interface ConnectorSnapshot {
  connector: Connector;
  account: ConnectorAccount | null;
}

export interface LifeOsContextValue {
  ready: boolean;
  error: string | null;

  store: LifeOsStore;
  repository: Repository;
  registry: ConnectorRegistry;
  platform: PlatformBridge;
  secrets: SecretStore;
  audit: AuditLogger;
  confirmations: ConfirmationQueue;
  automations: AutomationEngine;
  search: GlobalSearchIndex;

  isDesktop: boolean;
  cloudAvailable: boolean;

  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;

  /** Rebuilds the local full-text index from the store. */
  refreshSearch: () => Promise<void>;
  searchVersion: number;

  connectorAccounts: ConnectorAccount[];
  reloadAccounts: () => Promise<void>;

  connect: (connectorId: string, input: ConnectInput) => Promise<ConnectResult>;
  disconnect: (connectorId: string, options?: { deleteData?: boolean }) => Promise<void>;
  pull: (connectorId: string, options?: PullOptions) => Promise<PullResult[]>;
  push: (connectorId: string, action: PushAction) => Promise<PushResult>;
  testConnection: (connectorId: string) => Promise<ConnectorHealth>;
  buildConnectorContext: (connectorId: string) => Promise<ConnectorContext>;

  enableDemoMode: () => Promise<void>;
  disableDemoMode: () => Promise<void>;

  runSync: () => Promise<{ pushed: number; pulled: number; conflicts: number; errors: number }>;

  /** Ask the user. Resolves false when they decline or dismiss. */
  requestConfirmation: (request: {
    action: string;
    summary: string;
    preview: string;
    risk?: 'low' | 'medium' | 'high';
  }) => Promise<boolean>;
}

const LifeOsContext = React.createContext<LifeOsContextValue | null>(null);

export function useLifeOs(): LifeOsContextValue {
  const value = React.useContext(LifeOsContext);
  if (!value) throw new Error('useLifeOs must be used inside <LifeOsProvider>');
  return value;
}

interface PendingConfirmationState {
  action: string;
  summary: string;
  preview: string;
  risk: 'low' | 'medium' | 'high';
  resolve: (approved: boolean) => void;
}

/** Chooses the best available local store for the current runtime. */
async function createStore(): Promise<LifeOsStore> {
  if (isDesktopRuntime()) {
    const store = new TauriSqliteStore();
    try {
      await store.init();
      return store;
    } catch (error) {
      console.warn('SQLite nicht verfügbar, weiche auf IndexedDB aus.', error);
    }
  }
  if (IndexedDbStore.isSupported()) {
    const store = new IndexedDbStore();
    try {
      await store.init();
      return store;
    } catch (error) {
      console.warn('IndexedDB nicht verfügbar, weiche auf flüchtigen Speicher aus.', error);
    }
  }
  const fallback = new MemoryStore();
  await fallback.init();
  return fallback;
}

export function LifeOsProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [settings, setSettings] = React.useState<AppSettings>(() =>
    AppSettingsSchema.parse({ widgets: defaultWidgetLayout() }),
  );
  const [connectorAccounts, setConnectorAccounts] = React.useState<ConnectorAccount[]>([]);
  const [searchVersion, setSearchVersion] = React.useState(0);
  const [pending, setPending] = React.useState<PendingConfirmationState | null>(null);

  const queryClient = useQueryClient();
  /**
   * Anything that writes to the store behind the UI's back — a connector
   * pull, demo seeding, a disconnect — has to drop the query cache, or the
   * screen keeps showing pre-import counts.
   */
  const invalidateAll = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['collection'] });
  }, [queryClient]);

  const bridges = React.useMemo(() => createRuntimeBridges(), []);
  const registry = React.useMemo(
    () =>
      createConnectorRegistry({
        google: {
          clientId: env.googleClientId,
          redirectUri: env.googleRedirectUri,
          tokenExchangeUrl: googleTokenExchangeUrl,
        },
        spotify: {
          clientId: env.spotifyClientId,
          redirectUri: env.spotifyRedirectUri,
        },
      }),
    [],
  );
  const search = React.useMemo(() => new GlobalSearchIndex(), []);
  const storeRef = React.useRef<LifeOsStore | null>(null);
  const [store, setStore] = React.useState<LifeOsStore | null>(null);

  /* ---------------------------------------------------------------------- */
  /* Bootstrap                                                               */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        if (cloudConfigured) {
          configureCloud({ url: env.supabaseUrl, anonKey: env.supabaseAnonKey });
        }

        const created = await createStore();
        if (cancelled) return;
        storeRef.current = created;
        setStore(created);

        const stored = await created.getMeta<unknown>(SETTINGS_KEY);
        const parsed = AppSettingsSchema.safeParse(stored ?? {});
        const loaded = parsed.success
          ? { ...parsed.data, widgets: reconcileWidgetLayout(parsed.data.widgets) }
          : AppSettingsSchema.parse({ widgets: defaultWidgetLayout() });
        if (!cancelled) setSettings(loaded);

        const engine = new AutomationEngine({ store: created });
        await engine.seedDefaults();

        const accounts = await created.list('connectorAccounts', { limit: 100 });
        if (!cancelled) setConnectorAccounts(accounts);

        await search.build(created);
        if (!cancelled) {
          setSearchVersion((version) => version + 1);
          setReady(true);
        }
      } catch (bootError) {
        if (!cancelled) {
          setError(bootError instanceof Error ? bootError.message : String(bootError));
          setReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [search]);

  /* ---------------------------------------------------------------------- */
  /* Theme                                                                   */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && media.matches);
      root.classList.toggle('dark', dark);
      root.classList.toggle('reduce-motion', settings.reducedMotion);
      root.lang = settings.locale.split('-')[0] ?? 'de';
    };

    apply();
    if (settings.theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme, settings.reducedMotion, settings.locale]);

  /* ---------------------------------------------------------------------- */
  /* Derived services                                                        */
  /* ---------------------------------------------------------------------- */

  const repository = React.useMemo(
    () => (store ? new Repository(store) : new Repository(new MemoryStore())),
    [store],
  );
  const audit = React.useMemo(() => new AuditLogger(store ?? new MemoryStore()), [store]);
  const confirmations = React.useMemo(
    () => new ConfirmationQueue(store ?? new MemoryStore()),
    [store],
  );

  const requestConfirmation = React.useCallback<LifeOsContextValue['requestConfirmation']>(
    (request) =>
      new Promise<boolean>((resolve) => {
        setPending({
          action: request.action,
          summary: request.summary,
          preview: request.preview,
          risk: request.risk ?? 'medium',
          resolve,
        });
      }),
    [],
  );

  const pushRef = React.useRef<LifeOsContextValue['push'] | null>(null);

  const automations = React.useMemo(
    () =>
      new AutomationEngine({
        store: store ?? new MemoryStore(),
        // Actions that leave LifeOS go through the connector, which is what
        // brings the confirmation dialog with them — the engine itself has no
        // way to write to a vault or send anything.
        runConnectorAction: async (connectorId, action, payload) => {
          const result = await pushRef.current?.(connectorId, { type: action, payload });
          return result?.ok ?? false;
        },
        notify: (title, body) => {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(title, { body });
          }
        },
      }),
    [store],
  );

  const updateSettings = React.useCallback(
    async (patch: Partial<AppSettings>) => {
      const next = AppSettingsSchema.parse({
        ...settings,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      setSettings(next);
      await storeRef.current?.setMeta(SETTINGS_KEY, next);
    },
    [settings],
  );

  const reloadAccounts = React.useCallback(async () => {
    const current = storeRef.current;
    if (!current) return;
    setConnectorAccounts(await current.list('connectorAccounts', { limit: 100 }));
  }, []);

  const refreshSearch = React.useCallback(async () => {
    const current = storeRef.current;
    if (!current) return;
    await search.build(current);
    setSearchVersion((version) => version + 1);
    invalidateAll();
  }, [invalidateAll, search]);

  const buildConnectorContext = React.useCallback(
    async (connectorId: string): Promise<ConnectorContext> => {
      const current = storeRef.current;
      if (!current) throw new Error('Speicher noch nicht bereit');
      const accounts = await current.list('connectorAccounts', {
        where: (account) => account.connectorId === connectorId,
        limit: 1,
      });
      const account = accounts[0] ?? null;

      return {
        repository: new Repository(current),
        store: current,
        secrets: bridges.secrets,
        platform: bridges.platform,
        account,
        // On the desktop, route through the native client so connectors whose
        // APIs send no CORS headers (Steam, Discord) work at all. In the
        // browser this is undefined and the normal fetch applies.
        fetch: bridges.platform.nativeFetch ?? globalThis.fetch.bind(globalThis),
        now: () => new Date(),
        settings: (account?.settings ?? {}) as Record<string, unknown>,
        audit: async (entry) => {
          await new AuditLogger(current).record({
            actor: connectorId,
            actorType: 'connector',
            ...entry,
          });
        },
        confirm: (request) =>
          requestConfirmation({
            action: request.action,
            summary: request.summary,
            preview: request.preview,
            risk: request.risk ?? 'medium',
          }),
      };
    },
    [bridges.platform, bridges.secrets, requestConfirmation],
  );

  const connect = React.useCallback<LifeOsContextValue['connect']>(
    async (connectorId, input) => {
      const connector = registry.require(connectorId);
      const context = await buildConnectorContext(connectorId);
      const result = await connector.connect(context, input);
      if (result.kind === 'connected') {
        await reloadAccounts();
        await refreshSearch();
      }
      return result;
    },
    [buildConnectorContext, refreshSearch, registry, reloadAccounts],
  );

  const disconnect = React.useCallback<LifeOsContextValue['disconnect']>(
    async (connectorId, options) => {
      const connector = registry.require(connectorId);
      const context = await buildConnectorContext(connectorId);
      await connector.disconnect(context, options);
      await reloadAccounts();
      await refreshSearch();
    },
    [buildConnectorContext, refreshSearch, registry, reloadAccounts],
  );

  const pull = React.useCallback<LifeOsContextValue['pull']>(
    async (connectorId, options) => {
      const connector = registry.require(connectorId);
      const context = await buildConnectorContext(connectorId);
      const results = await connector.pull(context, options);
      await reloadAccounts();
      await refreshSearch();
      return results;
    },
    [buildConnectorContext, refreshSearch, registry, reloadAccounts],
  );

  const push = React.useCallback<LifeOsContextValue['push']>(
    async (connectorId, action) => {
      const connector = registry.require(connectorId);
      const context = await buildConnectorContext(connectorId);
      return connector.push(context, action);
    },
    [buildConnectorContext, registry],
  );

  // The engine is built before `push` exists, so it reaches it through a ref
  // rather than being rebuilt on every render of the connector callbacks.
  React.useEffect(() => {
    pushRef.current = push;
  }, [push]);

  /**
   * Automation scheduler.
   *
   * Deliberately a plain interval rather than a background service: LifeOS has
   * no server, so an automation can only run while the app is open. That is
   * stated in the UI instead of being papered over.
   */
  React.useEffect(() => {
    if (!ready || !store) return;
    let running = false;

    const tick = () => {
      if (running) return;
      running = true;
      void automations
        .runDue()
        .then((results) => {
          if (results.length > 0) invalidateAll();
        })
        .catch(() => {
          // A failing automation records its own status; the loop keeps going.
        })
        .finally(() => {
          running = false;
        });
    };

    const timer = setInterval(tick, 60_000);
    const initial = setTimeout(tick, 5_000);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
    };
  }, [automations, invalidateAll, ready, store]);

  const testConnection = React.useCallback<LifeOsContextValue['testConnection']>(
    async (connectorId) => {
      const connector = registry.require(connectorId);
      const context = await buildConnectorContext(connectorId);
      const health = await connector.testConnection(context);
      await reloadAccounts();
      return health;
    },
    [buildConnectorContext, registry, reloadAccounts],
  );

  const enableDemoMode = React.useCallback(async () => {
    const current = storeRef.current;
    if (!current) return;
    await seedDemoData(current);
    await updateSettings({ demoMode: true });
    await reloadAccounts();
    await refreshSearch();
  }, [refreshSearch, reloadAccounts, updateSettings]);

  const disableDemoMode = React.useCallback(async () => {
    const current = storeRef.current;
    if (!current) return;
    await clearDemoData(current);
    await updateSettings({ demoMode: false });
    await reloadAccounts();
    await refreshSearch();
  }, [refreshSearch, reloadAccounts, updateSettings]);

  const runSync = React.useCallback(async () => {
    const current = storeRef.current;
    if (!current) return { pushed: 0, pulled: 0, conflicts: 0, errors: 0 };
    const engine = new SyncEngine(current, {
      cloudSyncEnabled: settings.privacy.cloudSyncEnabled,
      userId: 'local',
    });
    const report = await engine.run();
    return {
      pushed: report.pushed,
      pulled: report.pulled,
      conflicts: report.conflicts,
      errors: report.errors.length,
    };
  }, [settings.privacy.cloudSyncEnabled]);

  const value = React.useMemo<LifeOsContextValue | null>(() => {
    if (!store) return null;
    return {
      ready,
      error,
      store,
      repository,
      registry,
      platform: bridges.platform,
      secrets: bridges.secrets,
      audit,
      confirmations,
      automations,
      search,
      isDesktop: bridges.isDesktop,
      cloudAvailable: cloudConfigured,
      settings,
      updateSettings,
      refreshSearch,
      searchVersion,
      connectorAccounts,
      reloadAccounts,
      connect,
      disconnect,
      pull,
      push,
      testConnection,
      buildConnectorContext,
      enableDemoMode,
      disableDemoMode,
      runSync,
      requestConfirmation,
    };
  }, [
    audit,
    automations,
    bridges,
    buildConnectorContext,
    confirmations,
    connect,
    connectorAccounts,
    disableDemoMode,
    disconnect,
    enableDemoMode,
    error,
    pull,
    push,
    ready,
    refreshSearch,
    registry,
    reloadAccounts,
    repository,
    requestConfirmation,
    runSync,
    search,
    searchVersion,
    settings,
    store,
    testConnection,
    updateSettings,
  ]);

  if (!value) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <p className="text-sm text-[var(--color-muted-foreground)]">LifeOS wird gestartet …</p>
      </div>
    );
  }

  return (
    <LifeOsContext.Provider value={value}>
      {children}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => {
          // Dismissing the dialog counts as declining — never as approval.
          if (!open && pending) {
            pending.resolve(false);
            setPending(null);
          }
        }}
        title={pending?.summary ?? ''}
        description="Diese Aktion verlässt LifeOS oder verändert eine Quelle. Sie wird erst nach deiner Bestätigung ausgeführt."
        {...(pending?.preview ? { preview: pending.preview } : {})}
        risk={pending?.risk ?? 'medium'}
        confirmLabel="Ausführen"
        onConfirm={() => {
          pending?.resolve(true);
          setPending(null);
        }}
      />
    </LifeOsContext.Provider>
  );
}

/** Outbox helper for components that queue offline changes. */
export function useOutbox(): Outbox {
  const { store } = useLifeOs();
  return React.useMemo(() => new Outbox(store), [store]);
}
