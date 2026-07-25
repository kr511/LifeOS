import type {
  CalendarAttendee,
  CalendarEvent,
  ConnectorHealth,
  ConnectorManifest,
} from '@lifeos/schemas';
import { calendarEventToEvent, nowIso } from '@lifeos/core';
import { prepareAuthorization, secretRef, verifyState } from '@lifeos/security';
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
 * Google Calendar.
 *
 * OAuth 2.0 Authorization Code flow with PKCE. Two supported setups, both
 * free:
 *
 *  1. **Desktop/Installed client** — PKCE without a client secret. The token
 *     exchange happens directly from the app.
 *  2. **Web client + Edge Function** — the client secret stays in the
 *     Supabase Edge Function, which performs the exchange. The app never
 *     sees a secret.
 *
 * Tokens are stored in the secret store; only a reference reaches the
 * account record. Every write goes through an explicit confirmation.
 *
 * Endpoints are all from Calendar API v3:
 *   GET  /calendar/v3/users/me/calendarList
 *   GET  /calendar/v3/calendars/{calendarId}/events
 *   POST /calendar/v3/calendars/{calendarId}/events
 *   PATCH/DELETE /calendar/v3/calendars/{calendarId}/events/{eventId}
 */

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const API_BASE = 'https://www.googleapis.com/calendar/v3';

export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
];

export const GOOGLE_CALENDAR_MANIFEST: ConnectorManifest = {
  id: 'google-calendar',
  name: 'Google Kalender',
  category: 'calendar',
  status: 'official',
  authenticationType: 'oauth2-pkce',
  capabilities: ['read', 'write', 'polling'],
  description:
    'Liest Termine, zeigt Tages- und Wochenansicht, erkennt freie Zeitfenster und Konflikte. Termine anlegen und ändern ist möglich — immer nur nach Bestätigung.',
  limitations: [
    'Benötigt eine eigene Google-Cloud-OAuth-Client-ID (kostenlos).',
    'Schreibaktionen werden ausschließlich nach ausdrücklicher Bestätigung ausgeführt.',
    'Kalender ohne Schreibrechte werden als schreibgeschützt markiert.',
  ],
  reads: [
    {
      label: 'Kalenderliste (Name, Zugriffsrechte)',
      entity: 'calendarEvents',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Termine (Titel, Zeit, Ort, Teilnehmerzahl)',
      entity: 'calendarEvents',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
      notes: 'Beschreibungen und Teilnehmerlisten bleiben beim Cloud-Sync lokal.',
    },
  ],
  writes: [
    {
      label: 'Termin anlegen',
      entity: 'calendarEvents',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
    {
      label: 'Termin ändern oder absagen',
      entity: 'calendarEvents',
      privacyScope: 'external',
      storage: 'remote-only',
      writesToSource: true,
      requiresConfirmation: true,
    },
  ],
  requiredScopes: [
    {
      scope: 'https://www.googleapis.com/auth/calendar.readonly',
      reason: 'Termine und Kalenderliste lesen',
      optional: false,
    },
    {
      scope: 'https://www.googleapis.com/auth/calendar.events',
      reason: 'Termine anlegen und ändern (nur nach Bestätigung)',
      optional: true,
    },
  ],
  docsUrl: 'https://developers.google.com/calendar/api/v3/reference',
  setupUrl: 'https://console.cloud.google.com/apis/credentials',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 15,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 1,
};

export interface GoogleOAuthConfig {
  clientId: string;
  redirectUri: string;
  /**
   * Optional server-side exchange endpoint (a Supabase Edge Function). When
   * set, the authorization code is exchanged there so a "Web application"
   * client secret never has to exist in the app.
   */
  tokenExchangeUrl?: string | null;
}

interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
  token_type: string;
}

interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  timeZone?: string;
}

interface GoogleEvent {
  id: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  recurringEventId?: string;
  transparency?: 'opaque' | 'transparent';
  hangoutLink?: string;
  attendees?: Array<{
    email?: string;
    displayName?: string;
    responseStatus?: string;
    organizer?: boolean;
    self?: boolean;
  }>;
}

export class GoogleCalendarConnector extends BaseConnector {
  readonly manifest = GOOGLE_CALENDAR_MANIFEST;
  private readonly limiter = new RateLimiter(30, 60_000);

  constructor(private readonly config: GoogleOAuthConfig) {
    super();
  }

