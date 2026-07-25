import { FEATURE_FLAGS, type AiMode, type ThemeMode } from '@lifeos/schemas';
import { spendThisMonth } from '@lifeos/agents';
import { Badge, Button, GlassPanel, Input, Label, Select, StatusDot, Switch } from '@lifeos/ui';
import { Cog, Sparkles } from 'lucide-react';
import * as React from 'react';
import { configurationStatus } from '../lib/env.js';
import { useLifeOs } from '../lib/lifeos.js';
import { OPENAI_KEY_REF } from '../lib/secret-refs.js';

export function SettingsRoute() {
  const {
    settings,
    updateSettings,
    store,
    secrets,
    isDesktop,
    enableDemoMode,
    disableDemoMode,
    runSync,
    cloudAvailable,
  } = useLifeOs();
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [apiKey, setApiKey] = React.useState('');
  const config = React.useMemo(() => configurationStatus(), []);

  const toggleFlag = (flag: string) => {
    const next = settings.featureFlags.includes(flag)
      ? settings.featureFlags.filter((entry) => entry !== flag)
      : [...settings.featureFlags, flag];
    void updateSettings({ featureFlags: next });
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Cog className="size-5" />
          Einstellungen
        </h1>
      </header>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Darstellung</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="theme">Design</Label>
            <Select
              id="theme"
              value={settings.theme}
              onChange={(event) => void updateSettings({ theme: event.target.value as ThemeMode })}
            >
              <option value="system">Systemeinstellung</option>
              <option value="light">Hell</option>
              <option value="dark">Dunkel</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="weekstart">Woche beginnt am</Label>
            <Select
              id="weekstart"
              value={String(settings.weekStartsOn)}
              onChange={(event) =>
                void updateSettings({ weekStartsOn: Number(event.target.value) })
              }
            >
              <option value="1">Montag</option>
              <option value="0">Sonntag</option>
            </Select>
          </div>
        </div>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            Animationen reduzieren
            <span className="block text-[11px] text-[var(--color-muted-foreground)]">
              Systemeinstellung wird ohnehin respektiert; hiermit erzwingst du es zusätzlich.
            </span>
          </span>
          <Switch
            checked={settings.reducedMotion}
            onCheckedChange={(checked) => void updateSettings({ reducedMotion: checked })}
          />
        </label>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Konfiguration</h2>
        <ul className="space-y-2">
          {config.map((entry) => (
            <li key={entry.key} className="flex items-start gap-2 text-xs">
              <StatusDot tone={entry.configured ? 'success' : 'warning'} />
              <div>
                <p className="font-medium">{entry.label}</p>
                <p className="text-[var(--color-muted-foreground)]">{entry.hint}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          Laufzeit: {isDesktop ? 'Desktop-App (Tauri)' : 'Web / PWA'} · Speicher: {store.kind}
        </p>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">KI</h2>
        <div className="space-y-1">
          <Label htmlFor="ai-mode">Modus</Label>
          <Select
            id="ai-mode"
            value={settings.ai.mode}
            onChange={(event) =>
              void updateSettings({ ai: { ...settings.ai, mode: event.target.value as AiMode } })
            }
          >
            <option value="manual-clipboard">Kostenlos — Prompt kopieren</option>
            <option value="openai-api">OpenAI API (eigener Schlüssel, kostenpflichtig)</option>
            <option value="local-model">Lokales Modell (OpenAI-kompatibel)</option>
            <option value="off">Aus</option>
          </Select>
        </div>

        {settings.ai.mode === 'openai-api' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="ai-key">OpenAI API-Schlüssel</Label>
              <div className="flex gap-1.5">
                <Input
                  id="ai-key"
                  type="password"
                  autoComplete="off"
                  placeholder={settings.ai.apiKeyRef ? '•••••••• hinterlegt' : 'sk-…'}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!apiKey.trim() || busy}
                  onClick={() => {
                    const value = apiKey.trim();
                    setApiKey('');
                    void (async () => {
                      await secrets.set(OPENAI_KEY_REF, value, {
                        label: 'OpenAI API-Schlüssel',
                        connectorId: 'openai',
                      });
                      await updateSettings({
                        ai: { ...settings.ai, apiKeyRef: OPENAI_KEY_REF },
                      });
                      setMessage('Schlüssel gespeichert.');
                    })();
                  }}
                >
                  Speichern
                </Button>
                {settings.ai.apiKeyRef ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      void (async () => {
                        await secrets.delete(OPENAI_KEY_REF);
                        await updateSettings({ ai: { ...settings.ai, apiKeyRef: null } });
                        setMessage('Schlüssel gelöscht.');
                      })();
                    }}
                  >
                    Löschen
                  </Button>
                ) : null}
              </div>
              <p className="text-[11px] text-[var(--color-muted-foreground)]">
                {isDesktop
                  ? 'Wird im Schlüsselbund des Betriebssystems abgelegt.'
                  : 'Wird im Browser nur für diese Sitzung im Arbeitsspeicher gehalten — nach dem Neuladen ist er weg. Für dauerhafte Ablage die Desktop-App verwenden.'}
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-model">Modell</Label>
              <Input
                id="ai-model"
                value={settings.ai.model}
                onChange={(event) =>
                  void updateSettings({ ai: { ...settings.ai, model: event.target.value } })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-budget">Monatsbudget (USD)</Label>
              <Input
                id="ai-budget"
                inputMode="decimal"
                value={String(settings.ai.monthlyBudgetUsd)}
                onChange={(event) =>
                  void updateSettings({
                    ai: {
                      ...settings.ai,
                      monthlyBudgetUsd:
                        Number.parseFloat(event.target.value.replace(',', '.')) || 0,
                    },
                  })
                }
              />
            </div>
            <p className="sm:col-span-2 text-[11px] text-[var(--color-warning)]">
              Der API-Modus verursacht echte Kosten. LifeOS sendet niemals im Hintergrund: jede
              Anfrage startest du selbst, und bei erschöpftem Budget wird sie verweigert statt
              ausgeführt. Diesen Monat verbraucht: {spendThisMonth(settings.ai).toFixed(4)} USD von{' '}
              {settings.ai.monthlyBudgetUsd.toFixed(2)} USD.
            </p>
          </div>
        ) : null}

        {settings.ai.mode === 'local-model' ? (
          <div className="space-y-1">
            <Label htmlFor="ai-endpoint">Endpunkt</Label>
            <Input
              id="ai-endpoint"
              placeholder="http://localhost:11434/v1"
              value={settings.ai.localModelEndpoint ?? ''}
              onChange={(event) =>
                void updateSettings({
                  ai: { ...settings.ai, localModelEndpoint: event.target.value || null },
                })
              }
            />
          </div>
        ) : null}
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Feature-Flags</h2>
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          Experimentelle Funktionen. Standardmäßig aus.
        </p>
        <ul className="space-y-2">
          {Object.entries(FEATURE_FLAGS).map(([key, flag]) => (
            <li key={flag} className="flex items-center justify-between gap-3 text-sm">
              <span>
                {FLAG_LABELS[flag] ?? key}
                <span className="block text-[11px] text-[var(--color-muted-foreground)]">
                  {FLAG_DESCRIPTIONS[flag] ?? ''}
                </span>
              </span>
              <Switch
                aria-label={FLAG_LABELS[flag] ?? key}
                checked={settings.featureFlags.includes(flag)}
                onCheckedChange={() => toggleFlag(flag)}
              />
            </li>
          ))}
        </ul>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Demo-Modus</h2>
        <p className="text-xs text-[var(--color-muted-foreground)]">
          Erzeugt vollständig gekennzeichnete Beispieldaten (Quelle „demo“), damit alle Ansichten
          ohne echte Verbindung ausprobiert werden können. Entfernen löscht ausschließlich die
          Demo-Datensätze.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {settings.demoMode ? <Badge tone="warning">aktiv</Badge> : null}
          <Button
            variant={settings.demoMode ? 'outline' : 'primary'}
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void (settings.demoMode ? disableDemoMode() : enableDemoMode()).finally(() =>
                setBusy(false),
              );
            }}
          >
            <Sparkles />
            {settings.demoMode ? 'Demo-Daten entfernen' : 'Demo-Daten laden'}
          </Button>
        </div>
      </GlassPanel>

      {cloudAvailable ? (
        <GlassPanel className="space-y-2 p-4">
          <h2 className="text-sm font-semibold">Synchronisation</h2>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void runSync()
                .then((report) =>
                  setMessage(
                    `Sync: ${report.pushed} gesendet, ${report.pulled} empfangen, ${report.conflicts} Konflikte, ${report.errors} Fehler.`,
                  ),
                )
                .finally(() => setBusy(false));
            }}
          >
            Jetzt synchronisieren
          </Button>
          {message ? (
            <p className="rounded-lg bg-[var(--color-muted)] p-2 text-xs" role="status">
              {message}
            </p>
          ) : null}
        </GlassPanel>
      ) : null}
    </div>
  );
}

const FLAG_LABELS: Record<string, string> = {
  'yazio-experimental': 'Yazio: experimenteller Adapter',
  'semantic-search': 'Ähnlichkeitssuche (Vektoren)',
  'ai-api-mode': 'KI-API-Modus',
};

const FLAG_DESCRIPTIONS: Record<string, string> = {
  'yazio-experimental':
    'Instabil und ohne offizielle API. Das Yazio-Passwort wird niemals gespeichert; die App funktioniert vollständig ohne diesen Adapter.',
  'semantic-search':
    'Ergänzt die Stichwortsuche um Vektor-Ähnlichkeit. Der lokale Modus ist kostenlos und offline, findet aber nur ähnliche Schreibweisen — keine Bedeutung. Ein API-Modus mit echten Embeddings wäre kostenpflichtig.',
  'ai-api-mode': 'Blendet den kostenpflichtigen OpenAI-Connector in den Integrationen ein.',
};
