import type {
  ConnectorHealth,
  ConnectorManifest,
  DevelopmentActivity,
} from '@lifeos/schemas';
import { developmentToEvent, nowIso } from '@lifeos/core';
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
} from '../sdk/types.js';

/**
 * Vercel and Supabase — both read-only, both authenticated with a personal
 * access token the user creates and can revoke.
 *
 * They share enough shape to sit in one file: token auth, a project list, and
 * a projection onto `DevelopmentActivity` so deployments and project health
 * land on the same timeline as commits.
 */

/* -------------------------------------------------------------------------- */
/* Vercel                                                                      */
/* -------------------------------------------------------------------------- */

const VERCEL_API = 'https://api.vercel.com';

export const VERCEL_MANIFEST: ConnectorManifest = {
  id: 'vercel',
  name: 'Vercel',
  category: 'infrastructure',
  status: 'official',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Zeigt Projekte, Deployments, Status, Deployment-URLs sowie Buildfehler und Logs für Produktion und Preview.',
  limitations: [
    'Nur lesend — LifeOS löst keine Deployments aus und bricht keine ab.',
    'Build-Logs werden nur für fehlgeschlagene Deployments geladen und bleiben lokal.',
    'Benötigt einen persönlichen Vercel-Access-Token.',
  ],
  reads: [
    {
      label: 'Projekte und Deployments (Status, URL, Zeitpunkt, Branch)',
      entity: 'development',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Build-Logs fehlgeschlagener Deployments',
      entity: 'development',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
      notes: 'Logs können Umgebungsdetails enthalten und bleiben deshalb lokal.',
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'read:project', reason: 'Projekte auflisten', optional: false },
    { scope: 'read:deployment', reason: 'Deployments und Status lesen', optional: false },
  ],
  docsUrl: 'https://vercel.com/docs/rest-api',
  setupUrl: 'https://vercel.com/account/tokens',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 15,
  rateLimit: { requests: 30, windowSeconds: 60 },
  phase: 2,
};

interface VercelProject {
  id: string;
  name: string;
  framework: string | null;
  updatedAt: number;
  link?: { type?: string; repo?: string; org?: string };
}

interface VercelDeployment {
  uid: string;
  name: string;
  url: string;
  created: number;
  state: 'BUILDING' | 'ERROR' | 'INITIALIZING' | 'QUEUED' | 'READY' | 'CANCELED';
  target: string | null;
  meta?: Record<string, string>;
  projectId?: string;
}

