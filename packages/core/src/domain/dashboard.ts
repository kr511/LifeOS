import type { WidgetConfig, WidgetDescriptor, WidgetId } from '@lifeos/schemas';

/**
 * Widget catalogue.
 *
 * Each descriptor states which connectors feed the widget and what privacy
 * class its data has, so the dashboard can render an honest badge and an
 * honest empty state ("Steam nicht verbunden") instead of a zero.
 */
export const WIDGET_DESCRIPTORS: WidgetDescriptor[] = [
  {
    id: 'today-agenda',
    title: 'Heutige Termine',
    description: 'Termine des Tages mit freien Zeitfenstern und Konflikten.',
    defaultSize: 'lg',
    privacyScope: 'cloud-synced',
    sources: ['google-calendar'],
    category: 'planning',
  },
  {
    id: 'top-priority',
    title: 'Wichtigste Priorität',
    description: 'Die eine Aufgabe, die heute zuerst zählt — mit Begründung.',
    defaultSize: 'md',
    privacyScope: 'cloud-synced',
    sources: ['lifeos'],
    category: 'planning',
  },
  {
    id: 'open-tasks',
    title: 'Offene Aufgaben',
    description: 'Überfällig, heute fällig und demnächst.',
    defaultSize: 'md',
    privacyScope: 'cloud-synced',
    sources: ['lifeos'],
    category: 'planning',
  },
  {
    id: 'nutrition',
    title: 'Ernährung',
    description: 'Kalorien, Protein, Kohlenhydrate und Fett des Tages.',
    defaultSize: 'md',
    privacyScope: 'local-only',
    sources: ['yazio', 'lifeos'],
    category: 'health',
  },
  {
    id: 'body',
    title: 'Körper',
    description: 'Gewicht und Schlafdauer.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['yazio', 'lifeos'],
    category: 'health',
  },
  {
    id: 'activity',
    title: 'Aktivität',
    description: 'Schritte und Aktivitätskalorien.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['yazio', 'lifeos'],
    category: 'health',
  },
  {
    id: 'training',
    title: 'Training',
    description: 'Trainingseinheiten der letzten Tage.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['lifeos'],
    category: 'health',
  },
  {
    id: 'finance',
    title: 'Einnahmen & Ausgaben',
    description: 'Monatlicher Saldo aus importierten Transaktionen.',
    defaultSize: 'md',
    privacyScope: 'sensitive',
    sources: ['paypal'],
    category: 'finance',
  },
  {
    id: 'github-activity',
    title: 'GitHub-Aktivität',
    description: 'Commits, Pull Requests und offene Reviews.',
    defaultSize: 'md',
    privacyScope: 'cloud-synced',
    sources: ['github'],
    category: 'development',
  },
  {
    id: 'deployments',
    title: 'Deployments',
    description: 'Letzte Deployments und Build-Status.',
    defaultSize: 'md',
    privacyScope: 'cloud-synced',
    sources: ['vercel'],
    category: 'development',
  },
  {
    id: 'learning-time',
    title: 'Lernzeit',
    description: 'Erfasste Lernminuten pro Tag.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['lifeos'],
    category: 'planning',
  },
  {
    id: 'browser-time',
    title: 'Browserzeit',
    description: 'Bildschirmzeit im Browser nach Domain.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['browser-extension'],
    category: 'media',
  },
  {
    id: 'media-consumption',
    title: 'Medienkonsum',
    description: 'Musik, Videos und Serien der letzten Tage.',
    defaultSize: 'md',
    privacyScope: 'local-only',
    sources: ['spotify', 'youtube', 'netflix'],
    category: 'media',
  },
  {
    id: 'gaming-time',
    title: 'Steam-Spielzeit',
    description: 'Zuletzt gespielte Titel und Spielzeit.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: ['steam'],
    category: 'media',
  },
  {
    id: 'recent-notes',
    title: 'Neue Second-Brain-Notizen',
    description: 'Zuletzt geänderte Notizen aus dem Vault.',
    defaultSize: 'md',
    privacyScope: 'local-only',
    sources: ['obsidian', 'local-files'],
    category: 'planning',
  },
  {
    id: 'habits',
    title: 'Gewohnheiten',
    description: 'Heutiger Stand deiner Gewohnheiten.',
    defaultSize: 'sm',
    privacyScope: 'cloud-synced',
    sources: ['lifeos'],
    category: 'planning',
  },
  {
    id: 'goals',
    title: 'Ziele',
    description: 'Fortschritt der laufenden Ziele.',
    defaultSize: 'sm',
    privacyScope: 'cloud-synced',
    sources: ['lifeos'],
    category: 'planning',
  },
  {
    id: 'correlations',
    title: 'Zusammenhänge',
    description:
      'Auffällige Korrelationen zwischen Kennzahlen der letzten 90 Tage. Beschreibt Zusammenhänge, keine Ursachen.',
    defaultSize: 'md',
    privacyScope: 'local-only',
    sources: ['lifeos'],
    category: 'health',
  },
  {
    id: 'connector-errors',
    title: 'Connector-Fehler',
    description: 'Verbindungen mit Fehlern oder abgelaufener Anmeldung.',
    defaultSize: 'md',
    privacyScope: 'local-only',
    sources: [],
    category: 'system',
  },
  {
    id: 'sync-status',
    title: 'Sync-Status',
    description: 'Ausstehende Änderungen, Konflikte und letzter Abgleich.',
    defaultSize: 'sm',
    privacyScope: 'local-only',
    sources: [],
    category: 'system',
  },
  {
    id: 'ai-daily-summary',
    title: 'KI-Tageszusammenfassung',
    description: 'Regelbasierte Zusammenfassung; KI nur auf ausdrückliche Anfrage.',
    defaultSize: 'lg',
    privacyScope: 'local-only',
    sources: ['lifeos'],
    category: 'system',
  },
];

