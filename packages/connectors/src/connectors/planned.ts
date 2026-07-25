import type { ConnectorHealth, ConnectorManifest } from '@lifeos/schemas';
import { BaseConnector } from '../sdk/base.js';
import {
  NotImplementedInThisPhaseError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullResult,
} from '../sdk/types.js';

/**
 * Connectors whose contracts are fixed but whose implementation belongs to a
 * later phase.
 *
 * They are registered on purpose. The Integrations page shows a real card
 * with the real manifest — what would be read, what would be written, which
 * scopes are needed, what is *not* possible — and a status that says plainly
 * "noch nicht verbunden". What they never do is return invented data: every
 * call fails with an explicit "in dieser Phase nicht implementiert".
 */
export class PlannedConnector extends BaseConnector {
  constructor(readonly manifest: ConnectorManifest) {
    super();
  }

  override async connect(_context: ConnectorContext, _input: ConnectInput): Promise<ConnectResult> {
    return {
      kind: 'failed',
      message: `${this.name} ist für Phase ${this.manifest.phase} geplant und in dieser Version noch nicht verbunden.`,
    };
  }

  override async pull(_context: ConnectorContext): Promise<PullResult[]> {
    throw new NotImplementedInThisPhaseError(
      this.id,
      `${this.name} ist für Phase ${this.manifest.phase} geplant.`,
    );
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    return {
      ...base,
      status: 'disconnected',
      reachable: false,
      message: `Geplant für Phase ${this.manifest.phase} — noch nicht verbunden`,
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Phase 2                                                                     */
/* -------------------------------------------------------------------------- */

export const GMAIL_MANIFEST: ConnectorManifest = {
  id: 'gmail',
  name: 'Gmail',
  category: 'communication',
  status: 'beta',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'write', 'polling'],
  description:
    'Zeigt ungelesene und wichtige Nachrichten mit Absender, Betreff, Datum und Snippet. Vollständige Inhalte werden nur bei Bedarf geladen. Antworten entstehen ausschließlich als Entwurf.',
  limitations: [
    'Vollständige E-Mail-Inhalte bleiben lokal und werden nie synchronisiert.',
    'LifeOS versendet niemals ohne ausdrückliche Bestätigung — Antworten landen als Entwurf.',
    'Benötigt eine eigene Google-OAuth-Client-ID.',
  ],
  reads: [
    {
      label: 'Nachrichtenkopf (Absender, Betreff, Datum, Snippet, Labels)',
      entity: 'emails',
      privacyScope: 'sensitive',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Vollständiger Nachrichtentext (nur auf Anforderung)',
      entity: 'emails',
      privacyScope: 'sensitive',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: true,
    },
  ],
  writes: [
    {
      label: 'Antwort als Entwurf anlegen',
      entity: 'emails',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [
    {
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      reason: 'Nachrichten lesen',
      optional: false,
    },
    {
      scope: 'https://www.googleapis.com/auth/gmail.compose',
      reason: 'Entwürfe anlegen',
      optional: true,
    },
  ],
  docsUrl: 'https://developers.google.com/gmail/api',
  setupUrl: 'https://console.cloud.google.com/apis/credentials',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 10,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 2,
};

export const VERCEL_MANIFEST: ConnectorManifest = {
  id: 'vercel',
  name: 'Vercel',
  category: 'infrastructure',
  status: 'beta',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Zeigt Projekte, Deployments, Status, Deployment-URLs sowie Buildfehler und Logs für Produktion und Preview.',
  limitations: [
    'Nur lesend — LifeOS löst keine Deployments aus.',
    'Benötigt einen persönlichen Vercel-Access-Token.',
  ],
  reads: [
    {
      label: 'Projekte und Deployments (Status, URL, Zeitpunkt)',
      entity: 'development',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Build-Logs bei Fehlern',
      entity: 'development',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'read:deployments', reason: 'Deployments und Status lesen', optional: false },
  ],
  docsUrl: 'https://vercel.com/docs/rest-api',
  setupUrl: 'https://vercel.com/account/tokens',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 15,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 2,
};

export const SUPABASE_MANIFEST: ConnectorManifest = {
  id: 'supabase',
  name: 'Supabase',
  category: 'infrastructure',
  status: 'beta',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Zeigt deine Supabase-Projekte, Datenbankstatus, Auth-Übersicht, Edge Functions und den allgemeinen Projektzustand.',
  limitations: [
    'Nur lesend.',
    'Benötigt einen persönlichen Supabase-Access-Token (Management API).',
    'Der Service-Role-Key wird niemals angefragt oder gespeichert.',
  ],
  reads: [
    {
      label: 'Projekte, Status, Edge Functions',
      entity: 'development',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [{ scope: 'management:read', reason: 'Projektzustand lesen', optional: false }],
  docsUrl: 'https://supabase.com/docs/reference/api',
  setupUrl: 'https://supabase.com/dashboard/account/tokens',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 30,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 2,
};

export const TELEGRAM_MANIFEST: ConnectorManifest = {
  id: 'telegram',
  name: 'Telegram',
  category: 'communication',
  status: 'beta',
  authenticationType: 'bot-token',
  capabilities: ['read', 'write', 'webhook'],
  description:
    'Ein eigener LifeOS-Bot über die offizielle Bot-API: Nachrichten, Dateien, Links und Sprachnotizen an LifeOS senden sowie Erinnerungen und Berichte empfangen.',
  limitations: [
    'Nur Nachrichten an den LifeOS-Bot — LifeOS kann dein persönliches Telegram-Konto nicht lesen.',
    'Gruppen erst, nachdem der Bot ausdrücklich hinzugefügt wurde.',
    'Kein User-Token, keine inoffizielle Client-Anmeldung.',
  ],
  reads: [
    {
      label: 'Nachrichten an den LifeOS-Bot',
      entity: 'messages',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [
    {
      label: 'Erinnerungen und Berichte senden',
      entity: 'messages',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [],
  docsUrl: 'https://core.telegram.org/bots/api',
  setupUrl: 'https://t.me/BotFather',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 5,
  rateLimit: { requests: 30, windowSeconds: 1 },
  phase: 2,
};

export const DISCORD_MANIFEST: ConnectorManifest = {
  id: 'discord',
  name: 'Discord',
  category: 'communication',
  status: 'beta',
  authenticationType: 'bot-token',
  capabilities: ['read', 'write', 'webhook'],
  description:
    'Offizieller LifeOS-Bot für ausgewählte Server und Kanäle: markierte Nachrichten und Aufgaben importieren, Kanäle zusammenfassen, Benachrichtigungen senden.',
  limitations: [
    'Nur Server und Kanäle, in denen der Bot ausdrücklich eingeladen wurde.',
    'Kein User-Token, kein Self-Bot.',
    'Private Direktnachrichten außerhalb der Bot-Berechtigungen werden nicht gelesen.',
  ],
  reads: [
    {
      label: 'Nachrichten in freigegebenen Kanälen',
      entity: 'messages',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [
    {
      label: 'Benachrichtigungen senden',
      entity: 'messages',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [
    { scope: 'bot', reason: 'Bot in ausgewählte Server einladen', optional: false },
    {
      scope: 'messages.read',
      reason: 'Nachrichten in freigegebenen Kanälen lesen',
      optional: false,
    },
  ],
  docsUrl: 'https://discord.com/developers/docs/intro',
  setupUrl: 'https://discord.com/developers/applications',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 10,
  rateLimit: { requests: 50, windowSeconds: 1 },
  phase: 2,
};

export const BROWSER_MANIFEST: ConnectorManifest = {
  id: 'browser-extension',
  name: 'Browser-Erweiterung',
  category: 'browser',
  status: 'beta',
  authenticationType: 'none',
  capabilities: ['read', 'import'],
  description:
    'Chrome-/Edge-Erweiterung mit einzeln aktivierbaren Berechtigungen: aktuelle Tabs, Lesezeichen, Verlauf, Downloads, "An LifeOS senden" und Seiten als Second-Brain-Quelle speichern.',
  limitations: [
    'Die Erweiterung erfasst nichts, bevor die jeweilige Berechtigung aktiviert wurde.',
    'Browserverlauf bleibt ausnahmslos auf diesem Gerät.',
    'Die Erweiterung sendet nur an eine lokale LifeOS-Instanz.',
  ],
  reads: [
    {
      label: 'Besuchte Seiten, Lesezeichen, Downloads (je nach Freigabe)',
      entity: 'browser',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'tabs', reason: 'Aktuellen Tab an LifeOS senden', optional: true },
    { scope: 'bookmarks', reason: 'Lesezeichen importieren', optional: true },
    { scope: 'history', reason: 'Browserverlauf lesen', optional: true },
    { scope: 'downloads', reason: 'Downloads erfassen', optional: true },
  ],
  docsUrl: null,
  setupUrl: null,
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: null,
  rateLimit: null,
  phase: 2,
};

/* -------------------------------------------------------------------------- */
/* Phase 3                                                                     */
/* -------------------------------------------------------------------------- */

export const YOUTUBE_MANIFEST: ConnectorManifest = {
  id: 'youtube',
  name: 'YouTube',
  category: 'media',
  status: 'beta',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'import', 'polling'],
  description:
    'Liest Kanalinformationen, Abonnements, Playlists, Likes und gespeicherte Videos über die offizielle YouTube Data API.',
  limitations: [
    'Es gibt keine offizielle API für den vollständigen Wiedergabeverlauf — LifeOS behauptet das auch nicht.',
    'Für Verlaufsdaten steht der manuelle Import aus Google Takeout bereit.',
  ],
  reads: [
    {
      label: 'Abonnements, Playlists, Likes, gespeicherte Videos',
      entity: 'media',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    {
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      reason: 'Abos und Playlists lesen',
      optional: false,
    },
  ],
  docsUrl: 'https://developers.google.com/youtube/v3',
  setupUrl: 'https://console.cloud.google.com/apis/credentials',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 120,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 3,
};

export const SPOTIFY_MANIFEST: ConnectorManifest = {
  id: 'spotify',
  name: 'Spotify',
  category: 'media',
  status: 'beta',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'polling'],
  description:
    'Profil, aktuell abgespielter Titel, kürzlich gehörte Titel, Playlists, gespeicherte Musik und Hörstatistik über die offizielle Web-API.',
  limitations: [
    '"Kürzlich gehört" liefert maximal die letzten 50 Titel — ältere Historie ist nicht abrufbar.',
    'Einzelne Endpunkte sind je nach Kontotyp nicht verfügbar; LifeOS zeigt das dann offen an.',
  ],
  reads: [
    {
      label: 'Profil, gehörte Titel, Playlists, gespeicherte Musik',
      entity: 'media',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'user-read-recently-played', reason: 'Zuletzt gehörte Titel lesen', optional: false },
    { scope: 'user-library-read', reason: 'Gespeicherte Musik lesen', optional: true },
    { scope: 'playlist-read-private', reason: 'Eigene Playlists lesen', optional: true },
  ],
  docsUrl: 'https://developer.spotify.com/documentation/web-api',
  setupUrl: 'https://developer.spotify.com/dashboard',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 30,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 3,
};

export const STEAM_MANIFEST: ConnectorManifest = {
  id: 'steam',
  name: 'Steam',
  category: 'gaming',
  status: 'beta',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Spielebibliothek, Spielzeit, zuletzt gespielte Titel, Achievements und Profilstatus über die offizielle Steam-Web-API.',
  limitations: [
    'Private Profile liefern keine Daten — LifeOS zeigt das ausdrücklich an, statt Nullen darzustellen.',
    'Benötigt einen kostenlosen Steam-Web-API-Key und die SteamID64.',
  ],
  reads: [
    {
      label: 'Bibliothek, Spielzeit, Achievements',
      entity: 'games',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [],
  docsUrl: 'https://steamcommunity.com/dev',
  setupUrl: 'https://steamcommunity.com/dev/apikey',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 60,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 3,
};

/* -------------------------------------------------------------------------- */
/* Phase 4                                                                     */
/* -------------------------------------------------------------------------- */

export const OPENAI_MANIFEST: ConnectorManifest = {
  id: 'openai',
  name: 'OpenAI (optional)',
  category: 'ai',
  status: 'experimental',
  authenticationType: 'api-key',
  capabilities: ['read'],
  description:
    'Optionaler API-Modus mit deinem eigenen OpenAI-Schlüssel. Ohne Schlüssel funktioniert LifeOS vollständig im kostenlosen Modus: Kontext sammeln, Prompt erzeugen, kopieren, Antwort zurück importieren.',
  limitations: [
    'Kostenpflichtig — nur mit eigenem Schlüssel und ausdrücklich gesetztem Budget.',
    'Keine versteckten API-Aufrufe: jede Anfrage wird angezeigt und gezählt.',
    'Der Schlüssel liegt ausschließlich im lokalen Secret Store.',
  ],
  reads: [],
  writes: [],
  requiredScopes: [],
  docsUrl: 'https://platform.openai.com/docs/api-reference',
  setupUrl: 'https://platform.openai.com/api-keys',
  desktopOnly: false,
  featureFlag: 'ai-api-mode',
  pollIntervalMinutes: null,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 4,
};

export const PLANNED_MANIFESTS: ConnectorManifest[] = [
  GMAIL_MANIFEST,
  VERCEL_MANIFEST,
  SUPABASE_MANIFEST,
  TELEGRAM_MANIFEST,
  DISCORD_MANIFEST,
  BROWSER_MANIFEST,
  YOUTUBE_MANIFEST,
  SPOTIFY_MANIFEST,
  STEAM_MANIFEST,
  OPENAI_MANIFEST,
];

export function createPlannedConnectors(): PlannedConnector[] {
  return PLANNED_MANIFESTS.map((manifest) => new PlannedConnector(manifest));
}