  get configured(): boolean {
    return Boolean(this.config.clientId && this.config.redirectUri);
  }

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (!this.configured) {
      return {
        kind: 'failed',
        message:
          'Keine Google-Client-ID konfiguriert. Trage VITE_GOOGLE_CLIENT_ID in deine .env.local ein.',
      };
    }

    if (input.kind === 'oauth-start') {
      const prepared = await prepareAuthorization({
        authorizationEndpoint: AUTH_ENDPOINT,
        clientId: this.config.clientId,
        redirectUri: this.config.redirectUri,
        scopes: GOOGLE_CALENDAR_SCOPES,
        extraParams: {
          access_type: 'offline',
          prompt: 'consent',
          include_granted_scopes: 'true',
        },
      });
      return {
        kind: 'redirect',
        url: prepared.url,
        state: prepared.state,
        verifier: prepared.verifier,
      };
    }

    if (input.kind !== 'oauth-callback') {
      return { kind: 'failed', message: 'Google Kalender benötigt den OAuth-Ablauf.' };
    }

    const expectedState = (context.settings.oauthState as string | undefined) ?? input.state;
    try {
      verifyState(expectedState, input.state);
    } catch {
      return { kind: 'failed', message: 'OAuth-State stimmt nicht überein — Anfrage abgebrochen.' };
    }

