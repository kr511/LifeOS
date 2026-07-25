import type { ConnectorHealth, ConnectorManifest, ConnectorStatus } from '@lifeos/schemas';
import {
  CONNECTOR_CATEGORY_LABELS_DE,
  CONNECTOR_STATUS_LABELS_DE,
  type Connector,
} from '@lifeos/connectors';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  GlassPanel,
  Input,
  Label,
  PrivacyBadge,
  StatusDot,
  Switch,
} from '@lifeos/ui';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  FileUp,
  FolderOpen,
  KeyRound,
  Plug,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import * as React from 'react';
import { ExtensionReceiverPanel } from '../components/extension-receiver.js';
import { formatRelative } from '../lib/format.js';
import { useLifeOs } from '../lib/lifeos.js';

const STATUS_TONE: Record<
  ConnectorStatus,
  'success' | 'primary' | 'warning' | 'neutral' | 'outline' | 'danger'
> = {
  official: 'success',
  beta: 'primary',
  experimental: 'warning',
  'import-only': 'neutral',
  manual: 'neutral',
  unavailable: 'danger',
};

/**
 * Integrations.
 *
 * Every connector renders the same honest card: what it reads, what it can
 * write, where the data is stored, when it last synced, whether it is broken,
 * and how to disconnect and delete. A connector that is not implemented yet
 * says so rather than showing a disabled button with no explanation.
 */
