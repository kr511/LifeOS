import type { ConnectorCategory, ConnectorManifest, ConnectorStatus } from '@lifeos/schemas';
import type { Connector } from './types.js';

/**
 * Connector registry.
 *
 * A single place that knows which integrations exist, what state they are in
 * and which of them are gated behind a feature flag. The Integrations page
 * renders straight from this, so a connector that is not registered simply
 * does not appear — no dead UI.
 */
export class ConnectorRegistry {
  private readonly connectors = new Map<string, Connector>();

  register(connector: Connector): this {
    if (this.connectors.has(connector.id)) {
      throw new Error(`Connector "${connector.id}" ist bereits registriert`);
    }
    this.connectors.set(connector.id, connector);
    return this;
  }

  registerAll(connectors: Connector[]): this {
    for (const connector of connectors) this.register(connector);
    return this;
  }

  get(id: string): Connector | null {
    return this.connectors.get(id) ?? null;
  }

  require(id: string): Connector {
    const connector = this.get(id);
    if (!connector) throw new Error(`Unbekannter Connector "${id}"`);
    return connector;
  }

  has(id: string): boolean {
    return this.connectors.has(id);
  }

  list(options: { featureFlags?: string[]; includeHidden?: boolean } = {}): Connector[] {
    const flags = new Set(options.featureFlags ?? []);
    return [...this.connectors.values()]
      .filter((connector) => {
        const flag = connector.manifest.featureFlag;
        return options.includeHidden || !flag || flags.has(flag);
      })
      .sort(
        (a, b) =>
          a.manifest.phase - b.manifest.phase ||
          STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
          a.name.localeCompare(b.name),
      );
  }

  manifests(options?: { featureFlags?: string[] }): ConnectorManifest[] {
    return this.list(options).map((connector) => connector.manifest);
  }

  byCategory(category: ConnectorCategory, options?: { featureFlags?: string[] }): Connector[] {
    return this.list(options).filter((connector) => connector.category === category);
  }

  byStatus(status: ConnectorStatus, options?: { featureFlags?: string[] }): Connector[] {
    return this.list(options).filter((connector) => connector.status === status);
  }

  byPhase(phase: number, options?: { featureFlags?: string[] }): Connector[] {
    return this.list(options).filter((connector) => connector.manifest.phase === phase);
  }
}

const STATUS_ORDER: ConnectorStatus[] = [
  'official',
  'beta',
  'experimental',
  'import-only',
  'manual',
  'unavailable',
];

export const CONNECTOR_STATUS_LABELS_DE: Record<ConnectorStatus, string> = {
  official: 'Offiziell',
  beta: 'Beta',
  experimental: 'Experimentell',
  'import-only': 'Nur Import',
  manual: 'Manuell',
  unavailable: 'Nicht verfügbar',
};

export const CONNECTOR_CATEGORY_LABELS_DE: Record<ConnectorCategory, string> = {
  knowledge: 'Wissen',
  calendar: 'Kalender',
  communication: 'Kommunikation',
  development: 'Entwicklung',
  infrastructure: 'Infrastruktur',
  health: 'Gesundheit',
  finance: 'Finanzen',
  media: 'Medien',
  gaming: 'Gaming',
  browser: 'Browser',
  files: 'Dateien',
  ai: 'KI',
};
