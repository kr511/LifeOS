import type { Automation } from '@lifeos/schemas';
import { AutomationEngine, isDue } from '@lifeos/agents';
import { Badge, Button, GlassPanel, StatusDot, Switch } from '@lifeos/ui';
import { Play, Zap } from 'lucide-react';
import * as React from 'react';
import { formatRelative } from '../lib/format.js';
import { useCollection, useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Automations.
 *
 * All rule-based, all disabled by default. An automation whose actions reach
 * outside LifeOS is marked as needing confirmation, and any AI-driven rule
 * cannot be switched on before it has been explicitly approved.
 */
export function AutomationsRoute() {
  const { store, push, refreshSearch } = useLifeOs();
  const invalidate = useInvalidate();
  const automations = useCollection('automations', { limit: 100 });
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const engine = React.useMemo(
    () =>
      new AutomationEngine({
        store,
        runConnectorAction: async (connectorId, action, payload) => {
          if (connectorId !== 'obsidian') return false;
          const result = await push(connectorId, { type: action, payload });
          return result.ok;
        },
        notify: (title, body) => setMessage(`${title}: ${body}`),
      }),
    [push, store],
  );

  const toggle = async (automation: Automation, enabled: boolean) => {
    await store.put('automations', { ...automation, enabled, updatedAt: new Date().toISOString() });
    invalidate('automations');
  };

  const approveAi = async (automation: Automation) => {
    await store.put('automations', {
      ...automation,
      aiApproved: true,
      updatedAt: new Date().toISOString(),
    });
    invalidate('automations');
  };

  const runNow = async (automation: Automation) => {
    setBusy(true);
    try {
      const result = await engine.run(automation);
      setMessage(`${automation.name}: ${result.message}`);
      invalidate('automations', 'summaries', 'tasks');
      await refreshSearch();
    } finally {
      setBusy(false);
    }
  };

  const list = automations.data ?? [];

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Zap className="size-5" />
          Automatisierungen
        </h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Regelbasiert, ohne KI und ohne Netzwerkzugriff. Standardmäßig sind alle deaktiviert.
        </p>
      </header>

      {message ? (
        <GlassPanel intensity="subtle" className="p-3 text-xs" role="status">
          {message}
        </GlassPanel>
      ) : null}

      <ul className="space-y-2">
        {list.map((automation) => (
          <li key={automation.id}>
            <GlassPanel className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <StatusDot tone={automation.enabled ? 'success' : 'neutral'} />
                    {automation.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
                    {automation.description}
                  </p>
                </div>
                <Switch
                  checked={automation.enabled}
                  disabled={automation.requiresAi && !automation.aiApproved}
                  onCheckedChange={(checked) => void toggle(automation, checked)}
                  aria-label={`${automation.name} aktivieren`}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Badge tone="outline">{describeTrigger(automation)}</Badge>
                {automation.actions.map((action) => (
                  <Badge key={action.kind} tone="outline">
                    {action.kind}
                  </Badge>
                ))}
                {automation.requiresConfirmation ? (
                  <Badge tone="warning">Bestätigung nötig</Badge>
                ) : null}
                {automation.requiresAi ? (
                  <Badge tone={automation.aiApproved ? 'success' : 'danger'}>
                    {automation.aiApproved ? 'KI freigegeben' : 'KI-Freigabe fehlt'}
                  </Badge>
                ) : null}
                {automation.enabled && isDue(automation.trigger, automation.lastRunAt) ? (
                  <Badge tone="primary">fällig</Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void runNow(automation)}
                >
                  <Play />
                  Jetzt ausführen
                </Button>
                {automation.requiresAi && !automation.aiApproved ? (
                  <Button variant="ghost" size="sm" onClick={() => void approveAi(automation)}>
                    KI-Nutzung freigeben
                  </Button>
                ) : null}
                <span className="text-[11px] text-[var(--color-muted-foreground)]">
                  {automation.lastRunAt
                    ? `Zuletzt ${formatRelative(automation.lastRunAt)} · ${automation.lastRunStatus ?? '—'}`
                    : 'Noch nie ausgeführt'}
                  {automation.runCount > 0 ? ` · ${automation.runCount}×` : ''}
                </span>
              </div>

              {automation.lastRunMessage ? (
                <p className="rounded-lg bg-[var(--color-muted)] p-2 text-[11px]">
                  {automation.lastRunMessage}
                </p>
              ) : null}
            </GlassPanel>
          </li>
        ))}
      </ul>
    </div>
  );
}

function describeTrigger(automation: Automation): string {
  const trigger = automation.trigger;
  switch (trigger.kind) {
    case 'schedule': {
      const days = trigger.days.length === 7 ? 'täglich' : `an ${trigger.days.length} Tagen`;
      return `${days} um ${trigger.time}`;
    }
    case 'interval':
      return `alle ${trigger.everyMinutes} Minuten`;
    case 'event':
      return `bei Ereignis "${trigger.eventName}"`;
    case 'manual':
      return 'manuell';
  }
}
