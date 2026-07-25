import { BrowserExtensionConnector } from './connectors/browser.js';
import { GitHubConnector } from './connectors/github.js';
import { GmailConnector } from './connectors/gmail.js';
import { GoogleCalendarConnector, type GoogleOAuthConfig } from './connectors/google-calendar.js';
import { SupabaseConnector, VercelConnector } from './connectors/infrastructure.js';
import { LocalFilesConnector } from './connectors/local-files.js';
import { ObsidianConnector } from './connectors/obsidian/index.js';
import { NetflixConnector, PayPalConnector, YazioConnector } from './connectors/imports.js';
import { SpotifyConnector, YouTubeConnector } from './connectors/media.js';
import { DiscordConnector, TelegramConnector } from './connectors/messaging.js';
import { SteamConnector } from './connectors/steam.js';
import { createPlannedConnectors } from './connectors/planned.js';
import { ConnectorRegistry } from './sdk/registry.js';

export * from './sdk/types.js';
export * from './sdk/base.js';
export * from './sdk/http.js';
export * from './sdk/oauth.js';
export * from './sdk/registry.js';

export * from './import/csv.js';

export * from './connectors/obsidian/markdown.js';
export * from './connectors/obsidian/index.js';
export * from './connectors/local-files.js';
export * from './connectors/github.js';
export * from './connectors/google-calendar.js';
export * from './connectors/gmail.js';
export * from './connectors/infrastructure.js';
export * from './connectors/messaging.js';
export * from './connectors/media.js';
export * from './connectors/steam.js';
export * from './connectors/browser.js';
export * from './connectors/imports.js';
export * from './connectors/planned.js';

export interface RegistryOptions {
  google?: GoogleOAuthConfig;
  spotify?: { clientId: string; redirectUri: string };
}

/**
 * The registry the app uses.
 *
 * Phases 1 to 3 are implemented against the real APIs. The only entry that is
 * still a declared contract rather than an implementation is OpenAI, which is
 * Phase 4 and is reached through the AI provider abstraction in
 * `@lifeos/agents` rather than through a connector pull.
 */
export function createConnectorRegistry(options: RegistryOptions = {}): ConnectorRegistry {
  const google = options.google ?? { clientId: '', redirectUri: '', tokenExchangeUrl: null };
  const spotify = options.spotify ?? { clientId: '', redirectUri: '' };

  const registry = new ConnectorRegistry();
  registry.registerAll([
    // Phase 1
    new ObsidianConnector(),
    new LocalFilesConnector(),
    new GitHubConnector(),
    new GoogleCalendarConnector(google),
    // Phase 2
    new GmailConnector({
      clientId: google.clientId,
      redirectUri: google.redirectUri,
      tokenExchangeUrl: google.tokenExchangeUrl ?? null,
    }),
    new VercelConnector(),
    new SupabaseConnector(),
    new TelegramConnector(),
    new DiscordConnector(),
    new BrowserExtensionConnector(),
    // Phase 3
    new YouTubeConnector({
      clientId: google.clientId,
      redirectUri: google.redirectUri,
      tokenExchangeUrl: google.tokenExchangeUrl ?? null,
    }),
    new SpotifyConnector(spotify),
    new SteamConnector(),
    new PayPalConnector(),
    new NetflixConnector(),
    new YazioConnector(),
    // Phase 4 contracts
    ...createPlannedConnectors(),
  ]);
  return registry;
}
