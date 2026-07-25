import type { ConnectorHealth, ConnectorManifest, DevelopmentActivity } from '@lifeos/schemas';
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
 * GitHub.
 *
 * Authenticated with a fine-grained Personal Access Token that the user
 * creates and can revoke at any time — no OAuth app registration, no server
 * component, no cost. The token is stored in the OS keychain (desktop) and
 * only a reference is kept in the account record.
 *
 * Every endpoint used here is part of the documented REST API v3:
 *   GET /user
 *   GET /user/repos
 *   GET /repos/{owner}/{repo}/commits
 *   GET /repos/{owner}/{repo}/actions/runs
 *   GET /search/issues
 */

const API_BASE = 'https://api.github.com';

export const GITHUB_MANIFEST: ConnectorManifest = {
  id: 'github',
  name: 'GitHub',
  category: 'development',
  status: 'official',
  authenticationType: 'personal-access-token',
  capabilities: ['read', 'polling', 'search'],
  description:
    'Liest Repositories, Commits, Pull Requests, Issues, Actions-Status und offene Review-Anfragen und zeigt daraus deine Entwicklungsaktivität.',
  limitations: [
    'Nur lesender Zugriff in dieser Version — LifeOS schreibt nichts nach GitHub.',
    'Commits werden für die zuletzt aktualisierten Repositories geladen, nicht für alle.',
    'Private Repositories erscheinen nur, wenn der Token den entsprechenden Zugriff hat.',
  ],
  reads: [
    {
      label: 'Repositories (Name, Sichtbarkeit, letzte Aktivität)',
      entity: 'development',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
    },
    {
      label: 'Commits, Pull Requests, Issues, Reviews, Actions-Läufe',
      entity: 'development',
      privacyScope: 'cloud-synced',
      storage: 'device-and-cloud',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [
    {
      scope: 'repo:read (Contents: Read-only)',
      reason: 'Commits und Repository-Metadaten lesen',
      optional: false,
    },
    {
      scope: 'pull_requests:read',
      reason: 'Pull Requests und Review-Anfragen lesen',
      optional: true,
    },
    { scope: 'actions:read', reason: 'Status von GitHub Actions lesen', optional: true },
  ],
  docsUrl: 'https://docs.github.com/en/rest',
  setupUrl: 'https://github.com/settings/personal-access-tokens/new',
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: 30,
  // Authenticated REST allows 5000 requests/hour; we stay well below.
  rateLimit: { requests: 60, windowSeconds: 60 },
  phase: 1,
};

interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
}

interface GitHubRepo {
  id: number;
  full_name: string;
  name: string;
  private: boolean;
  html_url: string;
  default_branch: string;
  pushed_at: string | null;
  updated_at: string;
  stargazers_count: number;
  language: string | null;
}

interface GitHubCommit {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author: { name: string; email: string; date: string } | null;
  };
  stats?: { additions: number; deletions: number };
}

interface GitHubSearchIssue {
  id: number;
  number: number;
  title: string;
  state: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  draft?: boolean;
  pull_request?: { url: string };
  repository_url: string;
}