export class VercelConnector extends BaseConnector {
  readonly manifest = VERCEL_MANIFEST;
  private readonly limiter = new RateLimiter(30, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (input.kind !== 'token') {
      return { kind: 'failed', message: 'Vercel benötigt einen Access-Token.' };
    }
    const token = input.token.trim();
    if (!token) return { kind: 'failed', message: 'Kein Token angegeben.' };

    try {
      const user = await this.request<{ user: { username: string; email: string } }>(
        context,
        '/v2/user',
        token,
      );
      const login = user.data.user?.username ?? 'vercel';
      const ref = secretRef(this.id, login);
      await context.secrets.set(ref, token, {
        label: `Vercel · ${login}`,
        connectorId: this.id,
        hint: secretHint(token),
      });

      const account = await this.createAccount(context, {
        label: login,
        secretRef: ref,
        settings: { username: login, deploymentLimit: 30 },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Vercel verbunden als ${login}`,
        dataSources: ['vercel'],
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
    if (!token) return { ...base, reachable: false, message: 'Kein Token hinterlegt' };

    try {
      const projects = await this.request<{ projects: VercelProject[] }>(
        context,
        '/v9/projects?limit=1',
        token,
      );
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Verbunden · ${projects.data.projects?.length ?? 0} Projekt(e) sichtbar`,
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
    if (!token) return [this.emptyResult('development', ['Kein Vercel-Token hinterlegt'])];

    const warnings: string[] = [];
    const limit = options.limit ?? Number(context.account?.settings.deploymentLimit ?? 30);
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    try {
      const deployments = await this.request<{ deployments: VercelDeployment[] }>(
        context,
        `/v6/deployments?limit=${limit}`,
        token,
      );
      const items = deployments.data.deployments ?? [];
      itemsRead = items.length;

      for (const deployment of items) {
        const data = this.normalize(deployment, 'development') as Omit<
          DevelopmentActivity,
          | 'id' | 'userId' | 'createdAt' | 'updatedAt'
          | 'source' | 'sourceAccountId' | 'externalId'
          | 'importedAt' | 'lastSyncedAt' | 'rawPayloadHash'
        >;

        // A failed build is the one case where the log is genuinely useful.
        if (deployment.state === 'ERROR') {
          const log = await this.buildLog(context, token, deployment.uid).catch(() => null);
          if (log) data.metadata = { ...data.metadata, buildLog: log };
        }

        const result = await context.repository.upsertExternal({
          collection: 'development',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: `deployment:${deployment.uid}`,
          rawPayload: deployment,
          data,
        });

        if (result.outcome === 'created') created += 1;
        else if (result.outcome === 'updated') updated += 1;
        else unchanged += 1;

        if (result.outcome !== 'unchanged') {
          await context.store.put('events', developmentToEvent(result.record));
        }
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'development',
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

  override normalize(raw: unknown, entity: string): unknown {
    if (entity !== 'development') return raw;
    const deployment = raw as VercelDeployment;

    return {
      kind: 'deployment' as const,
      repository: deployment.meta?.githubRepo ?? deployment.name,
      title: `${deployment.name} · ${deployment.target ?? 'preview'}`,
      number: null,
      state: deployment.state,
      conclusion: normalizeVercelState(deployment.state),
      branch: deployment.meta?.githubCommitRef ?? null,
      url: deployment.url ? `https://${deployment.url}` : null,
      occurredAt: new Date(deployment.created).toISOString(),
      additions: null,
      deletions: null,
      environment: deployment.target ?? 'preview',
      privacyScope: 'cloud-synced' as const,
      metadata: {
        commitMessage: deployment.meta?.githubCommitMessage ?? null,
        deploymentUrl: deployment.url ?? null,
      },
    };
  }

  /** Last lines of a failed build, kept local. */
  private async buildLog(
    context: ConnectorContext,
    token: string,
    deploymentId: string,
  ): Promise<string | null> {
    const response = await this.request<Array<{ type?: string; payload?: { text?: string } }>>(
      context,
      `/v3/deployments/${deploymentId}/events?limit=100`,
      token,
    );
    const lines = (response.data ?? [])
      .map((event) => event.payload?.text?.trimEnd())
      .filter((line): line is string => Boolean(line));
    return lines.length > 0 ? lines.slice(-40).join('\n') : null;
  }

  private async token(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    return ref ? context.secrets.get(ref) : null;
  }

  private request<T>(context: ConnectorContext, path: string, token: string) {
    return withRetry(() =>
      requestJson<T>(`${VERCEL_API}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }),
    );
  }
}

export function normalizeVercelState(state: VercelDeployment['state']): DevelopmentActivity['conclusion'] {
  switch (state) {
    case 'READY':
      return 'success';
    case 'ERROR':
      return 'failure';
    case 'CANCELED':
      return 'cancelled';
    case 'BUILDING':
    case 'QUEUED':
    case 'INITIALIZING':
      return 'pending';
    default:
      return 'unknown';
  }
}

/* -------------------------------------------------------------------------- */
/* Supabase Management                                                         */
/* -------------------------------------------------------------------------- */

const SUPABASE_API = 'https://api.supabase.com';

export const SUPABASE_MANIFEST: ConnectorManifest = {
  id: 'supabase',
  name: 'Supabase',
  category: 'infrastructure',
  status: 'official',
  authenticationType: 'api-key',
  capabilities: ['read', 'polling'],
  description:
    'Zeigt deine Supabase-Projekte, deren Status, Region, Datenbank-Version und die bereitgestellten Edge Functions.',
  limitations: [
    'Nur lesend — LifeOS verändert keine Projekte und führt kein SQL aus.',
    'Benötigt einen persönlichen Access-Token der Management-API.',
    'Der Service-Role-Key wird niemals angefragt oder gespeichert.',
    'Inhalte deiner Datenbanktabellen werden nicht gelesen.',
  ],
  reads: [
    {
      label: 'Projekte (Name, Status, Region, Datenbank-Version)',
      entity: 'development',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Edge Functions (Name, Status, Version)',
      entity: 'development',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    { scope: 'projects:read', reason: 'Projektzustand lesen', optional: false },
    { scope: 'functions:read', reason: 'Edge Functions auflisten', optional: true },
  ],
  docsUrl: 'https://supabase.com/docs/reference/api/introduction',
  setupUrl: 'https://supabase.com/dashboard/account/tokens',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 30,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 2,
};

interface SupabaseProject {
  id: string;
  name: string;
  region: string;
  status: string;
  created_at: string;
  database?: { version?: string; host?: string };
}

interface SupabaseFunction {
  id: string;
  slug: string;
  name: string;
  status: string;
  version: number;
  updated_at: number;
}

export class SupabaseConnector extends BaseConnector {
  readonly manifest = SUPABASE_MANIFEST;
  private readonly limiter = new RateLimiter(20, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (input.kind !== 'token') {
      return { kind: 'failed', message: 'Supabase benötigt einen Management-Access-Token.' };
    }
    const token = input.token.trim();
    if (!token) return { kind: 'failed', message: 'Kein Token angegeben.' };

    try {
      const projects = await this.request<SupabaseProject[]>(context, '/v1/projects', token);
      const ref = secretRef(this.id, 'management');
      await context.secrets.set(ref, token, {
        label: 'Supabase Management',
        connectorId: this.id,
        hint: secretHint(token),
      });

      const account = await this.createAccount(context, {
        label: `${projects.data.length} Projekt(e)`,
        secretRef: ref,
        settings: { projectCount: projects.data.length },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `Supabase verbunden (${projects.data.length} Projekte)`,
        dataSources: ['supabase'],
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
    if (!token) return { ...base, reachable: false, message: 'Kein Token hinterlegt' };

    try {
      const projects = await this.request<SupabaseProject[]>(context, '/v1/projects', token);
      const unhealthy = projects.data.filter(
        (project) => project.status !== 'ACTIVE_HEALTHY',
      ).length;
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message:
          unhealthy > 0
            ? `${projects.data.length} Projekte, ${unhealthy} nicht gesund`
            : `${projects.data.length} Projekte, alle gesund`,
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
    const token = await this.token(context);
    if (!token) return [this.emptyResult('development', ['Kein Supabase-Token hinterlegt'])];

    const warnings: string[] = [];
    let itemsRead = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    try {
      const projects = await this.request<SupabaseProject[]>(context, '/v1/projects', token);
      itemsRead = projects.data.length;

      for (const project of projects.data) {
        let functionCount: number | null = null;
        try {
          const functions = await this.request<SupabaseFunction[]>(
            context,
            `/v1/projects/${project.id}/functions`,
            token,
          );
          functionCount = functions.data.length;
        } catch {
          // Functions may not be enabled for the project — not an error.
          warnings.push(`${project.name}: Edge Functions nicht abrufbar`);
        }

        const healthy = project.status === 'ACTIVE_HEALTHY';
        const result = await context.repository.upsertExternal({
          collection: 'development',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: `project:${project.id}`,
          rawPayload: project,
          data: {
            kind: 'deployment',
            repository: project.name,
            title: `Supabase · ${project.name} (${project.region})`,
            number: null,
            state: project.status,
            conclusion: healthy ? 'success' : 'failure',
            branch: null,
            url: `https://supabase.com/dashboard/project/${project.id}`,
            occurredAt: project.created_at,
            additions: null,
            deletions: null,
            environment: 'supabase',
            privacyScope: 'local-only',
            metadata: {
              status: project.status,
              region: project.region,
              databaseVersion: project.database?.version ?? null,
              edgeFunctions: functionCount,
            },
          },
        });

        if (result.outcome === 'created') created += 1;
        else if (result.outcome === 'updated') updated += 1;
        else unchanged += 1;
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    await this.recordSuccess(context, itemsRead);
    return [
      {
        entity: 'development',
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

  private async token(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    return ref ? context.secrets.get(ref) : null;
  }

  private request<T>(context: ConnectorContext, path: string, token: string) {
    return withRetry(() =>
      requestJson<T>(`${SUPABASE_API}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }),
    );
  }
}