export const WIDGET_MAP: Record<WidgetId, WidgetDescriptor> = Object.fromEntries(
  WIDGET_DESCRIPTORS.map((descriptor) => [descriptor.id, descriptor]),
) as Record<WidgetId, WidgetDescriptor>;

/** Sensible first-run layout: planning first, then health, then systems. */
export const DEFAULT_WIDGET_ORDER: WidgetId[] = [
  'today-agenda',
  'top-priority',
  'open-tasks',
  'nutrition',
  'body',
  'activity',
  'github-activity',
  'recent-notes',
  'habits',
  'sync-status',
  'connector-errors',
  'ai-daily-summary',
];

export function defaultWidgetLayout(): WidgetConfig[] {
  return WIDGET_DESCRIPTORS.map((descriptor) => {
    const order = DEFAULT_WIDGET_ORDER.indexOf(descriptor.id);
    return {
      id: descriptor.id,
      visible: order !== -1,
      order: order === -1 ? 100 + WIDGET_DESCRIPTORS.indexOf(descriptor) : order,
      size: descriptor.defaultSize,
      sourceFilter: [],
      settings: {},
    };
  });
}

/** Merge a stored layout with the catalogue so new widgets appear on upgrade. */
export function reconcileWidgetLayout(stored: WidgetConfig[]): WidgetConfig[] {
  const byId = new Map(stored.map((config) => [config.id, config]));
  const merged = defaultWidgetLayout().map((fallback) => byId.get(fallback.id) ?? fallback);
  return merged.sort((a, b) => a.order - b.order);
}

export function moveWidget(
  layout: WidgetConfig[],
  id: WidgetId,
  targetIndex: number,
): WidgetConfig[] {
  const visible = layout.filter((config) => config.visible).sort((a, b) => a.order - b.order);
  const hidden = layout.filter((config) => !config.visible);
  const currentIndex = visible.findIndex((config) => config.id === id);
  if (currentIndex === -1) return layout;

  const [moved] = visible.splice(currentIndex, 1);
  if (!moved) return layout;
  const bounded = Math.max(0, Math.min(targetIndex, visible.length));
  visible.splice(bounded, 0, moved);

  return [
    ...visible.map((config, index) => ({ ...config, order: index })),
    ...hidden.map((config, index) => ({ ...config, order: visible.length + index })),
  ];
}

export function setWidgetVisibility(
  layout: WidgetConfig[],
  id: WidgetId,
  visible: boolean,
): WidgetConfig[] {
  return layout.map((config) => (config.id === id ? { ...config, visible } : config));
}

export function setWidgetSize(
  layout: WidgetConfig[],
  id: WidgetId,
  size: WidgetConfig['size'],
): WidgetConfig[] {
  return layout.map((config) => (config.id === id ? { ...config, size } : config));
}

export function setWidgetSourceFilter(
  layout: WidgetConfig[],
  id: WidgetId,
  sourceFilter: string[],
): WidgetConfig[] {
  return layout.map((config) => (config.id === id ? { ...config, sourceFilter } : config));
}

/** Widgets whose feeding connectors are all missing — shown as "nicht verbunden". */
export function widgetsWithoutData(layout: WidgetConfig[], connectedSources: string[]): WidgetId[] {
  return layout
    .filter((config) => config.visible)
    .filter((config) => {
      const sources = WIDGET_MAP[config.id]?.sources ?? [];
      if (sources.length === 0) return false;
      return !sources.some((source) => source === 'lifeos' || connectedSources.includes(source));
    })
    .map((config) => config.id);
}