interface GitHubWorkflowRun {
  id: number;
  name: string | null;
  head_branch: string | null;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export class GitHubConnector extends BaseConnector {
  readonly manifest = GITHUB_MANIFEST;
  private readonly limiter = new RateLimiter(60, 60_000);

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (input.kind !== 'token') {
      return {
        kind: 'failed',
        message: 'GitHub benötigt einen Personal Access Token.',
      };
    }
    const token = input.token.trim();
    if (!token) return { kind: 'failed', message: 'Kein Token angegeben.' };

    try {
      const user = await this.request<GitHubUser>(context, '/user', token);
      const ref = secretRef(this.id, user.data.login);
      await context.secrets.set(ref, token, {
        label: `GitHub · ${user.data.login}`,
        connectorId: this.id,
        hint: secretHint(token),
      });

      const account = await this.createAccount(context, {
        label: user.data.login,
        secretRef: ref,
        grantedScopes: (user.headers.get('x-oauth-scopes') ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        settings: { login: user.data.login, avatarUrl: user.data.avatar_url, repositoryLimit: 10 },
      });

      await context.audit({
        action: 'connector.connect',
        summary: `GitHub verbunden als ${user.data.login}`,
        dataSources: ['github'],
        outcome: 'success',
      });

      return { kind: 'connected', account };
    } catch (error) {
      await context.audit({
        action: 'connector.connect',
        summary: 'GitHub-Verbindung fehlgeschlagen',
        dataSources: ['github'],
        outcome: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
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
      const response = await this.request<GitHubUser>(context, '/user', token);
      return {
        ...base,
        status: 'connected',
        reachable: true,
        message: `Verbunden als ${response.data.login}`,
        rateLimitRemaining: response.rateLimitRemaining,
        rateLimitResetAt: response.rateLimitResetAt,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ...base,
        status:
          error instanceof ConnectorError && error.options.kind === 'auth' ? 'expired' : 'error',
        reachable: false,
        message,
      };
    }
  }

  override async pull(context: ConnectorContext, options: PullOptions = {}): Promise<PullResult[]> {
    const token = await this.token(context);
    if (!token) {
      return [this.emptyResult('development', ['Kein GitHub-Token hinterlegt'])];
    }

    const login = String(context.account?.settings.login ?? '');
    const since =
      options.since ?? new Date(context.now().getTime() - 30 * 86_400_000).toISOString();

    const warnings: string[] = [];
    const activities: DevelopmentActivity[] = [];
    let itemsRead = 0;

    try {
      // --- repositories -------------------------------------------------
      const repos = await this.request<GitHubRepo[]>(
        context,
        '/user/repos?sort=pushed&direction=desc&per_page=30&affiliation=owner,collaborator,organization_member',
        token,
      );
      itemsRead += repos.data.length;

      const repositoryLimit = Number(context.account?.settings.repositoryLimit ?? 10);
      const activeRepos = repos.data
        .filter((repo) => repo.pushed_at && repo.pushed_at >= since)
        .slice(0, repositoryLimit);

      // --- commits per active repository --------------------------------
      for (const repo of activeRepos) {
        try {
          const commits = await this.request<GitHubCommit[]>(
            context,
            `/repos/${repo.full_name}/commits?per_page=20&since=${encodeURIComponent(since)}${
              login ? `&author=${encodeURIComponent(login)}` : ''
            }`,
            token,
          );
          itemsRead += commits.data.length;
          for (const commit of commits.data) {
            const occurredAt = commit.commit.author?.date ?? nowIso();
            activities.push(
              this.toActivity({
                externalId: `commit:${commit.sha}`,
                kind: 'commit',
                repository: repo.full_name,
                title: commit.commit.message.split('\n')[0] ?? commit.sha.slice(0, 7),
                url: commit.html_url,
                occurredAt,
                conclusion: 'success',
                branch: repo.default_branch,
                raw: commit,
              }),
            );
          }
        } catch (error) {
          warnings.push(
            `${repo.full_name}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }

        // --- workflow runs ---------------------------------------------
        try {
          const runs = await this.request<{ workflow_runs: GitHubWorkflowRun[] }>(
            context,
            `/repos/${repo.full_name}/actions/runs?per_page=5`,
            token,
          );
          const workflowRuns = runs.data.workflow_runs ?? [];
          itemsRead += workflowRuns.length;
          for (const run of workflowRuns) {
            activities.push(
              this.toActivity({
                externalId: `run:${run.id}`,
                kind: 'workflow-run',
                repository: repo.full_name,
                title: run.name ?? 'Workflow',
                url: run.html_url,
                occurredAt: run.created_at,
                conclusion: normalizeConclusion(run.status, run.conclusion),
                branch: run.head_branch,
                raw: run,
              }),
            );
          }
        } catch (error) {
          // Actions may simply be disabled for this repository — not an error.
          warnings.push(
            `${repo.full_name} (Actions): ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }

      // --- pull requests and review requests ----------------------------
      if (login) {
        for (const [query, kind] of [
          [`author:${login}+type:pr+updated:>=${since.slice(0, 10)}`, 'pull-request'],
          [`review-requested:${login}+type:pr+state:open`, 'review-request'],
          [`assignee:${login}+type:issue+state:open`, 'issue'],
        ] as const) {
          try {
            const search = await this.request<{ items: GitHubSearchIssue[] }>(
              context,
              `/search/issues?q=${query}&per_page=20&sort=updated`,
              token,
            );
            const items = search.data.items ?? [];
            itemsRead += items.length;
            for (const item of items) {
              activities.push(
                this.toActivity({
                  externalId: `${kind}:${item.id}`,
                  kind,
                  repository: repositoryFromUrl(item.repository_url),
                  title: item.title,
                  number: item.number,
                  url: item.html_url,
                  occurredAt: item.updated_at,
                  state: item.state,
                  conclusion: item.state === 'open' ? 'pending' : 'success',
                  raw: item,
                }),
              );
            }
          } catch (error) {
            warnings.push(
              `Suche "${kind}": ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      } else {
        warnings.push('Kein GitHub-Login bekannt — Pull Requests und Reviews wurden übersprungen.');
      }
    } catch (error) {
      await this.recordFailure(context, error);
      throw error;
    }

    // --- persist ---------------------------------------------------------
    let created = 0;
    let updated = 0;
    let unchanged = 0;

    for (const activity of activities) {
      const {
        id: _id,
        userId: _userId,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        source: _source,
        sourceAccountId: _accountId,
        externalId,
        importedAt: _importedAt,
        lastSyncedAt: _lastSyncedAt,
        rawPayloadHash: _hash,
        ...data
      } = activity;

      const result = await context.repository.upsertExternal({
        collection: 'development',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId,
        rawPayload: activity.metadata.raw,
        data,
      });

      if (result.outcome === 'created') created += 1;
      else if (result.outcome === 'updated') updated += 1;
      else unchanged += 1;

      if (result.outcome !== 'unchanged') {
        await context.store.put('events', developmentToEvent(result.record));
      }
    }

    await this.recordSuccess(context, itemsRead);
    await context.audit({
      action: 'connector.pull',
      summary: `GitHub synchronisiert: ${activities.length} Aktivitäten`,
      dataSources: ['github'],
      outcome: 'success',
    });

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
    return raw;
  }

  private toActivity(input: {
    externalId: string;
    kind: DevelopmentActivity['kind'];
    repository: string;
    title: string;
    url: string;
    occurredAt: string;
    conclusion: DevelopmentActivity['conclusion'];
    number?: number | null;
    state?: string | null;
    branch?: string | null;
    raw: unknown;
  }): DevelopmentActivity {
    const timestamp = nowIso();
    return {
      id: '',
      userId: 'local',
      source: this.id,
      sourceAccountId: null,
      externalId: input.externalId,
      importedAt: timestamp,
      lastSyncedAt: timestamp,
      rawPayloadHash: null,
      kind: input.kind,
      repository: input.repository,
      title: input.title,
      number: input.number ?? null,
      state: input.state ?? null,
      conclusion: input.conclusion,
      branch: input.branch ?? null,
      url: input.url,
      occurredAt: input.occurredAt,
      additions: null,
      deletions: null,
      environment: null,
      privacyScope: 'cloud-synced',
      metadata: { raw: input.raw },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  private async token(context: ConnectorContext): Promise<string | null> {
    const ref = context.account?.secretRef;
    if (!ref) return null;
    return context.secrets.get(ref);
  }

  private request<T>(context: ConnectorContext, path: string, token: string) {
    return withRetry(() =>
      requestJson<T>(`${API_BASE}${path}`, {
        connectorId: this.id,
        fetchImpl: context.fetch,
        rateLimiter: this.limiter,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'LifeOS',
        },
      }),
    );
  }
}

function normalizeConclusion(
  status: string,
  conclusion: string | null,
): DevelopmentActivity['conclusion'] {
  if (status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success':
      return 'success';
    case 'failure':
    case 'timed_out':
      return 'failure';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

function repositoryFromUrl(repositoryUrl: string): string {
  // https://api.github.com/repos/owner/name → owner/name
  const parts = repositoryUrl.split('/repos/');
  return parts[1] ?? repositoryUrl;
}
