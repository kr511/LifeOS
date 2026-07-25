import type { ConnectorHealth, ConnectorManifest, MessageRef } from '@lifeos/schemas';
import { nowIso } from '@lifeos/core';
import { secretHint, secretRef } from '@lifeos/security';
import { BaseConnector } from '../sdk/base.js';
import { RateLimiter, requestJson, withRetry } from '../sdk/http.js';
import {
  ConnectorError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullOptions,
  type PullResult,
  type PushAction,
  type PushResult,
} from '../sdk/types.js';

/**
 * Telegram and Discord — both official bot APIs.
 *
 * The boundary that matters is the same for both: LifeOS talks to a **bot you
 * create and control**, not to your personal account. It cannot read your
 * Telegram chats or your Discord DMs, and it says so on the card rather than
 * implying otherwise. No user tokens, no self-bots.
 */

/* -------------------------------------------------------------------------- */
/* Telegram                                                                    */
/* -------------------------------------------------------------------------- */

const TELEGRAM_API = 'https://api.telegram.org';

export const TELEGRAM_MANIFEST: ConnectorManifest = {
  id: 'telegram',
  name: 'Telegram',
  category: 'communication',
  status: 'official',
  authenticationType: 'bot-token',
  capabilities: ['read', 'write', 'polling'],
  description:
    'Ein eigener LifeOS-Bot über die offizielle Bot-API: Nachrichten, Links und Sprachnotizen an LifeOS senden sowie Erinnerungen und Berichte empfangen.',
  limitations: [
    'Liest ausschließlich Nachrichten, die an deinen LifeOS-Bot gehen — nicht dein Telegram-Konto.',
    'Gruppen erst, nachdem der Bot ausdrücklich hinzugefügt wurde.',
    'Kein User-Token, keine inoffizielle Client-Anmeldung.',
    'Telegram hält Updates nur rund 24 Stunden vor; älteres wird nicht nachgeliefert.',
  ],
  reads: [
    {
      label: 'Nachrichten an den LifeOS-Bot (Text, Absender, Zeitpunkt)',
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
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 2,
};

interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    date: number;
    text?: string;
    caption?: string;
    chat: { id: number; type: string; title?: string; username?: string };
    from?: { id: number; first_name?: string; username?: string };
    document?: { file_name?: string };
    voice?: { duration: number };
    photo?: unknown[];
  };
}

interface TelegramResponse<T> {
  ok: boolean;
  result: T;
  description?: string;
}

