import {
  COLLECTION_LABELS_DE,
  COLLECTION_NAMES,
  DEFAULT_SYNC_RULES,
  type CollectionName,
} from '@lifeos/core';
import { exportData, exportToJsonBlob } from '@lifeos/sync';
import {
  Badge,
  Button,
  GlassPanel,
  PrivacyBadge,
  PrivacyLegend,
  StatusDot,
  Switch,
} from '@lifeos/ui';
import { Download, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import * as React from 'react';
import { formatRelative } from '../lib/format.js';
import { useCollection } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Privacy Center.
 *
 * The single screen that answers "where is my data?". It renders the sync
 * rules directly from `DEFAULT_SYNC_RULES`, so what is displayed is literally
 * what the sync engine enforces — the two cannot drift.
 */
export function PrivacyRoute() {
  const { store, settings, updateSettings, cloudAvailable, secrets, isDesktop } = useLifeOs();
  const auditLogs = useCollection('auditLogs', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 50,
  });
  const [counts, setCounts] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [secretCount, setSecretCount] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, number> = {};
      for (const collection of COLLECTION_NAMES) {
        next[collection] = await store.count(collection);
      }
      const stored = await secrets.list().catch(() => []);
      if (!cancelled) {
        setCounts(next);
        setSecretCount(stored.length);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [secrets, store]);

  const locked = COLLECTION_NAMES.filter((name) => DEFAULT_SYNC_RULES[name].locked);
  const syncable = COLLECTION_NAMES.filter((name) => !DEFAULT_SYNC_RULES[name].locked);

  const download = async (redact: boolean) => {
    setBusy(true);
    try {
      const bundle = await exportData(store, { redact, includeRawPayloads: false });
      const url = URL.createObjectURL(exportToJsonBlob(bundle));
      const link = document.createElement('a');
      link.href = url;
      link.download = `lifeos-export-${new Date().toISOString().slice(0, 10)}${redact ? '-redigiert' : ''}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage(
        `Export erstellt: ${Object.values(bundle.counts).reduce((a, b) => a + b, 0)} Datensätze.`,
      );
    } finally {
      setBusy(false);
    }
  };

  const deleteEverything = async () => {
    if (
      !window.confirm(
        'Wirklich ALLE lokalen Daten löschen? Das kann nicht rückgängig gemacht werden.',
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      for (const collection of COLLECTION_NAMES) await store.clear(collection);
      setMessage('Alle lokalen Daten wurden gelöscht.');
      setCounts(Object.fromEntries(COLLECTION_NAMES.map((name) => [name, 0])));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ShieldCheck className="size-5" />
          Datenschutz-Center
        </h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Was liegt wo, was verlässt dieses Gerät — und was ist grundsätzlich gesperrt.
        </p>
      </header>

      <GlassPanel className="p-4">
        <h2 className="mb-3 text-sm font-semibold">Legende</h2>
        <PrivacyLegend />
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Cloud-Synchronisation</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Cloud-Sync aktivieren
            <span className="block text-[11px] text-[var(--color-muted-foreground)]">
              {cloudAvailable
                ? 'Überträgt ausschließlich die unten freigegebenen, normalisierten Datensätze.'
                : 'Kein Supabase-Projekt konfiguriert — Sync ist nicht verfügbar.'}
            </span>
          </span>
          <Switch
            checked={settings.privacy.cloudSyncEnabled}
            disabled={!cloudAvailable}
            onCheckedChange={(checked) =>
              void updateSettings({ privacy: { ...settings.privacy, cloudSyncEnabled: checked } })
            }
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Vor Sync sensibler Daten nachfragen
            <span className="block text-[11px] text-[var(--color-muted-foreground)]">
              Zusätzliche Rückfrage, bevor als sensibel eingestufte Datensätze das Gerät verlassen.
            </span>
          </span>
          <Switch
            checked={settings.privacy.confirmSensitiveSync}
            onCheckedChange={(checked) =>
              void updateSettings({
                privacy: { ...settings.privacy, confirmSensitiveSync: checked },
              })
            }
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Telemetrie
            <span className="block text-[11px] text-[var(--color-muted-foreground)]">
              Standardmäßig aus. LifeOS enthält keine versteckten Analytics.
            </span>
          </span>
          <Switch
            checked={settings.privacy.telemetryEnabled}
            onCheckedChange={(checked) =>
              void updateSettings({ privacy: { ...settings.privacy, telemetryEnabled: checked } })
            }
          />
        </label>
      </GlassPanel>

      <GlassPanel className="p-4">
        <h2 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
          <Lock className="size-4" />
          Dauerhaft nur lokal ({locked.length})
        </h2>
        <p className="mb-3 text-[11px] text-[var(--color-muted-foreground)]">
          Diese Datentypen können nicht synchronisiert werden — unabhängig von jeder Einstellung.
          Für sie existiert in der Cloud-Datenbank nicht einmal eine Tabelle.
        </p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {locked.map((name) => (
            <li key={name} className="flex items-center gap-2 text-xs">
              <StatusDot tone="success" />
              <span className="font-medium">{COLLECTION_LABELS_DE[name]}</span>
              <span className="text-[var(--color-muted-foreground)]">
                {counts[name] ?? 0} Datensätze
              </span>
            </li>
          ))}
        </ul>
      </GlassPanel>

      <GlassPanel className="p-4">
        <h2 className="mb-3 text-sm font-semibold">Synchronisierbare Datentypen</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--color-border)] text-[11px] text-[var(--color-muted-foreground)]">
                <th className="py-1.5 pr-3 font-medium">Datentyp</th>
                <th className="py-1.5 pr-3 font-medium">Datensätze</th>
                <th className="py-1.5 pr-3 font-medium">Status</th>
                <th className="py-1.5 font-medium">Entfernte Felder</th>
              </tr>
            </thead>
            <tbody>
              {syncable.map((name) => {
                const rule = DEFAULT_SYNC_RULES[name];
                return (
                  <tr key={name} className="border-b border-[var(--color-border)]/60">
                    <td className="py-1.5 pr-3">
                      <span className="font-medium">{COLLECTION_LABELS_DE[name]}</span>
                      <span className="block text-[10px] text-[var(--color-muted-foreground)]">
                        {rule.reason}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 tabular-nums">{counts[name] ?? 0}</td>
                    <td className="py-1.5 pr-3">
                      <PrivacyBadge
                        scope={
                          rule.cloudSyncEnabled && settings.privacy.cloudSyncEnabled
                            ? 'cloud-synced'
                            : 'local-only'
                        }
                      />
                    </td>
                    <td className="py-1.5 text-[10px] text-[var(--color-muted-foreground)]">
                      {rule.redactedFields.length > 0 ? rule.redactedFields.join(', ') : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Zugangsdaten</h2>
        <p className="text-xs text-[var(--color-muted-foreground)]">
          {secretCount} gespeicherte(r) Schlüssel ·{' '}
          {isDesktop
            ? 'Ablage im Schlüsselbund des Betriebssystems.'
            : 'In der Web-App nur im Arbeitsspeicher dieser Sitzung — niemals in localStorage.'}
        </p>
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          LifeOS speichert grundsätzlich keine Passwörter externer Dienste, sondern ausschließlich
          widerrufbare Tokens.
        </p>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Export & Löschung</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void download(false)}>
            <Download />
            Vollständiger Export (JSON)
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void download(true)}>
            <Download />
            Redigierter Export
          </Button>
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => void deleteEverything()}
          >
            <Trash2 />
            Alle lokalen Daten löschen
          </Button>
        </div>
        {message ? (
          <p className="rounded-lg bg-[var(--color-muted)] p-2 text-xs" role="status">
            {message}
          </p>
        ) : null}
      </GlassPanel>

      <GlassPanel className="p-4">
        <h2 className="mb-2 text-sm font-semibold">Audit-Log</h2>
        {(auditLogs.data ?? []).length === 0 ? (
          <p className="text-xs text-[var(--color-muted-foreground)]">
            Noch keine protokollierten Aktionen.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {(auditLogs.data ?? []).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                <StatusDot
                  tone={
                    entry.outcome === 'success'
                      ? 'success'
                      : entry.outcome === 'denied'
                        ? 'warning'
                        : entry.outcome === 'failed'
                          ? 'danger'
                          : 'neutral'
                  }
                />
                <span className="font-medium">{entry.actor}</span>
                <Badge tone="outline">{entry.action}</Badge>
                <span className="truncate text-[var(--color-muted-foreground)]">
                  {entry.summary}
                </span>
                {entry.requiredConfirmation ? (
                  <Badge tone={entry.confirmedByUser ? 'success' : 'warning'}>
                    {entry.confirmedByUser ? 'bestätigt' : 'nicht bestätigt'}
                  </Badge>
                ) : null}
                <span className="ml-auto text-[var(--color-muted-foreground)]">
                  {formatRelative(entry.occurredAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </GlassPanel>
    </div>
  );
}

export type { CollectionName };
