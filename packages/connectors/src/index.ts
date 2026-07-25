import { GitHubConnector } from './connectors/github.js';
import { GoogleCalendarConnector, type GoogleOAuthConfig } from './connectors/google-calendar.js';
import { LocalFilesConnector } from './connectors/local-files.js';
import { ObsidianConnector } from './connectors/obsidian/index.js';
import { NetflixConnector, PayPalConnector, YazioConnector } from './connectors/imports.js';
import { createPlannedConnectors } from './connectors/planned.js';
import { ConnectorRegistry } from './sdk/registry.js';

export * from './sdk/types.js';
export * from './sdk/base.js';
export * from './sdk/http.js';
export * from './sdk/registry.js';

export * from './import/csv.js';

export * from './connectors/obsidian/markdown.js';
export * from './connectors/obsidian/index.js';
export * from './connectors/local-files.js';
export * from './connectors/github.js';
export * from './connectors/google-calendar.js';
export * from './connectors/imports.js';
export * from './connectors/planned.js';

export interface RegistryOptions {
  google?: GoogleOAuthConfig;
}

/**
 * The registry the app uses.
 *
 * Phase 1 connectors are fully implemented; the rest are registered as
 * planned connectors so their cards, manifests and limitations are visible
 * and honest from day one.
 */
export function createConnectorRegistry(options: RegistryOptions = {}): ConnectorRegistry {
  const registry = new ConnectorRegistry();
  registry.registerAll([
    new ObsidianConnector(),
    new LocalFilesConnector(),
    new GitHubConnector(),
    new GoogleCalendarConnector(
      options.google ?? { clientId: '', redirectUri: '', tokenExchangeUrl: null },
    ),
    new PayPalConnector(),
    new NetflixConnector(),
    new YazioConnector(),
    ...createPlannedConnectors(),
  ]);
  return registry;
}
