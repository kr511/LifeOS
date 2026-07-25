import type { ConnectorHealth, ConnectorManifest, MediaActivity } from '@lifeos/schemas';
import { mediaToEvent, nowIso } from '@lifeos/core';
import { BaseConnector } from '../sdk/base.js';
import { RateLimiter, requestJson, withRetry } from '../sdk/http.js';
import { GOOGLE_AUTH_PARAMS, OAUTH_ENDPOINTS, OAuthManager } from '../sdk/oauth.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
} from '../sdk/types.js';

/**
 * YouTube and Spotify.
 *
 * Both use only officially documented endpoints, and both have a real gap
 * that LifeOS names rather than works around:
 *
 * * **YouTube has no watch-history API.** There is no endpoint for it, and
 *   scraping the page would break the terms of service. Subscriptions,
 *   playlists and liked videos are available and are what we read; for the
 *   history there is a Google Takeout import.
 * * **Spotify's "recently played" returns at most 50 items** and only for the
 *   last few hours of listening. Polling regularly builds a history over
 *   time; it cannot reconstruct the past.
 */

/* -------------------------------------------------------------------------- */
/* YouTube                                                                     */
/* -------------------------------------------------------------------------- */

const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.readonly'];

export const YOUTUBE_MANIFEST: ConnectorManifest = {
  id: 'youtube',
  name: 'YouTube',
  category: 'media',
  status: 'official',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'import', 'polling'],
  description:
    'Liest Kanalinformationen, Abonnements, Playlists und mit „Gefällt mir“ markierte Videos über die offizielle YouTube Data API.',
  limitations: [
    'Es gibt keine offizielle API für den vollständigen Wiedergabeverlauf. LifeOS behauptet das auch nicht.',
    'Für Verlaufsdaten steht der Import aus Google Takeout bereit.',
    'Die Data API hat ein Tageskontingent; LifeOS fragt deshalb sparsam ab.',
  ],
  reads: [
    {
      label: 'Abonnements, Playlists, gelikte Videos',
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
      reason: 'Abonnements, Playlists und Likes lesen',
      optional: false,
    },
  ],
  docsUrl: 'https://developers.google.com/youtube/v3/docs',
  setupUrl: 'https://console.cloud.google.com/apis/credentials',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 120,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 3,
};

interface YouTubeListResponse<T> {
  items?: T[];
  nextPageToken?: string;
  pageInfo?: { totalResults: number };
}

interface YouTubeSubscription {
  id: string;
  snippet: {
    title: string;
    description: string;
    publishedAt: string;
    resourceId: { channelId: string };
    thumbnails?: { default?: { url: string } };
  };
}

interface YouTubeVideo {
  id: string;
  snippet: { title: string; channelTitle: string; publishedAt: string; thumbnails?: { default?: { url: string } } };
  contentDetails?: { duration?: string };
}

interface YouTubePlaylist {
  id: string;
  snippet: { title: string; channelTitle: string; publishedAt: string };
  contentDetails?: { itemCount?: number };
}

export interface GoogleConnectorConfig {
  clientId: string;
  redirectUri: string;
  tokenExchangeUrl?: string | null;
}

export class YouTubeConnector extends BaseConnector {
  readonly manifest = YOUTUBE_MANIFEST;
  private readonly limiter = new RateLimiter(20, 60_000);
  private readonly oauth: OAuthManager;