    try {
      const tokens = await this.exchangeCode(context, input.code, input.verifier);
      const ref = secretRef(this.id, 'primary');
      await context.secrets.set(
        ref,
        JSON.stringify({
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? null,
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        }),
        { label: 'Google Kalender', connectorId: this.id, hint: null },
      );

      const calendars = await this.listCalendars(context, tokens.access_token);
      const primary = calendars.find((calendar) => calendar.primary) ?? calendars[0];

      const account = await this.createAccount(context, {
        label: primary?.summary ?? 'Google Kalender',
        secretRef: ref,
        grantedScopes: tokens.scope.split(' ').filter(Boolean),
        settings: {
          calendars: calendars.map((calendar) => ({
            id: calendar.id,
            summary: calendar.summary,
            accessRole: calendar.accessRole,
            selected: calendar.primary === true,
          })),
        },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Google Kalender verbunden (${calendars.length} Kalender)`,
        dataSources: ['google-calendar'],
        outcome: 'success',
      });

      return { kind: 'connected', account };
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof Error ? error.message : 'Token-Austausch fehlgeschlagen.',
      };
    }
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    if (!this.configured) {
      return { ...base, reachable: false, message: 'Keine Google-Client-ID konfiguriert' };
    }
    const token = await this.accessToken(context);
    if (!token) return { ...base, reachable: false, message: 'Nicht angemeldet' };

    try {
      const calendars = await this.listCalendars(context, token);
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `${calendars.length} Kalender verfügbar`,
      };
    } catch (error) {
      return {
        ...base,
        status:
          error instanceof ConnectorError && error.options.kind === 'auth' ? 'expired' : 'error',
        reachable: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.accessToken(context);
    if (!token) return [this.emptyResult('calendarEvents', ['Nicht bei Google angemeldet'])];

    const warnings: string[] = [];
    const selected = this.selectedCalendars(context);
    if (selected.length === 0) {
      return [this.emptyResult('calendarEvents', ['Kein Kalender ausgewählt'])];
    }

    const now = context.now();
    const timeMin = options.since ?? new Date(now.getTime() - 14 * 86_400_000).toISOString();
    const timeMax = new Date(now.getTime() + 60 * 86_400_000).toISOString();

    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    for (const calendar of selected) {
      try {
        const query = new URLSearchParams({
          timeMin,
          timeMax,
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: String(options.limit ?? 250),
          showDeleted: 'false',
        });
        const response = await this.request<{ items: GoogleEvent[] }>(
          context,
          `/calendars/${encodeURIComponent(calendar.id)}/events?${query.toString()}`,
          token,
        );
        const items = response.data.items ?? [];
        itemsRead += items.length;

        for (const item of items) {
          const normalized = this.normalize(item, 'calendarEvents') as ReturnType<
            GoogleCalendarConnector['toCalendarEvent']
          > | null;
          if (!normalized) continue;

          const result = await context.repository.upsertExternal({
            collection: 'calendarEvents',
            source: this.id,
            sourceAccountId: context.account?.id ?? null,
            externalId: `${calendar.id}:${item.id}`,
            rawPayload: item,
            data: {
              ...normalized,
              calendarId: calendar.id,
              calendarName: calendar.summary,
              writable: calendar.accessRole === 'writer' || calendar.accessRole === 'owner',
            },
          });

          if (result.outcome === 'created') created += 1;
          else if (result.outcome === 'updated') updated += 1;
          else unchanged += 1;

          if (result.outcome !== 'unchanged') {
            await context.store.put('events', calendarEventToEvent(result.record));
          }
        }
      } catch (error) {
        if (error instanceof ConnectorError && error.options.kind === 'auth') {
          await this.recordFailure(context, error);
          throw error;
        }
        warnings.push(
          `${calendar.summary}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'calendarEvents',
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

  /** Create / update / delete — every one behind a confirmation. */
  override async push(context: ConnectorContext, action: PushAction): Promise<PushResult> {
    const token = await this.accessToken(context);
    if (!token) return { ok: false, message: 'Nicht bei Google angemeldet.' };

    const payload = action.payload as {
      calendarId: string;
      eventId?: string;
      title: string;
      startsAt: string;
      endsAt: string;
      description?: string | null;
      location?: string | null;
    };

    const isUpdate = action.type === 'update-event';
    const isDelete = action.type === 'delete-event';
    if (!['create-event', 'update-event', 'delete-event'].includes(action.type)) {
      return { ok: false, message: `Unbekannte Aktion "${action.type}".` };
    }

    const approved = await context.confirm({
      action: 'calendar.write',
      summary: isDelete
        ? `Termin absagen: "${payload.title}"`
        : isUpdate
          ? `Termin ändern: "${payload.title}"`
          : `Termin anlegen: "${payload.title}"`,
      preview: [
        `Kalender: ${payload.calendarId}`,
        `Titel: ${payload.title}`,
        `Von: ${payload.startsAt}`,
        `Bis: ${payload.endsAt}`,
        payload.location ? `Ort: ${payload.location}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      risk: isDelete ? 'high' : 'medium',
      payload,
    });

    if (!approved) {
      await context.audit({
        action: 'calendar.write',
        summary: `Kalenderaktion abgelehnt: ${action.type}`,
        dataSources: ['google-calendar'],
        requiredConfirmation: true,
        confirmedByUser: false,
        outcome: 'denied',
      });
      return { ok: false, message: 'Aktion abgebrochen.' };
    }

    try {
      const path = `/calendars/${encodeURIComponent(payload.calendarId)}/events${
        payload.eventId ? `/${encodeURIComponent(payload.eventId)}` : ''
      }`;
      const response = await this.request<GoogleEvent>(
        context,
        path,
        token,
        isDelete
          ? { method: 'DELETE' }
          : {
              method: isUpdate ? 'PATCH' : 'POST',
              body: JSON.stringify({
                summary: payload.title,
                description: payload.description ?? undefined,
                location: payload.location ?? undefined,
                start: { dateTime: payload.startsAt },
                end: { dateTime: payload.endsAt },
              }),
              headers: { 'Content-Type': 'application/json' },
            },
      );

      await context.audit({
        action: 'calendar.write',
        summary: `Kalenderaktion ausgeführt: ${action.type} — ${payload.title}`,
        dataSources: ['google-calendar'],
        targetEntity: 'calendarEvents',
        targetEntityId: payload.eventId ?? null,
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'success',
      });

      return {
        ok: true,
        message: 'Kalender aktualisiert.',
        externalId: response.data?.id ?? payload.eventId ?? null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await context.audit({
        action: 'calendar.write',
        summary: `Kalenderaktion fehlgeschlagen: ${action.type}`,
        dataSources: ['google-calendar'],
        requiredConfirmation: true,
        confirmedByUser: true,
        outcome: 'failed',
        errorMessage: message,
      });
      return { ok: false, message };
    }
  }

  /** Google event → CalendarEvent fields (without provenance/ids). */
  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'calendarEvents') return raw;
    const event = raw as GoogleEvent;
    if (!event?.id) return null;
    return this.toCalendarEvent(event);
  }

  private toCalendarEvent(
    event: GoogleEvent,
  ): Omit<
    CalendarEvent,
    | 'id'
    | 'userId'
    | 'createdAt'
    | 'updatedAt'
    | 'source'
    | 'sourceAccountId'
    | 'externalId'
    | 'importedAt'
    | 'lastSyncedAt'
    | 'rawPayloadHash'
  > {
    const allDay = Boolean(event.start.date && !event.start.dateTime);
    const startsAt = event.start.dateTime ?? `${event.start.date}T00:00:00.000Z`;
    const endsAt = event.end.dateTime ?? `${event.end.date}T00:00:00.000Z`;

    const attendees: CalendarAttendee[] = (event.attendees ?? []).map((attendee) => ({
      email: attendee.email ?? null,
      displayName: attendee.displayName ?? null,
      responseStatus: normalizeResponse(attendee.responseStatus),
      organizer: attendee.organizer === true,
      self: attendee.self === true,
    }));

    return {
      calendarId: '',
      calendarName: null,
      title: event.summary ?? '(ohne Titel)',
      description: event.description ?? null,
      location: event.location ?? null,
      startsAt,
      endsAt,
      allDay,
      timeZone: event.start.timeZone ?? null,
      status: event.status ?? 'confirmed',
      busy: event.transparency !== 'transparent',
      recurringEventId: event.recurringEventId ?? null,
      attendees,
      conferenceUrl: event.hangoutLink ?? null,
      htmlLink: event.htmlLink ?? null,
      writable: false,
      tags: [],
      privacyScope: 'cloud-synced',
      metadata: {},
    };
  }

  /**
   * Refresh the access token. Returns false when there is no refresh token —
   * the user then simply reconnects, which is preferable to silently failing.
   */
  override async refreshAuthentication(context: ConnectorContext): Promise<boolean> {
    const ref = context.account?.secretRef;
    if (!ref) return false;
    const stored = await context.secrets.get(ref);
    if (!stored) return false;

    const tokens = JSON.parse(stored) as { refreshToken: string | null };
    if (!tokens.refreshToken) return false;

    try {
      const body = new URLSearchParams({
        client_id: this.config.clientId,
        refresh_token: tokens.refreshToken,
        grant_type: 'refresh_token',
      });
      const endpoint = this.config.tokenExchangeUrl ?? TOKEN_ENDPOINT;
      const response = await requestJson<GoogleTokenResponse>(endpoint, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      await context.secrets.set(
        ref,
        JSON.stringify({
          accessToken: response.data.access_token,
          refreshToken: response.data.refresh_token ?? tokens.refreshToken,
          expiresAt: new Date(Date.now() + response.data.expires_in * 1000).toISOString(),
        }),
        { label: 'Google Kalender', connectorId: this.id },
      );
      return true;
    } catch {
      return false;
    }
  }

  private async exchangeCode(
    context: ConnectorContext,
    code: string,
    verifier: string,
  ): Promise<GoogleTokenResponse> {
    const endpoint = this.config.tokenExchangeUrl ?? TOKEN_ENDPOINT;
    const body = new URLSearchParams({
      code,
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    });
    const response = await requestJson<GoogleTokenResponse>(endpoint, {
      connectorId: this.id,
      fetchImpl: context.fetch,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    return response.data;
  }

  private async accessToken(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    if (!ref) return null;
    const stored = await context.secrets.get(ref);
    if (!stored) return null;

    const tokens = JSON.parse(stored) as { accessToken: string; expiresAt: string };
    const expiresSoon = Date.parse(tokens.expiresAt) - Date.now() < 60_000;
    if (expiresSoon) {
      const refreshed = await this.refreshAuthentication(context);
      if (refreshed) {
        const next = await context.secrets.get(ref);
        return next ? (JSON.parse(next) as { accessToken: string }).accessToken : null;
      }
    }
    return tokens.accessToken;
  }

  private async listCalendars(
    context: ConnectorContext,
    token: string,
  ): Promise<GoogleCalendarListEntry[]> {
    const response = await this.request<{ items: GoogleCalendarListEntry[] }>(
      context,
      '/users/me/calendarList?minAccessRole=reader',
      token,
    );
    return response.data.items ?? [];
  }

  private selectedCalendars(
    context: ConnectorContext,
  ): Array<{ id: string; summary: string; accessRole: string }> {
    const configured = context.account?.settings.calendars;
    if (!Array.isArray(configured)) return [];
    return (
      configured as Array<{ id: string; summary: string; accessRole: string; selected?: boolean }>
    )
      .filter((calendar) => calendar.selected !== false)
      .map((calendar) => ({
        id: calendar.id,
        summary: calendar.summary,
        accessRole: calendar.accessRole,
      }));
  }

  private request<T>(
    context: ConnectorContext,
    path: string,
    token: string,
    init: RequestInit = {},
  ) {
    return withRetry(() =>
      requestJson<T>(`${API_BASE}${path}`, {
        ...init,
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(init.headers ?? {}),
        },
      }),
    );
  }
}

function normalizeResponse(value: string | undefined): CalendarAttendee['responseStatus'] {
  switch (value) {
    case 'accepted':
    case 'declined':
    case 'tentative':
    case 'needsAction':
      return value;
    default:
      return 'unknown';
  }
}
