import type { WidgetConfig, WidgetId } from '@lifeos/schemas';
import {
  moveWidget,
  reconcileWidgetLayout,
  setWidgetSize,
  setWidgetVisibility,
} from '@lifeos/core';
import { Badge, Button, GlassPanel } from '@lifeos/ui';
import { LayoutGrid, RotateCcw, Sparkles } from 'lucide-react';
import * as React from 'react';
import { WidgetBody, WidgetFrame, useDashboardData } from '../components/widgets.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * "Heute" — the dashboard.
 *
 * Widgets are user-arranged: reorder by drag or by the arrow buttons (both
 * matter — drag alone is not keyboard-operable), resize, hide, and filter by
 * source. The layout lives in settings, so it survives restarts and syncs
 * with the rest of the preferences.
 */
export function TodayRoute() {
  const { settings, updateSettings, connectorAccounts, enableDemoMode } = useLifeOs();
  const data = useDashboardData();
  const [editing, setEditing] = React.useState(false);
  const dragged = React.useRef<WidgetId | null>(null);

  const layout = React.useMemo(() => reconcileWidgetLayout(settings.widgets), [settings.widgets]);
  const visible = layout.filter((widget) => widget.visible).sort((a, b) => a.order - b.order);
  const hidden = layout.filter((widget) => !widget.visible);

  const connectedSources = React.useMemo(
    () =>
      connectorAccounts
        .filter((account) => account.status === 'connected')
        .map((account) => account.connectorId),
    [connectorAccounts],
  );

  const persist = (next: WidgetConfig[]) => void updateSettings({ widgets: next });

  const hasAnyData =
    (data.tasks?.length ?? 0) > 0 ||
    (data.calendarEvents?.length ?? 0) > 0 ||
    (data.metrics?.length ?? 0) > 0 ||
    (data.documents?.length ?? 0) > 0;

  const today = new Date().toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Heute</h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">{today}</p>
        </div>
        <div className="flex items-center gap-2">
          {settings.demoMode ? <Badge tone="warning">Demo-Daten</Badge> : null}
          <Button
            variant={editing ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setEditing((value) => !value)}
          >
            <LayoutGrid />
            {editing ? 'Fertig' : 'Anpassen'}
          </Button>
        </div>
      </header>

      {!hasAnyData ? (
        <GlassPanel className="p-6">
          <div className="flex flex-col items-start gap-3">
            <h2 className="text-base font-semibold">Noch keine Daten</h2>
            <p className="max-w-2xl text-sm text-[var(--color-muted-foreground)]">
              LifeOS ist leer, weil noch nichts verbunden ist. Du kannst mit Demo-Daten alle
              Funktionen ausprobieren — sie sind eindeutig als Demo gekennzeichnet und lassen sich
              jederzeit rückstandslos entfernen. Oder du verbindest direkt eine echte Quelle.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => void enableDemoMode()}>
                <Sparkles />
                Demo-Daten laden
              </Button>
              <Button asChild variant="outline" size="sm">
                <a href="/integrations">Integrationen öffnen</a>
              </Button>
            </div>
          </div>
        </GlassPanel>
      ) : null}

      {editing ? (
        <GlassPanel className="flex flex-wrap items-center gap-2 p-3 text-xs">
          <span className="text-[var(--color-muted-foreground)]">
            Widgets verschieben (ziehen oder Pfeiltasten), Größe ändern, ein- und ausblenden.
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => persist(reconcileWidgetLayout([]))}
          >
            <RotateCcw />
            Zurücksetzen
          </Button>
        </GlassPanel>
      ) : null}

      <div className="grid grid-cols-12 gap-3">
        {visible.map((widget, index) => (
          <WidgetFrame
            key={widget.id}
            config={widget}
            editing={editing}
            connectedSources={connectedSources}
            demoMode={settings.demoMode}
            onMove={(direction) => persist(moveWidget(layout, widget.id, index + direction))}
            onToggleVisible={() => persist(setWidgetVisibility(layout, widget.id, false))}
            onResize={(size) => persist(setWidgetSize(layout, widget.id, size))}
            onDragStart={() => {
              dragged.current = widget.id;
            }}
            onDrop={() => {
              if (dragged.current && dragged.current !== widget.id) {
                persist(moveWidget(layout, dragged.current, index));
              }
              dragged.current = null;
            }}
          >
            <WidgetBody id={widget.id} data={data} />
          </WidgetFrame>
        ))}
      </div>

      {editing && hidden.length > 0 ? (
        <GlassPanel className="p-4">
          <h2 className="mb-2 text-sm font-semibold">Ausgeblendete Widgets</h2>
          <div className="flex flex-wrap gap-2">
            {hidden.map((widget) => (
              <Button
                key={widget.id}
                variant="outline"
                size="sm"
                onClick={() => persist(setWidgetVisibility(layout, widget.id, true))}
              >
                {widget.id}
              </Button>
            ))}
          </div>
        </GlassPanel>
      ) : null}
    </div>
  );
}