  constructor(config: GoogleConnectorConfig) {
    super();
    this.oauth = new OAuthManager('youtube', OAUTH_ENDPOINTS.google, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scopes: YOUTUBE_SCOPES,
      extraAuthParams: GOOGLE_AUTH_PARAMS,
      tokenExchangeUrl: config.tokenExchangeUrl ?? null,
      providerKey: 'google',
    });
  }

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!this.oauth.configured) {
      return { kind: 'failed', message: 'Keine Google-Client-ID konfiguriert.' };
    }
    if (input.kind === 'oauth-start') {
      return { kind: 'redirect', ...(await this.oauth.startAuthorization()) };
    }
    if (input.kind !== 'oauth-callback') {
      return { kind: 'failed', message: 'YouTube benötigt den OAuth-Ablauf.' };
    }

    try {
      this.oauth.verifyCallbackState(context.settings.oauthState as string | undefined, input.state);
      const tokens = await this.oauth.exchangeCode(context, input.code, input.verifier);

      const channels = await this.request<YouTubeListResponse<{ id: string; snippet: { title: string } }>>(
        context,
        '/channels?part=snippet&mine=true',
        tokens.accessToken,
      );
      const channel = channels.data.items?.[0];
      const label = channel?.snippet.title ?? 'YouTube';

      const ref = await this.oauth.persist(context, tokens, `YouTube · ${label}`);
      const account = await this.createAccount(context, {
        label,
        secretRef: ref,
        grantedScopes: tokens.scope.split(' ').filter(Boolean),
        settings: { channelId: channel?.id ?? null, channelTitle: label },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `YouTube verbunden: ${label}`,
        dataSources: ['youtube'],
        outcome: 'success',
      });
      return { kind: 'connected', account };
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'Verbindung fehlgeschlagen.',
      };
    }
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!this.oauth.configured) {
      return { ...base, reachable: false, message: 'Keine Google-Client-ID konfiguriert' };
    }
    const token = await this.oauth.accessToken(context);
    if (!token) return { ...base, reachable: false, message: 'Nicht angemeldet' };

    try {
      await this.request(context, '/channels?part=id&mine=true', token);
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Verbunden · ${context.account?.settings.channelTitle ?? 'Kanal'} — kein Wiedergabeverlauf über die API verfügbar`,
      };
    } catch (error) {
      return {
        ...base,
        status: error instanceof ConnectorError && error.options.kind === 'auth' ? 'expired' : 'error',
        reachable: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.oauth.accessToken(context);
    if (!token) return [this.emptyResult('media', ['Nicht bei Google angemeldet'])];

    const warnings = [
      'Der vollständige Wiedergabeverlauf ist über keine offizielle API abrufbar — dafür den Takeout-Import nutzen.',
    ];
    const limit = Math.min(options.limit ?? 50, 50);
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    const record = async (
      externalId: string,
      raw: unknown,
      data: Omit<
        MediaActivity,
        | 'id' | 'userId' | 'createdAt' | 'updatedAt'
        | 'source' | 'sourceAccountId' | 'externalId'
        | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
      >,
    ) => {
      const result = await context.repository.upsertExternal({
        collection: 'media',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId,
        rawPayload: raw,
        data,
      });
      if (result.outcome === 'created') created += 1;
      else if (result.outcome === 'updated') updated += 1;
      else unchanged += 1;
      if (result.outcome !== 'unchanged') {
        await context.store.put('events', mediaToEvent(result.record));
      }
    };

    try {
      const subscriptions = await this.request<YouTubeListResponse<YouTubeSubscription>>(
        context,
        `/subscriptions?part=snippet&mine=true&maxResults=${limit}`,
        token,
      );
      for (const subscription of subscriptions.data.items ?? []) {
        itemsRead += 1;
        await record(`subscription:${subscription.id}`, subscription, {
          kind: 'video',
          title: subscription.snippet.title,
          creator: subscription.snippet.title,
          collection: 'Abonnements',
          season: null,
          episode: null,
          occurredAt: subscription.snippet.publishedAt,
          durationSeconds: null,
          durationEstimated: false,
          url: `https://www.youtube.com/channel/${subscription.snippet.resourceId.channelId}`,
          artworkUrl: subscription.snippet.thumbnails?.default?.url ?? null,
          action: 'subscribed',
          tags: ['youtube', 'abo'],
          privacyScope: 'local-only',
          metadata: {},
        });
      }
    } catch (error) {
      warnings.push(`Abonnements: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      const liked = await this.request<YouTubeListResponse<YouTubeVideo>>(
        context,
        `/videos?part=snippet,contentDetails&myRating=like&maxResults=${limit}`,
        token,
      );
      for (const video of liked.data.items ?? []) {
        itemsRead += 1;
        await record(`liked:${video.id}`, video, {
          kind: 'video',
          title: video.snippet.title,
          creator: video.snippet.channelTitle,
          collection: 'Likes',
          season: null,
          episode: null,
          occurredAt: video.snippet.publishedAt,
          durationSeconds: parseIsoDuration(video.contentDetails?.duration),
          durationEstimated: false,
          url: `https://www.youtube.com/watch?v=${video.id}`,
          artworkUrl: video.snippet.thumbnails?.default?.url ?? null,
          action: 'liked',
          tags: ['youtube', 'like'],
          privacyScope: 'local-only',
          metadata: {},
        });
      }
    } catch (error) {
      warnings.push(`Likes: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      const playlists = await this.request<YouTubeListResponse<YouTubePlaylist>>(
        context,
        `/playlists?part=snippet,contentDetails&mine=true&maxResults=${limit}`,
        token,
      );
      for (const playlist of playlists.data.items ?? []) {
        itemsRead += 1;
        await record(`playlist:${playlist.id}`, playlist, {
          kind: 'playlist',
          title: playlist.snippet.title,
          creator: playlist.snippet.channelTitle,
          collection: 'Playlists',
          season: null,
          episode: null,
          occurredAt: playlist.snippet.publishedAt,
          durationSeconds: null,
          durationEstimated: false,
          url: `https://www.youtube.com/playlist?list=${playlist.id}`,
          artworkUrl: null,
          action: 'saved',
          tags: ['youtube', 'playlist'],
          privacyScope: 'local-only',
          metadata: { itemCount: playlist.contentDetails?.itemCount ?? null },
        });
      }
    } catch (error) {
      warnings.push(`Playlists: ${error instanceof Error ? error.message : String(error)}`);
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'media',
        itemsRead,
        created,
        updated,
        unchanged,
        cursor: nowIso(),
        hasMore: false,
        warnings,
      },
    ];
  }

  override async refreshAuthentication(context: ConnectorContext): Promise<boolean> {
    return (await this.oauth.refresh(context)) !== null;
  }

  private request<T>(context: ConnectorContext, path: string, token: string) {
    return withRetry(() =>
      requestJson<T>(`${YOUTUBE_API}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }),
    );
  }
}

/** ISO-8601 duration (`PT4M13S`) → seconds. */
export function parseIsoDuration(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  const total =
    Number(days ?? 0) * 86_400 +
    Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0);
  return total > 0 ? total : null;
}

/* -------------------------------------------------------------------------- */
/* Spotify                                                                     */
/* -------------------------------------------------------------------------- */

const SPOTIFY_API = 'https://api.spotify.com/v1';

export const SPOTIFY_SCOPES = [
  'user-read-recently-played',
  'user-read-currently-playing',
  'user-library-read',
  'playlist-read-private',
];

export const SPOTIFY_MANIFEST: ConnectorManifest = {
  id: 'spotify',
  name: 'Spotify',
  category: 'media',
  status: 'official',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'polling'],
  description:
    'Profil, aktuell abgespielter Titel, kürzlich gehörte Titel, Playlists und gespeicherte Musik über die offizielle Web-API.',
  limitations: [
    '„Kürzlich gehört" liefert maximal die letzten 50 Titel — ältere Historie ist nicht abrufbar.',
    'Regelmäßiges Abrufen baut mit der Zeit eine Historie auf; rückwirkend geht das nicht.',
    'Einzelne Endpunkte sind je nach Kontotyp nicht verfügbar; LifeOS zeigt das dann offen an.',
    'Spotify erlaubt PKCE ohne Client Secret — es wird keines benötigt.',
  ],
  reads: [
    {
      label: 'Zuletzt gehörte Titel (Titel, Interpret, Zeitpunkt, Dauer)',
      entity: 'media',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Playlists und gespeicherte Titel',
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

interface SpotifyTrack {
  id: string;
  name: string;
  duration_ms: number;
  artists: Array<{ name: string }>;
  album?: { name: string; images?: Array<{ url: string }> };
  external_urls?: { spotify?: string };
}

interface SpotifyPlayHistory {
  track: SpotifyTrack;
  played_at: string;
}

export interface SpotifyConfig {
  clientId: string;
  redirectUri: string;
}

export class SpotifyConnector extends BaseConnector {
  readonly manifest = SPOTIFY_MANIFEST;
  private readonly limiter = new RateLimiter(30, 60_000);
  private readonly oauth: OAuthManager;

  constructor(config: SpotifyConfig) {
    super();
    this.oauth = new OAuthManager('spotify', OAUTH_ENDPOINTS.spotify, {
      clientId: config.clientId,
      redirectUri: config.redirectUri,
      scopes: SPOTIFY_SCOPES,
      // Spotify supports PKCE for public clients — no secret, no proxy.
      tokenExchangeUrl: null,
      providerKey: 'spotify',
    });
  }

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!this.oauth.configured) {
      return {
        kind: 'failed',
        message:
          'Keine Spotify-Client-ID konfiguriert. Lege im Spotify-Dashboard eine App an und trage VITE_SPOTIFY_CLIENT_ID ein.',
      };
    }
    if (input.kind === 'oauth-start') {
      return { kind: 'redirect', ...(await this.oauth.startAuthorization()) };
    }
    if (input.kind !== 'oauth-callback') {
      return { kind: 'failed', message: 'Spotify benötigt den OAuth-Ablauf.' };
    }

    try {
      this.oauth.verifyCallbackState(context.settings.oauthState as string | undefined, input.state);
      const tokens = await this.oauth.exchangeCode(context, input.code, input.verifier);

      const profile = await this.request<{ display_name: string; id: string; product?: string }>(
        context,
        '/me',
        tokens.accessToken,
      );
      const label = profile.data.display_name || profile.data.id;

      const ref = await this.oauth.persist(context, tokens, `Spotify · ${label}`);
      const account = await this.createAccount(context, {
        label,
        secretRef: ref,
        grantedScopes: tokens.scope.split(' ').filter(Boolean),
        settings: { userId: profile.data.id, product: profile.data.product ?? 'unknown' },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Spotify verbunden: ${label}`,
        dataSources: ['spotify'],
        outcome: 'success',
      });
      return { kind: 'connected', account };
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'Verbindung fehlgeschlagen.',
      };
    }
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!this.oauth.configured) {
      return { ...base, reachable: false, message: 'Keine Spotify-Client-ID konfiguriert' };
    }
    const token = await this.oauth.accessToken(context);
    if (!token) return { ...base, reachable: false, message: 'Nicht angemeldet' };

    try {
      const profile = await this.request<{ display_name: string }>(context, '/me', token);
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Verbunden als ${profile.data.display_name}`,
      };
    } catch (error) {
      return {
        ...base,
        status: error instanceof ConnectorError && error.options.kind === 'auth' ? 'expired' : 'error',
        reachable: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.oauth.accessToken(context);
    if (!token) return [this.emptyResult('media', ['Nicht bei Spotify angemeldet'])];

    const warnings: string[] = [];
    const limit = Math.min(options.limit ?? 50, 50);
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    const record = async (
      externalId: string,
      raw: unknown,
      data: Omit<
        MediaActivity,
        | 'id' | 'userId' | 'createdAt' | 'updatedAt'
        | 'source' | 'sourceAccountId' | 'externalId'
        | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
      >,
    ) => {
      const result = await context.repository.upsertExternal({
        collection: 'media',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId,
        rawPayload: raw,
        data,
      });
      if (result.outcome === 'created') created += 1;
      else if (result.outcome === 'updated') updated += 1;
      else unchanged += 1;
      if (result.outcome !== 'unchanged') {
        await context.store.put('events', mediaToEvent(result.record));
      }
    };

    try {
      const played = await this.request<{ items?: SpotifyPlayHistory[] }>(
        context,
        `/me/player/recently-played?limit=${limit}`,
        token,
      );
      const items = played.data.items ?? [];
      itemsRead += items.length;
      if (items.length === limit) {
        warnings.push(
          'Spotify liefert höchstens 50 Einträge. Häufigeres Abrufen schließt die Lücken.',
        );
      }

      for (const entry of items) {
        await record(`play:${entry.played_at}:${entry.track.id}`, entry, {
          ...trackToMedia(entry.track),
          occurredAt: entry.played_at,
          action: 'played',
        });
      }
    } catch (error) {
      warnings.push(`Zuletzt gehört: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      const saved = await this.request<{ items?: Array<{ added_at: string; track: SpotifyTrack }> }>(
        context,
        `/me/tracks?limit=${limit}`,
        token,
      );
      for (const entry of saved.data.items ?? []) {
        itemsRead += 1;
        await record(`saved:${entry.track.id}`, entry, {
          ...trackToMedia(entry.track),
          occurredAt: entry.added_at,
          action: 'saved',
        });
      }
    } catch (error) {
      warnings.push(`Gespeicherte Musik: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      const playlists = await this.request<{
        items?: Array<{ id: string; name: string; owner?: { display_name?: string }; tracks?: { total: number }; external_urls?: { spotify?: string } }>;
      }>(context, `/me/playlists?limit=${limit}`, token);

      for (const playlist of playlists.data.items ?? []) {
        itemsRead += 1;
        await record(`playlist:${playlist.id}`, playlist, {
          kind: 'playlist',
          title: playlist.name,
          creator: playlist.owner?.display_name ?? null,
          collection: 'Playlists',
          season: null,
          episode: null,
          occurredAt: nowIso(),
          durationSeconds: null,
          durationEstimated: false,
          url: playlist.external_urls?.spotify ?? null,
          artworkUrl: null,
          action: 'saved',
          tags: ['spotify', 'playlist'],
          privacyScope: 'local-only',
          metadata: { trackCount: playlist.tracks?.total ?? null },
        });
      }
    } catch (error) {
      warnings.push(`Playlists: ${error instanceof Error ? error.message : String(error)}`);
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'media',
        itemsRead,
        created,
        updated,
        unchanged,
        cursor: nowIso(),
        hasMore: false,
        warnings,
      },
    ];
  }

  /** Currently playing track, or null when nothing is. */
  async nowPlaying(context: ConnectorContext): Promise<{ title: string; artist: string } | null> {
    const token = await this.oauth.accessToken(context);
    if (!token) return null;
    try {
      const response = await this.request<{ item?: SpotifyTrack; is_playing?: boolean }>(
        context,
        '/me/player/currently-playing',
        token,
      );
      // 204 means nothing is playing; the body is then empty.
      if (!response.data?.item) return null;
      return {
        title: response.data.item.name,
        artist: response.data.item.artists.map((artist) => artist.name).join(', '),
      };
    } catch {
      return null;
    }
  }

  override async refreshAuthentication(context: ConnectorContext): Promise<boolean> {
    return (await this.oauth.refresh(context)) !== null;
  }

  private request<T>(context: ConnectorContext, path: string, token: string) {
    return withRetry(() =>
      requestJson<T>(`${SPOTIFY_API}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }),
    );
  }
}

function trackToMedia(
  track: SpotifyTrack,
): Omit<
  MediaActivity,
  | 'id' | 'userId' | 'createdAt' | 'updatedAt'
  | 'source' | 'sourceAccountId' | 'externalId'
  | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
  | 'occurredAt' | 'action'
> {
  return {
    kind: 'track',
    title: track.name,
    creator: track.artists.map((artist) => artist.name).join(', '),
    collection: track.album?.name ?? null,
    season: null,
    episode: null,
    // Spotify reports the track length, not how much of it was played.
    durationSeconds: Math.round(track.duration_ms / 1000),
    durationEstimated: false,
    url: track.external_urls?.spotify ?? null,
    artworkUrl: track.album?.images?.[0]?.url ?? null,
    tags: ['spotify'],
    privacyScope: 'local-only',
    metadata: {},
  };
}
