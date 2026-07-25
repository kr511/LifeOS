import type { ConnectorHealth, ConnectorManifest, GameActivity } from '@lifeos/schemas';
import { gameToEvent, nowIso } from '@lifeos/core';
import { secretHint, secretRef } from '@lifeos/security';
import { BaseConnector } from '../sdk/base.js';
import { RateLimiter, requestJson, withRetry } from '../sdk/http.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullResult,
} from '../sdk/types.js';

/**
 * Steam.
 *
 * Two real constraints, both surfaced rather than worked around:
 *
 * 1. **No CORS headers.** The Steam Web API cannot be called from a browser
 *    tab at all. LifeOS requires the desktop app, where the request goes
 *    through the host-allow-listed native HTTP path.
 * 2. **Private profiles return nothing.** The API answers with an empty
 *    payload rather than an error. Rendering that as "0 games, 0 hours" would
 *    be a lie, so the connector detects it and says the profile is private.
 *
 * Endpoints (all official):
 *   ISteamUser/GetPlayerSummaries/v2
 *   IPlayerService/GetOwnedGames/v1
 *   IPlayerService/GetRecentlyPlayedGames/v1
 *   ISteamUserStats/GetPlayerAchievements/v1
 */

const STEAM_API = 'https://api.steampowered.com';