export class TelegramConnector extends BaseConnector {
  readonly manifest = TELEGRAM_MANIFEST;
  private readonly limiter = new RateLimiter(20, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (input.kind !== 'token') {
      return { kind: 'failed', message: 'Telegram benötigt den Bot-Token von @BotFather.' };
    }
    const token = input.token.trim();
    if (!/^\d+:[\w-]{30,}$/.test(token)) {
      return {
        kind: 'failed',
        message: 'Das sieht nicht wie ein Bot-Token aus (Format: 123456:ABC-DEF…).',
      };
    }

    try {
      const me = await this.request<TelegramResponse<TelegramUser>>(context, token, 'getMe');
      if (!me.data.ok || !me.data.result.is_bot) {
        return { kind: 'failed', message: 'Token gehört zu keinem Bot.' };
      }

      const username = me.data.result.username ?? me.data.result.first_name;
      const ref = secretRef(this.id, username);
      await context.secrets.set(ref, token, {
        label: `Telegram · @${username}`,
        connectorId: this.id,
        hint: secretHint(token),
      });

      const account = await this.createAccount(context, {
        label: `@${username}`,
        secretRef: ref,
        settings: { username, botId: me.data.result.id, updateOffset: 0 },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Telegram-Bot verbunden: @${username}`,
        dataSources: ['telegram'],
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
    const token = await this.token(context);
    if (!token) return { ...base, reachable: false, message: 'Kein Bot-Token hinterlegt' };

    try {
      const me = await this.request<TelegramResponse<TelegramUser>>(context, token, 'getMe');
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Bot @${me.data.result.username ?? me.data.result.first_name} erreichbar`,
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

  /**
   * Long-poll `getUpdates`.
   *
   * The offset is persisted on the account: Telegram only clears an update
   * once it has been acknowledged, so resuming from the stored offset is what
   * keeps the same message from arriving twice.
   */
  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.token(context);
    if (!token) return [this.emptyResult('messages', ['Kein Bot-Token hinterlegt'])];

    const offset = Number(context.account?.settings.updateOffset ?? 0);
    const limit = options.limit ?? 100;
    const warnings: string[] = [];

    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;
    let highestUpdateId = offset;

    try {
      const updates = await this.request<TelegramResponse<TelegramUpdate[]>>(
        context,
        token,
        `getUpdates?offset=${offset}&limit=${limit}&timeout=0`,
      );

      for (const update of updates.data.result ?? []) {
        highestUpdateId = Math.max(highestUpdateId, update.update_id + 1);
        const message = update.message;
        if (!message) continue;
        itemsRead += 1;

        const data = this.normalize(update, 'messages') as Omit<
          MessageRef,
          | 'id' | 'userId' | 'createdAt' | 'updatedAt'
          | 'source' | 'sourceAccountId' | 'externalId'
          | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
        > | null;
        if (!data) continue;

        const result = await context.repository.upsertExternal({
          collection: 'messages',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: `${message.chat.id}:${message.message_id}`,
          rawPayload: update,
          data,
        });
        if (result.outcome === 'created') created += 1;
        else if (result.outcome === 'updated') updated += 1;
        else unchanged += 1;
      }

      if (context.account && highestUpdateId !== offset) {
        await context.store.put('connectorAccounts', {
          ...context.account,
          settings: { ...context.account.settings, updateOffset: highestUpdateId },
          updatedAt: nowIso(),
        });
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'messages',
        itemsRead,
        created,
        updated,
        unchanged,
        cursor: String(highestUpdateId),
        hasMore: false,
        warnings,
      },
    ];
  }

  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    if (action.type !== 'send-message') {
      return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }
    const token = await this.token(context);
    if (!token) return { ok: false, message: 'Kein Bot-Token hinterlegt.' };

    const payload = action.payload as { chatId: number | string; text: string };
    const approved = await context.confirm({
      action: 'telegram.send',
      summary: 'Telegram-Nachricht senden',
      preview: `An Chat ${payload.chatId}:\n\n${payload.text}`,
      risk: 'medium',
      payload,
    });
    if (!approved) {
      await context.audit({
        action: 'telegram.send',
        summary: 'Telegram-Nachricht abgelehnt',
        dataSources: ['telegram'],
        requiredConfirmation: true,
        confirmedByUser: false,
        outcome: 'denied',
      });
      return { ok: false, message: 'Nicht gesendet.' };
    }

    try {
      const response = await this.request<TelegramResponse<{ message_id: number }>>(
        context,
        token,
        'sendMessage',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: payload.chatId,
            text: payload.text,
            disable_web_page_preview: true,
          }),
        },
      );

      await context.audit({
        action: 'telegram.send',
        summary: `Telegram-Nachricht an ${payload.chatId} gesendet`,
        dataSources: ['telegram'],
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'success',
      });
      return { ok: true, message: 'Gesendet.', externalId: String(response.data.result.message_id) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'messages') return raw;
    const update = raw as TelegramUpdate;
    const message = update.message;
    if (!message) return null;

    const attachmentCount =
      (message.document ? 1 : 0) + (message.voice ? 1 : 0) + (message.photo?.length ? 1 : 0);

    return {
      channelId: String(message.chat.id),
      channelName: message.chat.title ?? message.chat.username ?? message.chat.type,
      authorName: message.from?.username ?? message.from?.first_name ?? null,
      content: message.text ?? message.caption ?? (message.voice ? '[Sprachnotiz]' : ''),
      sentAt: new Date(message.date * 1000).toISOString(),
      direction: 'incoming' as const,
      attachmentCount,
      privacyScope: 'local-only' as const,
      metadata: {
        chatType: message.chat.type,
        hasVoice: Boolean(message.voice),
        fileName: message.document?.file_name ?? null,
      },
    };
  }

  private async token(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    return ref ? context.secrets.get(ref) : null;
  }