export function IntegrationsRoute() {
  const { registry, settings, connectorAccounts } = useLifeOs();
  const [category, setCategory] = React.useState<string>('all');

  const connectors = React.useMemo(
    () => registry.list({ featureFlags: settings.featureFlags, includeHidden: true }),
    [registry, settings.featureFlags],
  );

  const categories = React.useMemo(
    () => [...new Set(connectors.map((connector) => connector.category))],
    [connectors],
  );

  const visible = connectors.filter(
    (connector) => category === 'all' || connector.category === category,
  );

  const failing = connectorAccounts.filter(
    (account) => account.status === 'error' || account.status === 'expired',
  );

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Integrationen</h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          {connectors.length} Connectoren. Jede Karte zeigt genau, welche Daten gelesen, welche
          geschrieben und wo sie gespeichert werden.
        </p>
      </header>

      {failing.length > 0 ? (
        <GlassPanel className="flex items-start gap-2 border-[var(--color-danger)] p-3">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--color-danger)]" />
          <div className="text-xs">
            <p className="font-medium">{failing.length} Verbindung(en) mit Fehler</p>
            <ul className="mt-1 space-y-0.5 text-[var(--color-muted-foreground)]">
              {failing.map((account) => (
                <li key={account.id}>
                  {account.connectorId}: {account.lastErrorMessage ?? account.status}
                </li>
              ))}
            </ul>
          </div>
        </GlassPanel>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setCategory('all')}>
          <Badge tone={category === 'all' ? 'primary' : 'outline'}>Alle</Badge>
        </button>
        {categories.map((value) => (
          <button key={value} type="button" onClick={() => setCategory(value)}>
            <Badge tone={category === value ? 'primary' : 'outline'}>
              {CONNECTOR_CATEGORY_LABELS_DE[value]}
            </Badge>
          </button>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {visible.map((connector) => (
          <ConnectorCard key={connector.id} connector={connector} />
        ))}
      </div>
    </div>
  );
}

function ConnectorCard({ connector }: { connector: Connector }) {
  const {
    connectorAccounts,
    connect,
    disconnect,
    pull,
    testConnection,
    isDesktop,
    platform,
    settings,
    store,
  } = useLifeOs();

  const manifest: ConnectorManifest = connector.manifest;
  const account = connectorAccounts.find((entry) => entry.connectorId === connector.id) ?? null;
  const connected = account?.status === 'connected';

  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [health, setHealth] = React.useState<ConnectorHealth | null>(null);
  const [tokenDialog, setTokenDialog] = React.useState(false);
  const [token, setToken] = React.useState('');
  const [deleteDialog, setDeleteDialog] = React.useState(false);
  const [deleteData, setDeleteData] = React.useState(true);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const flagged = manifest.featureFlag && !settings.featureFlags.includes(manifest.featureFlag);
  const blockedOnWeb = manifest.desktopOnly && !isDesktop;

  const run = async (label: string, action: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage(
        `${label} fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConnect = () => {
    switch (manifest.authenticationType) {
      case 'local-filesystem':
        return run('Verbinden', async () => {
          const path = await platform.pickDirectory(`${manifest.name}: Ordner auswählen`);
          if (!path) return 'Abgebrochen.';
          const result = await connect(connector.id, { kind: 'directory', path });
          if (result.kind !== 'connected') {
            return result.kind === 'failed' ? result.message : 'Unerwartetes Ergebnis.';
          }
          const pulls = await pull(connector.id);
          return `Verbunden. ${pulls[0]?.itemsRead ?? 0} Dateien indexiert.`;
        });

      case 'personal-access-token':
      case 'api-key':
      case 'bot-token':
        setTokenDialog(true);
        return;

      case 'oauth2-pkce':
      case 'oauth2-code':
        return run('OAuth', async () => {
          const result = await connect(connector.id, { kind: 'oauth-start' });
          if (result.kind === 'redirect') {
            // The PKCE verifier and state are exactly what sessionStorage is
            // for: short-lived handshake data, consumed once on the callback
            // and removed immediately. No token is ever stored here.
            // eslint-disable-next-line no-restricted-properties
            sessionStorage.setItem(
              `lifeos:oauth:${connector.id}`,
              JSON.stringify({ state: result.state, verifier: result.verifier }),
            );
            await platform.openExternal(result.url);
            return 'Anmeldefenster geöffnet. Nach der Freigabe kehrst du automatisch zurück.';
          }
          if (result.kind === 'failed') return result.message;
          return 'Verbunden.';
        });

      case 'file-import':
        fileInputRef.current?.click();
        return;

      case 'manual-entry':
      case 'none':
      default:
        return run('Verbinden', async () => {
          const result = await connect(connector.id, { kind: 'manual', values: {} });
          return result.kind === 'connected'
            ? 'Verbunden.'
            : result.kind === 'failed'
              ? result.message
              : '—';
        });
    }
  };

  const handleFile = async (file: File) => {
    const contents = await file.text();
    await run('Import', async () => {
      const result = await connect(connector.id, {
        kind: 'file-import',
        fileName: file.name,
        contents,
      });
      return result.kind === 'connected'
        ? `Import aus "${file.name}" abgeschlossen.`
        : result.kind === 'failed'
          ? result.message
          : '—';
    });
  };

  return (
    <GlassPanel className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {connected ? <StatusDot tone="success" label="verbunden" /> : null}
            {account?.status === 'error' || account?.status === 'expired' ? (
              <StatusDot tone="danger" label="Fehler" />
            ) : null}
            {manifest.name}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
            {manifest.description}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={STATUS_TONE[manifest.status]}>
            {CONNECTOR_STATUS_LABELS_DE[manifest.status]}
          </Badge>
          <Badge tone="outline">Phase {manifest.phase}</Badge>
        </div>
      </div>

      {manifest.limitations.length > 0 ? (
        <details className="text-[11px]">
          <summary className="cursor-pointer font-medium text-[var(--color-muted-foreground)]">
            Einschränkungen ({manifest.limitations.length})
          </summary>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-[var(--color-muted-foreground)]">
            {manifest.limitations.map((limitation) => (
              <li key={limitation}>{limitation}</li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="grid gap-2 text-[11px] sm:grid-cols-2">
        <DataFlowList title="Liest" flows={manifest.reads} />
        <DataFlowList title="Schreibt" flows={manifest.writes} />
      </div>

      {manifest.requiredScopes.length > 0 ? (
        <details className="text-[11px]">
          <summary className="cursor-pointer font-medium text-[var(--color-muted-foreground)]">
            Benötigte Berechtigungen ({manifest.requiredScopes.length})
          </summary>
          <ul className="mt-1 space-y-0.5">
            {manifest.requiredScopes.map((scope) => (
              <li key={scope.scope} className="text-[var(--color-muted-foreground)]">
                <code className="font-mono">{scope.scope}</code> — {scope.reason}
                {scope.optional ? ' (optional)' : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <dl className="grid grid-cols-2 gap-1 text-[11px] text-[var(--color-muted-foreground)]">
        <div>
          <dt className="font-medium text-[var(--color-foreground)]">Status</dt>
          <dd>{account?.status ?? 'nicht verbunden'}</dd>
        </div>
        <div>
          <dt className="font-medium text-[var(--color-foreground)]">Zuletzt synchronisiert</dt>
          <dd>{account?.lastSyncedAt ? formatRelative(account.lastSyncedAt) : 'nie'}</dd>
        </div>
      </dl>

      {account?.lastErrorMessage ? (
        <p className="rounded-lg bg-[color-mix(in_oklch,var(--color-danger)_12%,transparent)] p-2 text-[11px] text-[var(--color-danger)]">
          {account.lastErrorMessage}
        </p>
      ) : null}

      {health ? (
        <p className="rounded-lg bg-[var(--color-muted)] p-2 text-[11px]" role="status">
          {health.reachable ? '✓' : '✕'} {health.message}
          {health.rateLimitRemaining !== null
            ? ` · Rate-Limit übrig: ${health.rateLimitRemaining}`
            : ''}
        </p>
      ) : null}

      {message ? (
        <p className="rounded-lg bg-[var(--color-muted)] p-2 text-[11px]" role="status">
          {message}
        </p>
      ) : null}

      {connector.id === 'browser-extension' ? <ExtensionReceiverPanel /> : null}

      {blockedOnWeb ? (
        <p className="text-[11px] text-[var(--color-warning)]">
          Nur in der Desktop-App verfügbar (benötigt Dateisystemzugriff).
        </p>
      ) : null}
      {flagged ? (
        <p className="text-[11px] text-[var(--color-warning)]">
          Hinter dem Feature-Flag <code className="font-mono">{manifest.featureFlag}</code> — in den
          Einstellungen aktivierbar.
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {!connected ? (
          <Button
            variant="primary"
            size="sm"
            disabled={busy || blockedOnWeb}
            onClick={() => void handleConnect()}
          >
            {manifest.authenticationType === 'local-filesystem' ? <FolderOpen /> : null}
            {manifest.authenticationType === 'file-import' ? <FileUp /> : null}
            {['api-key', 'personal-access-token', 'bot-token'].includes(
              manifest.authenticationType,
            ) ? (
              <KeyRound />
            ) : null}
            {manifest.authenticationType === 'file-import' ? 'Datei importieren' : 'Verbinden'}
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run('Sync', async () => {
                  const results = await pull(connector.id);
                  const first = results[0];
                  const warnings = results.flatMap((result) => result.warnings);
                  return [
                    `${first?.itemsRead ?? 0} gelesen · ${first?.created ?? 0} neu · ${first?.updated ?? 0} aktualisiert`,
                    warnings.length > 0 ? `Hinweise: ${warnings.slice(0, 3).join('; ')}` : '',
                  ]
                    .filter(Boolean)
                    .join(' — ');
                })
              }
            >
              <RefreshCw />
              Jetzt synchronisieren
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run('Test', async () => {
                  setHealth(await testConnection(connector.id));
                  return 'Verbindung getestet.';
                })
              }
            >
              <Check />
              Verbindung testen
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDeleteDialog(true)}>
              <Trash2 />
              Trennen
            </Button>
          </>
        )}

        {manifest.setupUrl ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void platform.openExternal(manifest.setupUrl as string)}
          >
            <ExternalLink />
            Einrichtung
          </Button>
        ) : null}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = '';
        }}
      />

      {/* Token entry ---------------------------------------------------- */}
      <Dialog open={tokenDialog} onOpenChange={setTokenDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{manifest.name} verbinden</DialogTitle>
            <DialogDescription>
              Der Token wird{' '}
              {isDesktop
                ? 'im Schlüsselbund deines Betriebssystems gespeichert'
                : 'nur für diese Sitzung im Arbeitsspeicher gehalten'}{' '}
              — niemals in localStorage und niemals im Klartext auf der Festplatte.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`token-${connector.id}`}>Token</Label>
            <Input
              id={`token-${connector.id}`}
              type="password"
              value={token}
              autoComplete="off"
              onChange={(event) => setToken(event.target.value)}
              placeholder="ghp_… / API-Key"
            />
            {manifest.setupUrl ? (
              <p className="text-[11px] text-[var(--color-muted-foreground)]">
                Token erstellen:{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void platform.openExternal(manifest.setupUrl as string)}
                >
                  {manifest.setupUrl}
                </button>
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              variant="primary"
              disabled={!token.trim() || busy}
              onClick={() => {
                const value = token;
                setToken('');
                setTokenDialog(false);
                void run('Verbinden', async () => {
                  const result = await connect(connector.id, { kind: 'token', token: value });
                  if (result.kind !== 'connected') {
                    return result.kind === 'failed' ? result.message : '—';
                  }
                  const pulls = await pull(connector.id);
                  return `Verbunden. ${pulls[0]?.itemsRead ?? 0} Objekte geladen.`;
                });
              }}
            >
              Verbinden
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect ------------------------------------------------------ */}
      <Dialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{manifest.name} trennen</DialogTitle>
            <DialogDescription>
              Zugangsdaten werden in jedem Fall aus dem Secret Store gelöscht.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={deleteData} onCheckedChange={setDeleteData} />
            Auch alle von diesem Connector importierten Daten löschen
          </label>
          <DialogFooter>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                setDeleteDialog(false);
                void run('Trennen', async () => {
                  const before = await store.count(
                    'rawPayloads',
                    (row) => row.source === connector.id,
                  );
                  await disconnect(connector.id, { deleteData });
                  return deleteData
                    ? `Getrennt. Daten gelöscht (u. a. ${before} Rohdatensätze).`
                    : 'Getrennt. Daten wurden behalten.';
                });
              }}
            >
              <Trash2 />
              Trennen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </GlassPanel>
  );
}

function DataFlowList({ title, flows }: { title: string; flows: ConnectorManifest['reads'] }) {
  return (
    <div>
      <h3 className="mb-1 flex items-center gap-1 font-medium">
        <Plug className="size-3" /> {title}
      </h3>
      {flows.length === 0 ? (
        <p className="text-[var(--color-muted-foreground)]">
          {title === 'Schreibt' ? 'Nichts — ausschließlich lesend.' : 'Nichts.'}
        </p>
      ) : (
        <ul className="space-y-1">
          {flows.map((flow) => (
            <li key={flow.label} className="flex flex-wrap items-center gap-1">
              <PrivacyBadge scope={flow.privacyScope} showLabel={false} />
              <span>{flow.label}</span>
              <span className="text-[10px] text-[var(--color-muted-foreground)]">
                (
                {flow.storage === 'device-only'
                  ? 'nur Gerät'
                  : flow.storage === 'device-and-cloud'
                    ? 'Gerät + Cloud'
                    : 'nur extern'}
                {flow.requiresConfirmation ? ', Bestätigung nötig' : ''})
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