export const STEAM_MANIFEST: ConnectorManifest = {
  id: 'steam',
  name: 'Steam',
  category: 'gaming',
  status: 'official',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Spielebibliothek, Spielzeit, zuletzt gespielte Titel, Achievements und Profilstatus über die offizielle Steam-Web-API.',
  limitations: [
    'Die Steam-API sendet keine CORS-Header: benötigt die Desktop-App.',
    'Private Profile liefern keine Daten. LifeOS zeigt das ausdrücklich an, statt Nullen darzustellen.',
    'Benötigt einen kostenlosen Web-API-Key und deine SteamID64.',
    'Achievements werden nur für die zuletzt gespielten Titel geladen — pro Spiel eine eigene Anfrage.',
  ],
  reads: [
    {
      label: 'Bibliothek und Spielzeit (Titel, Gesamt- und Zwei-Wochen-Spielzeit)',
      entity: 'games',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Achievements der zuletzt gespielten Titel',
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
  desktopOnly: true,
  featureFlag: null,
  pollIntervalMinutes: 60,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 3,
};

interface SteamPlayer {
  steamid: string;
  personaname: string;
  profileurl: string;
  avatarfull?: string;
  /** 1 = private, 3 = public. Anything below 3 hides the library. */
  communityvisibilitystate: number;
  personastate?: number;
}

interface SteamGame {
  appid: number;
  name?: string;
  playtime_forever: number;
  playtime_2weeks?: number;
  rtime_last_played?: number;
  img_icon_url?: string;
}

interface SteamAchievement {
  apiname: string;
  achieved: number;
  unlocktime?: number;
}

export class SteamConnector extends BaseConnector {
  readonly manifest = STEAM_MANIFEST;
  private readonly limiter = new RateLimiter(20, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!context.platform.capabilities.nativeHttp) {
      return {
        kind: 'failed',
        message:
          'Die Steam-Web-API sendet keine CORS-Header und ist aus dem Browser nicht erreichbar. Bitte die Desktop-App verwenden.',
      };
    }

    // The user supplies "<apiKey>:<steamId64>" — the key alone identifies no
    // player, and the id alone authenticates nothing.
    let apiKey = '';
    let steamId = '';
    if (input.kind === 'token') {
      const [key, id] = input.token.split(':');
      apiKey = (key ?? '').trim();
      steamId = (id ?? '').trim();
    } else if (input.kind === 'manual') {
      apiKey = String(input.values.apiKey ?? '').trim();
      steamId = String(input.values.steamId ?? '').trim();
    } else {
      return {
        kind: 'failed',
        message: 'Steam benötigt Web-API-Key und SteamID64 im Format "KEY:STEAMID64".',
      };
    }

    if (!apiKey || !/^\d{17}$/.test(steamId)) {
      return {
        kind: 'failed',
        message:
          'Bitte Web-API-Key und eine gültige SteamID64 (17 Ziffern) angeben, getrennt durch einen Doppelpunkt.',
      };
    }

    try {
      const player = await this.playerSummary(context, apiKey, steamId);
      if (!player) {
        return { kind: 'failed', message: 'Kein Profil zu dieser SteamID64 gefunden.' };
      }

      const ref = secretRef(this.id, steamId);
      await context.secrets.set(ref, apiKey, {
        label: `Steam · ${player.personaname}`,
        connectorId: this.id,
        hint: secretHint(apiKey),
      });

      const isPublic = player.communityvisibilitystate === 3;
      const account = await this.createAccount(context, {
        label: player.personaname,
        secretRef: ref,
        settings: {
          steamId,
          personaName: player.personaname,
          profileUrl: player.profileurl,
          profilePublic: isPublic,
          achievementLimit: 5,
        },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Steam verbunden: ${player.personaname}${isPublic ? '' : ' (privates Profil)'}`,
        dataSources: ['steam'],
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
    if (!context.platform.capabilities.nativeHttp) {
      return { ...base, reachable: false, message: 'Benötigt die Desktop-App (kein CORS)' };
    }
    const credentials = await this.credentials(context);
    if (!credentials) return { ...base, reachable: false, message: 'Kein API-Key hinterlegt' };

    try {
      const player = await this.playerSummary(context, credentials.apiKey, credentials.steamId);
      if (!player) return { ...base, reachable: false, message: 'Profil nicht gefunden' };

      const isPublic = player.communityvisibilitystate === 3;
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: isPublic
          ? `Verbunden als ${player.personaname}`
          : `${player.personaname} — Profil ist privat, die API liefert keine Bibliotheksdaten`,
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

  override async pull(context: ConnectorContext): Promise<PullResult[]> {
    const credentials = await this.credentials(context);
    if (!credentials) return [this.emptyResult('games', ['Kein Steam-API-Key hinterlegt'])];

    const warnings: string[] = [];
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    try {
      const player = await this.playerSummary(context, credentials.apiKey, credentials.steamId);
      if (player && player.communityvisibilitystate !== 3) {
        return [
          this.emptyResult('games', [
            'Dein Steam-Profil ist privat. Die Web-API liefert dann keine Bibliotheks- oder Spielzeitdaten. Stelle das Profil auf öffentlich, um sie zu sehen.',
          ]),
        ];
      }

      const owned = await this.request<{ response?: { game_count?: number; games?: SteamGame[] } }>(
        context,
        `/IPlayerService/GetOwnedGames/v1/?key=${credentials.apiKey}&steamid=${credentials.steamId}&include_appinfo=1&include_played_free_games=1`,
      );
      const games = owned.data.response?.games ?? [];

      // An empty response for a public profile means the game-details
      // setting is restricted — a distinct case worth naming.
      if (games.length === 0) {
        warnings.push(
          'Die API liefert keine Spiele. Prüfe unter „Profil-Datenschutzeinstellungen → Spieldetails", ob diese öffentlich sind.',
        );
      }

      const recent = await this.request<{ response?: { games?: SteamGame[] } }>(
        context,
        `/IPlayerService/GetRecentlyPlayedGames/v1/?key=${credentials.apiKey}&steamid=${credentials.steamId}`,
      ).catch(() => null);
      const recentIds = new Set((recent?.data.response?.games ?? []).map((game) => game.appid));
      const recentPlaytime = new Map(
        (recent?.data.response?.games ?? []).map((game) => [game.appid, game.playtime_2weeks ?? 0]),
      );

      const achievementLimit = Number(context.account?.settings.achievementLimit ?? 5);
      const achievementTargets = [...recentIds].slice(0, achievementLimit);

      for (const game of games) {
        itemsRead += 1;
        let achievements: { unlocked: number; total: number } | null = null;

        if (achievementTargets.includes(game.appid)) {
          achievements = await this.achievements(
            context,
            credentials.apiKey,
            credentials.steamId,
            game.appid,
          ).catch(() => null);
        }

        const data: Omit<
          GameActivity,
          | 'id' | 'userId' | 'createdAt' | 'updatedAt'
          | 'source' | 'sourceAccountId' | 'externalId'
          | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
        > = {
          gameId: String(game.appid),
          gameName: game.name ?? `App ${game.appid}`,
          platform: 'steam',
          playtimeMinutesTotal: game.playtime_forever ?? 0,
          playtimeMinutesRecent: recentPlaytime.get(game.appid) ?? game.playtime_2weeks ?? 0,
          lastPlayedAt: game.rtime_last_played
            ? new Date(game.rtime_last_played * 1000).toISOString()
            : null,
          achievementsUnlocked: achievements?.unlocked ?? null,
          achievementsTotal: achievements?.total ?? null,
          iconUrl: game.img_icon_url
            ? `https://media.steampowered.com/steamcommunity/public/images/apps/${game.appid}/${game.img_icon_url}.jpg`
            : null,
          privacyScope: 'local-only',
          metadata: {},
        };

        const result = await context.repository.upsertExternal({
          collection: 'games',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: String(game.appid),
          rawPayload: game,
          data,
        });

        if (result.outcome === 'created') created += 1;
        else if (result.outcome === 'updated') updated += 1;
        else unchanged += 1;

        // Only recently played titles are worth a timeline entry; the whole
        // library would bury everything else.
        if (result.outcome !== 'unchanged' && recentIds.has(game.appid)) {
          const event = gameToEvent(result.record);
          if (event) await context.store.put('events', event);
        }
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'games',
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

  private async playerSummary(
    context: ConnectorContext,
    apiKey: string,
    steamId: string,
  ): Promise<SteamPlayer | null> {
    const response = await this.request<{ response?: { players?: SteamPlayer[] } }>(
      context,
      `/ISteamUser/GetPlayerSummaries/v2/?key=${apiKey}&steamids=${steamId}`,
    );
    return response.data.response?.players?.[0] ?? null;
  }

  private async achievements(
    context: ConnectorContext,
    apiKey: string,
    steamId: string,
    appId: number,
  ): Promise<{ unlocked: number; total: number } | null> {
    const response = await this.request<{
      playerstats?: { achievements?: SteamAchievement[]; success?: boolean };
    }>(
      context,
      `/ISteamUserStats/GetPlayerAchievements/v1/?key=${apiKey}&steamid=${steamId}&appid=${appId}`,
    );
    const achievements = response.data.playerstats?.achievements;
    // Plenty of games have no achievements at all — that is not a failure.
    if (!achievements || achievements.length === 0) return null;
    return {
      unlocked: achievements.filter((entry) => entry.achieved === 1).length,
      total: achievements.length,
    };
  }

  private async credentials(
    context: ConnectorContext,
  ): Promise<{ apiKey: string; steamId: string } | null> {
    const ref = context.account?.secretRef;
    const steamId = context.account?.settings.steamId;
    if (!ref || typeof steamId !== 'string') return null;
    const apiKey = await context.secrets.get(ref);
    return apiKey ? { apiKey, steamId } : null;
  }

  private request<T>(context: ConnectorContext, path: string) {
    return withRetry(() =>
      requestJson<T>(`${STEAM_API}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Accept: 'application/json' },
      }),
    );
  }
}