  private request<T>(
    context: ConnectorContext,
    token: string,
    method: string,
    init: RequestInit = {},
  ) {
    return withRetry(() =>
      requestJson<T>(`${TELEGRAM_API}/bot${token}/${method}`, {
        ...init,
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Accept: 'application/json', ...(init.headers ?? {}) },
      }),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Discord                                                                     */
/* -------------------------------------------------------------------------- */

const DISCORD_API = 'https://discord.com/api/v10';

export const DISCORD_MANIFEST: ConnectorManifest = {
  id: 'discord',
  name: 'Discord',
  category: 'communication',
  status: 'official',
  authenticationType: 'bot-token',
  capabilities: ['read', 'write', 'polling'],
  description:
    'Offizieller LifeOS-Bot für ausgewählte Server und Kanäle: markierte Nachrichten importieren, Kanäle zusammenfassen und Benachrichtigungen senden.',
  limitations: [
    'Nur Server und Kanäle, in denen der Bot ausdrücklich eingeladen wurde.',
    'Kein User-Token, kein Self-Bot — das verstößt gegen die Discord-Nutzungsbedingungen.',
    'Private Direktnachrichten außerhalb der Bot-Berechtigungen werden nicht gelesen.',
    'Discord sendet keine CORS-Header: benötigt die Desktop-App.',
  ],
  reads: [
    {
      label: 'Nachrichten in freigegebenen Kanälen (Text, Autor, Zeitpunkt)',
      entity: 'messages',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [
    {
      label: 'Benachrichtigung in einen Kanal senden',
      entity: 'messages',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [
    { scope: 'bot', reason: 'Bot in ausgewählte Server einladen', optional: false },
    { scope: 'Read Message History', reason: 'Nachrichten in freigegebenen Kanälen lesen', optional: false },
    { scope: 'Send Messages', reason: 'Benachrichtigungen senden (nur nach Bestätigung)', optional: true },
  ],
  docsUrl: 'https://discord.com/developers/docs/reference',
  setupUrl: 'https://discord.com/developers/applications',
  desktopOnly: true,
  featureFlag: null,
  pollIntervalMinutes: 10,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 2,
};

interface DiscordGuild {
  id: string;
  name: string;
}

interface DiscordChannel {
  id: string;
  name: string;
  type: number;
  guild_id?: string;
}

interface DiscordMessage {
  id: string;
  content: string;
  timestamp: string;
  channel_id: string;
  author: { id: string; username: string; bot?: boolean };
  attachments?: unknown[];
  pinned?: boolean;
}

export class DiscordConnector extends BaseConnector {
  readonly manifest = DISCORD_MANIFEST;
  private readonly limiter = new RateLimiter(30, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!context.platform.capabilities.nativeHttp) {
      return {
        kind: 'failed',
        message:
          'Discord sendet keine CORS-Header und ist aus dem Browser nicht erreichbar. Bitte die Desktop-App verwenden.',
      };
    }
    if (input.kind !== 'token') {
      return { kind: 'failed', message: 'Discord benötigt den Bot-Token deiner Anwendung.' };
    }
    const token = input.token.trim();
    if (!token) return { kind: 'failed', message: 'Kein Token angegeben.' };

    try {
      const me = await this.request<{ id: string; username: string; bot?: boolean }>(
        context,
        '/users/@me',
        token,
      );
      if (!me.data.bot) {
        return {
          kind: 'failed',
          message:
            'Das ist kein Bot-Token. LifeOS verwendet grundsätzlich keine User-Tokens — das wäre ein Verstoß gegen die Discord-Nutzungsbedingungen.',
        };
      }

      const guilds = await this.request<DiscordGuild[]>(context, '/users/@me/guilds', token);
      const ref = secretRef(this.id, me.data.username);
      await context.secrets.set(ref, token, {
        label: `Discord · ${me.data.username}`,
        connectorId: this.id,
        hint: secretHint(token),
      });

      const account = await this.createAccount(context, {
        label: me.data.username,
        secretRef: ref,
        settings: {
          botId: me.data.id,
          guilds: guilds.data.map((guild) => ({ id: guild.id, name: guild.name })),
          // Nothing is read until the user names the channels explicitly.
          watchedChannels: [] as string[],
          messageLimit: 50,
        },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Discord-Bot verbunden: ${me.data.username} (${guilds.data.length} Server)`,
        dataSources: ['discord'],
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

  /** Channels the bot can see, so the user can pick which to watch. */
  async listChannels(context: ConnectorContext, guildId: string): Promise<DiscordChannel[]> {
    const token = await this.token(context);
    if (!token) return [];
    const response = await this.request<DiscordChannel[]>(
      context,
      `/guilds/${guildId}/channels`,
      token,
    );
    // Type 0 is a regular text channel.
    return response.data.filter((channel) => channel.type === 0);
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!context.platform.capabilities.nativeHttp) {
      return { ...base, reachable: false, message: 'Benötigt die Desktop-App (kein CORS)' };
    }
    const token = await this.token(context);
    if (!token) return { ...base, reachable: false, message: 'Kein Bot-Token hinterlegt' };

    try {
      const me = await this.request<{ username: string }>(context, '/users/@me', token);
      const watched = (context.account?.settings.watchedChannels as string[] | undefined) ?? [];
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message:
          watched.length === 0
            ? `Bot ${me.data.username} verbunden — noch kein Kanal ausgewählt`
            : `Bot ${me.data.username} · ${watched.length} Kanal/Kanäle`,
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
    const token = await this.token(context);
    if (!token) return [this.emptyResult('messages', ['Kein Bot-Token hinterlegt'])];

    const watched = (context.account?.settings.watchedChannels as string[] | undefined) ?? [];
    if (watched.length === 0) {
      return [
        this.emptyResult('messages', [
          'Kein Kanal ausgewählt — LifeOS liest nichts, bevor du Kanäle freigibst.',
        ]),
      ];
    }

    const limit = options.limit ?? Number(context.account?.settings.messageLimit ?? 50);
    const warnings: string[] = [];
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    for (const channelId of watched) {
      try {
        const messages = await this.request<DiscordMessage[]>(
          context,
          `/channels/${channelId}/messages?limit=${limit}`,
          token,
        );
        itemsRead += messages.data.length;

        for (const message of messages.data) {
          const data = this.normalize(message, 'messages') as Omit<
            MessageRef,
            | 'id' | 'userId' | 'createdAt' | 'updatedAt'
            | 'source' | 'sourceAccountId' | 'externalId'
            | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
          >;

          const result = await context.repository.upsertExternal({
            collection: 'messages',
            source: this.id,
            sourceAccountId: context.account?.id ?? null,
            externalId: message.id,
            rawPayload: message,
            data,
          });
          if (result.outcome === 'created') created += 1;
          else if (result.outcome === 'updated') updated += 1;
          else unchanged += 1;
        }
      } catch (error) {
        warnings.push(`Kanal ${channelId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'messages',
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

  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    if (action.type !== 'send-message') {
      return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }
    const token = await this.token(context);
    if (!token) return { ok: false, message: 'Kein Bot-Token hinterlegt.' };

    const payload = action.payload as { channelId: string; content: string };
    const approved = await context.confirm({
      action: 'discord.send',
      summary: 'Discord-Nachricht senden',
      preview: `In Kanal ${payload.channelId}:\n\n${payload.content}`,
      risk: 'medium',
      payload,
    });
    if (!approved) {
      await context.audit({
        action: 'discord.send',
        summary: 'Discord-Nachricht abgelehnt',
        dataSources: ['discord'],
        requiredConfirmation: true,
        confirmedByUser: false,
        outcome: 'denied',
      });
      return { ok: false, message: 'Nicht gesendet.' };
    }

    try {
      const response = await this.request<{ id: string }>(
        context,
        `/channels/${payload.channelId}/messages`,
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: payload.content }),
        },
      );
      await context.audit({
        action: 'discord.send',
        summary: `Discord-Nachricht in ${payload.channelId} gesendet`,
        dataSources: ['discord'],
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'success',
      });
      return { ok: true, message: 'Gesendet.', externalId: response.data.id };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'messages') return raw;
    const message = raw as DiscordMessage;
    return {
      channelId: message.channel_id,
      channelName: null,
      authorName: message.author?.username ?? null,
      content: message.content ?? '',
      sentAt: message.timestamp,
      direction: 'incoming' as const,
      attachmentCount: message.attachments?.length ?? 0,
      privacyScope: 'local-only' as const,
      metadata: { pinned: Boolean(message.pinned), authorIsBot: Boolean(message.author?.bot) },
    };
  }

  private async token(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    return ref ? context.secrets.get(ref) : null;
  }

  private request<T>(
    context: ConnectorContext,
    path: string,
    token: string,
    init: RequestInit = {},
  ) {
    return withRetry(() =>
      requestJson<T>(`${DISCORD_API}${path}`, {
        ...init,
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: {
          // Discord requires the literal "Bot " prefix for bot tokens.
          Authorization: `Bot ${token}`,
          Accept: 'application/json',
          'User-Agent': 'LifeOS (https://github.com/lifeos, 0.1.0)',
          ...(init.headers ?? {}),
        },
      }),
    );
  }
}
