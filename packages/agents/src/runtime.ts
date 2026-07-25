import type {
  AgentDefinition,
  AgentTool,
  DataScope,
  Memory,
  Task,
} from '@lifeos/schemas';
import {
  createId,
  nowIso,
  rankTasks,
  taskStats,
  buildDayAgenda,
  dailyValue,
  toDayKey,
  type GlobalSearchIndex,
  type LifeOsStore,
} from '@lifeos/core';
import { checkPermission, describeDenial, requiresConfirmation } from './permissions.js';
import { getTool } from './tools.js';
import type { AuditLogger } from './audit.js';

/**
 * Agent runtime.
 *
 * This is the only path through which an agent touches anything. Four things
 * happen for every call, in this order and without exception:
 *
 *   1. the tool is resolved from the catalogue — an unknown id is refused
 *   2. {@link checkPermission} gates level, data scope and allow-list
 *   3. anything side-effecting asks the user, with a preview of the exact change
 *   4. an audit row is written, whatever the outcome, including denials
 *
 * The handlers below are ordinary deterministic functions. A language model
 * never executes anything: it can only propose, and the proposal has to come
 * back through here to have any effect.
 */

export interface ConfirmationRequest {
  action: string;
  summary: string;
  preview: string;
  risk: 'low' | 'medium' | 'high';
  payload?: unknown;
}

export interface AgentRuntimeDeps {
  store: LifeOsStore;
  audit: AuditLogger;
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  /** Routes tool calls that need a connector (vault write, message send). */
  runConnectorAction?: (
    connectorId: string,
    action: string,
    payload: unknown,
  ) => Promise<{ ok: boolean; message?: string }>;
  search?: GlobalSearchIndex;
  userId?: string;
  now?: () => Date;
}

export type ToolOutcome =
  | { status: 'ok'; message: string; data?: unknown; producedId?: string }
  | { status: 'denied'; message: string }
  | { status: 'cancelled'; message: string }
  | { status: 'failed'; message: string };

export interface ToolInvocation {
  toolId: string;
  input?: Record<string, unknown>;
}

interface HandlerContext {
  deps: Required<Pick<AgentRuntimeDeps, 'store' | 'audit' | 'confirm'>> & AgentRuntimeDeps;
  agent: AgentDefinition;
  tool: AgentTool;
  input: Record<string, unknown>;
  now: Date;
  userId: string;
}

type ToolHandler = (context: HandlerContext) => Promise<ToolOutcome>;

export class AgentRuntime {
  constructor(private readonly deps: AgentRuntimeDeps) {}

  /** Which tools this agent can actually reach, with the reason when it cannot. */
  availableTools(agent: AgentDefinition): Array<{
    tool: AgentTool;
    allowed: boolean;
    requiresConfirmation: boolean;
    reason: string | null;
    implemented: boolean;
  }> {
    return agent.allowedTools
      .map((toolId) => getTool(toolId))
      .filter((tool): tool is AgentTool => tool !== null)
      .map((tool) => {
        const check = checkPermission(agent, tool);
        return {
          tool,
          allowed: check.allowed,
          requiresConfirmation: requiresConfirmation(tool),
          reason: check.allowed ? null : describeDenial(check.denial),
          implemented: tool.id in HANDLERS,
        };
      });
  }

  async execute(agent: AgentDefinition, invocation: ToolInvocation): Promise<ToolOutcome> {
    const startedAt = Date.now();
    const now = this.deps.now?.() ?? new Date();
    const userId = this.deps.userId ?? 'local';

    const tool = getTool(invocation.toolId);
    if (!tool) {
      const message = `Unbekanntes Werkzeug "${invocation.toolId}".`;
      await this.record(agent, invocation.toolId, [], message, 'denied', false, false, startedAt);
      return { status: 'denied', message };
    }

    const check = checkPermission(agent, tool);
    if (!check.allowed) {
      const message = describeDenial(check.denial);
      await this.record(
        agent,
        tool.id,
        tool.dataScopes,
        message,
        'denied',
        false,
        false,
        startedAt,
        tool,
      );
      return { status: 'denied', message };
    }

    const handler = HANDLERS[tool.id];
    if (!handler) {
      const message = `"${tool.name}" ist noch nicht implementiert und tut deshalb nichts.`;
      await this.record(
        agent,
        tool.id,
        tool.dataScopes,
        message,
        'failed',
        false,
        false,
        startedAt,
        tool,
      );
      return { status: 'failed', message };
    }

    const input = invocation.input ?? {};

    // Confirmation happens before the handler runs, never after: a user who
    // declines must find nothing changed.
    let confirmed = false;
    if (check.requiresConfirmation) {
      confirmed = await this.deps.confirm({
        action: tool.id,
        summary: `${agent.name}: ${tool.name}`,
        preview: previewFor(tool, input),
        risk: tool.sideEffecting ? 'high' : 'medium',
        payload: input,
      });
      if (!confirmed) {
        const message = 'Vom Nutzer abgelehnt — es wurde nichts ausgeführt.';
        await this.record(
          agent,
          tool.id,
          tool.dataScopes,
          message,
          'cancelled',
          true,
          false,
          startedAt,
          tool,
        );
        return { status: 'cancelled', message };
      }
    }

    try {
      const outcome = await handler({
        deps: this.deps as HandlerContext['deps'],
        agent,
        tool,
        input,
        now,
        userId,
      });
      await this.record(
        agent,
        tool.id,
        tool.dataScopes,
        outcome.message,
        outcome.status === 'ok' ? 'success' : outcome.status === 'denied' ? 'denied' : 'failed',
        check.requiresConfirmation,
        confirmed,
        startedAt,
        tool,
        outcome.status === 'ok' ? outcome.producedId : undefined,
      );
      return outcome;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.record(
        agent,
        tool.id,
        tool.dataScopes,
        message,
        'failed',
        check.requiresConfirmation,
        confirmed,
        startedAt,
        tool,
      );
      return { status: 'failed', message };
    }
  }

  private async record(
    agent: AgentDefinition,
    action: string,
    dataSources: DataScope[] | string[],
    summary: string,
    outcome: 'success' | 'failed' | 'denied' | 'cancelled',
    requiredConfirmation: boolean,
    confirmedByUser: boolean,
    startedAt: number,
    tool?: AgentTool,
    targetEntityId?: string,
  ): Promise<void> {
    await this.deps.audit.record({
      actor: agent.id,
      actorType: 'agent',
      action,
      summary,
      dataSources: [...dataSources],
      permissionLevel: tool?.requiredLevel ?? agent.maxPermissionLevel,
      requiredConfirmation,
      confirmedByUser,
      outcome,
      durationMs: Date.now() - startedAt,
      ...(targetEntityId ? { targetEntityId } : {}),
    });
  }
}

/** What the confirmation dialog shows. Never a summary — the actual content. */
function previewFor(tool: AgentTool, input: Record<string, unknown>): string {
  const entries = Object.entries(input);
  if (entries.length === 0) return `${tool.name} — keine Parameter.`;
  return entries
    .map(([key, value]) => {
      const rendered =
        typeof value === 'string'
          ? value
          : value === null || value === undefined
            ? '—'
            : JSON.stringify(value, null, 2);
      return `${key}: ${rendered.length > 800 ? `${rendered.slice(0, 800)}…` : rendered}`;
    })
    .join('\n');
}

/* -------------------------------------------------------------------------- */
/* Handlers                                                                    */
/* -------------------------------------------------------------------------- */

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

const HANDLERS: Record<string, ToolHandler> = {
  'tasks.list': async ({ deps, now }) => {
    const tasks = await deps.store.list('tasks', { limit: 500 });
    const stats = taskStats(tasks, now);
    const ranked = rankTasks(tasks, now).slice(0, 20);
    return {
      status: 'ok',
      message: `${stats.open} offen, ${stats.overdue} überfällig, ${stats.dueToday} heute fällig`,
      data: {
        stats,
        tasks: ranked.map((entry) => ({
          id: entry.task.id,
          title: entry.task.title,
          priority: entry.task.priority,
          dueAt: entry.task.dueAt,
          reasons: entry.reasons,
        })),
      },
    };
  },

  'calendar.list': async ({ deps, now }) => {
    const events = await deps.store.list('calendarEvents', { limit: 500 });
    const agenda = buildDayAgenda(events, now, now);
    return {
      status: 'ok',
      message: `${agenda.events.length} Termin(e), ${agenda.freeSlots.length} freie Fenster, ${agenda.conflicts.length} Konflikt(e)`,
      data: agenda,
    };
  },

  'documents.search': async ({ deps, input }) => {
    const query = text(input.query).trim();
    if (!query) return { status: 'failed', message: 'Keine Suchanfrage übergeben.' };
    if (!deps.search) {
      return { status: 'failed', message: 'Der Suchindex steht in diesem Kontext nicht bereit.' };
    }
    const response = deps.search.search({
      query,
      entities: ['document', 'note', 'memory'],
      limit: 20,
    });
    return {
      status: 'ok',
      message: `${response.results.length} Treffer für „${query}“`,
      data: response.results.map((result) => ({
        title: result.title,
        snippet: result.snippet,
        source: result.source,
        path: result.path,
      })),
    };
  },

  'metrics.read': async ({ deps, now, input }) => {
    const samples = await deps.store.list('metrics', { limit: 5000 });
    const requested = Array.isArray(input.metrics)
      ? (input.metrics as string[])
      : ['calories', 'protein-grams', 'steps', 'sleep-minutes', 'body-weight-kg'];
    const values = requested
      .map((metricType) => ({
        metricType,
        value: dailyValue(samples, metricType as never, now),
      }))
      .filter((entry) => entry.value !== null);
    return {
      status: 'ok',
      message:
        values.length > 0
          ? `${values.length} Kennzahl(en) für ${toDayKey(now)}`
          : `Für ${toDayKey(now)} sind keine Werte erfasst.`,
      data: values,
    };
  },

  'health.read': async (context) => HANDLERS['metrics.read']!(context),

  'finance.read': async ({ deps }) => {
    const transactions = await deps.store.list('transactions', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit: 100,
    });
    const income = transactions
      .filter((entry) => entry.direction === 'income')
      .reduce((sum, entry) => sum + entry.amountMinor, 0);
    const expense = transactions
      .filter((entry) => entry.direction === 'expense')
      .reduce((sum, entry) => sum + entry.amountMinor, 0);
    return {
      status: 'ok',
      message: `${transactions.length} Transaktion(en), Saldo ${((income - expense) / 100).toFixed(2)}`,
      data: { count: transactions.length, incomeMinor: income, expenseMinor: expense },
    };
  },

  'development.read': async ({ deps }) => {
    const activity = await deps.store.list('development', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit: 100,
    });
    const failing = activity.filter((item) => item.conclusion === 'failure');
    return {
      status: 'ok',
      message: `${activity.length} Aktivität(en), davon ${failing.length} fehlgeschlagen`,
      data: activity.slice(0, 25).map((item) => ({
        kind: item.kind,
        repository: item.repository,
        title: item.title,
        conclusion: item.conclusion,
        occurredAt: item.occurredAt,
      })),
    };
  },

  'media.read': async ({ deps }) => {
    const [media, games] = await Promise.all([
      deps.store.list('media', { sort: { key: 'occurredAt', direction: 'desc' }, limit: 100 }),
      deps.store.list('games', { limit: 100 }),
    ]);
    return {
      status: 'ok',
      message: `${media.length} Medieneintrag/-einträge, ${games.length} Spiel(e)`,
      data: { media: media.slice(0, 25), games: games.slice(0, 25) },
    };
  },

  'email.list': async ({ deps }) => {
    const emails = await deps.store.list('emails', {
      where: (email) => email.unread,
      sort: { key: 'receivedAt', direction: 'desc' },
      limit: 50,
    });
    return {
      status: 'ok',
      // Bodies are never loaded here — Gmail is pulled with metadata only, so
      // there is nothing to leak into a prompt even by accident.
      message: `${emails.length} ungelesene Nachricht(en) (nur Kopfdaten)`,
      data: emails.map((email) => ({
        from: email.fromName ?? email.fromAddress,
        subject: email.subject,
        receivedAt: email.receivedAt,
        important: email.important,
      })),
    };
  },

  'memory.read': async ({ deps }) => {
    const memories = await deps.store.list('memories', {
      where: (memory) => memory.confirmedByUser,
      limit: 100,
    });
    return {
      status: 'ok',
      message: `${memories.length} bestätigte Erinnerung(en)`,
      data: memories.map((memory) => ({ title: memory.title, content: memory.content })),
    };
  },

  'habits.read': async ({ deps, now }) => {
    const [habits, entries] = await Promise.all([
      deps.store.list('habits', { where: (habit) => habit.active, limit: 100 }),
      deps.store.list('habitEntries', { where: (entry) => entry.date === toDayKey(now), limit: 200 }),
    ]);
    const done = new Set(entries.map((entry) => entry.habitId));
    return {
      status: 'ok',
      message: `${done.size} von ${habits.length} Gewohnheit(en) heute erledigt`,
      data: habits.map((habit) => ({ name: habit.name, doneToday: done.has(habit.id) })),
    };
  },

  /* ------------------------------- suggest ------------------------------ */

  'tasks.suggest': async ({ deps, now }) => {
    const [tasks, events] = await Promise.all([
      deps.store.list('tasks', { limit: 500 }),
      deps.store.list('calendarEvents', { limit: 300 }),
    ]);
    const ranked = rankTasks(tasks, now).slice(0, 5);
    const agenda = buildDayAgenda(events, now, now);
    return {
      status: 'ok',
      message: `${ranked.length} Vorschlag/Vorschläge — nichts wurde angelegt.`,
      data: {
        suggestions: ranked.map((entry) => ({
          title: entry.task.title,
          why: entry.reasons.join(', ') || 'nach Priorität',
        })),
        freeSlots: agenda.freeSlots,
      },
    };
  },

  'plan.suggest': async ({ deps, now }) => {
    const [tasks, events] = await Promise.all([
      deps.store.list('tasks', { limit: 500 }),
      deps.store.list('calendarEvents', { limit: 300 }),
    ]);
    const agenda = buildDayAgenda(events, now, now);
    const ranked = rankTasks(tasks, now);

    // Fill the free windows in order; a slot that cannot hold the next task is
    // left empty rather than being overbooked.
    const plan: Array<{ startsAt: string; endsAt: string; title: string }> = [];
    const queue = [...ranked];
    for (const slot of agenda.freeSlots) {
      const minutes = Math.round(
        (Date.parse(slot.endsAt) - Date.parse(slot.startsAt)) / 60_000,
      );
      const next = queue.find((entry) => (entry.task.estimateMinutes ?? 30) <= minutes);
      if (!next) continue;
      queue.splice(queue.indexOf(next), 1);
      plan.push({ startsAt: slot.startsAt, endsAt: slot.endsAt, title: next.task.title });
    }

    return {
      status: 'ok',
      message:
        plan.length > 0
          ? `Vorschlag für ${plan.length} Zeitfenster — es wurde nichts eingetragen.`
          : 'Keine freien Fenster, die zu einer offenen Aufgabe passen.',
      data: { plan, unplaced: queue.slice(0, 10).map((entry) => entry.task.title) },
    };
  },

  'report.generate': async ({ deps, now }) => {
    const summaries = await deps.store.list('summaries', {
      sort: { key: 'date', direction: 'desc' },
      limit: 7,
    });
    return {
      status: 'ok',
      message: `${summaries.length} Tageszusammenfassung(en) bis ${toDayKey(now)}`,
      data: summaries.map((summary) => ({ date: summary.date, headline: summary.headline })),
    };
  },

  /* -------------------------------- draft ------------------------------- */

  'note.draft': async ({ input }) => {
    const title = text(input.title, 'Entwurf');
    const body = text(input.body);
    return {
      status: 'ok',
      // A draft is returned, never written. Saving it is a separate, confirmed
      // action through the Obsidian connector.
      message: 'Entwurf erstellt — er wurde nicht gespeichert.',
      data: { title, markdown: `# ${title}\n\n${body}\n` },
    };
  },

  'email.draft': async ({ input }) => {
    const to = text(input.to);
    const subject = text(input.subject, '(kein Betreff)');
    const body = text(input.body);
    if (!to) return { status: 'failed', message: 'Kein Empfänger angegeben.' };
    return {
      status: 'ok',
      message: 'Entwurf formuliert — es wurde nichts gesendet und nichts gespeichert.',
      data: { to, subject, body },
    };
  },

  /* ------------------------ execute (confirmed) ------------------------- */

  'tasks.create': async ({ deps, input, now, userId }) => {
    const title = text(input.title).trim();
    if (!title) return { status: 'failed', message: 'Kein Titel angegeben.' };

    const id = createId();
    const timestamp = nowIso();
    const task: Task = {
      id,
      userId,
      source: 'lifeos',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      title,
      notes: text(input.notes) || null,
      status: 'todo',
      priority: (text(input.priority, 'medium') as Task['priority']) ?? 'medium',
      dueAt: text(input.dueAt) || null,
      scheduledFor: text(input.scheduledFor) || toDayKey(now),
      completedAt: null,
      estimateMinutes: typeof input.estimateMinutes === 'number' ? input.estimateMinutes : null,
      projectId: text(input.projectId) || null,
      tags: Array.isArray(input.tags) ? (input.tags as string[]) : ['von-agent'],
      originEntity: null,
      originEntityId: null,
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await deps.store.put('tasks', task);
    return { status: 'ok', message: `Aufgabe „${title}“ angelegt.`, producedId: id };
  },

  'memory.persist': async ({ agent, deps, input, userId }) => {
    const title = text(input.title).trim();
    const content = text(input.content).trim();
    if (!title || !content) {
      return { status: 'failed', message: 'Titel und Inhalt sind erforderlich.' };
    }

    const id = createId();
    const timestamp = nowIso();
    const memory: Memory = {
      id,
      userId,
      kind: (text(input.kind, 'fact') as Memory['kind']) ?? 'fact',
      title,
      content,
      tags: Array.isArray(input.tags) ? (input.tags as string[]) : [],
      createdByAgent: agent.id,
      // Reaching this line means the confirmation gate above was approved.
      confirmedByUser: true,
      confirmedAt: timestamp,
      vaultPath: null,
      lastUsedAt: null,
      useCount: 0,
      expiresAt: null,
      privacyScope: 'local-only',
      metadata: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await deps.store.put('memories', memory);

    // Mirror it into the vault as readable Markdown when Obsidian is around,
    // which is what makes a memory inspectable and deletable outside LifeOS.
    const mirrored = await deps.runConnectorAction?.('obsidian', 'save-memory', memory);
    return {
      status: 'ok',
      message: mirrored?.ok
        ? `Erinnerung „${title}“ gespeichert und in den Vault geschrieben.`
        : `Erinnerung „${title}“ lokal gespeichert (kein Vault verbunden).`,
      producedId: id,
    };
  },

  'obsidian.overwrite': async ({ deps, input }) => {
    const path = text(input.path).trim();
    const contents = text(input.contents);
    if (!path) return { status: 'failed', message: 'Kein Pfad angegeben.' };
    if (!deps.runConnectorAction) {
      return { status: 'failed', message: 'Obsidian ist in diesem Kontext nicht erreichbar.' };
    }
    const result = await deps.runConnectorAction('obsidian', 'write-note', {
      path,
      contents,
      previousContents: text(input.previousContents),
    });
    return result.ok
      ? { status: 'ok', message: result.message ?? `Notiz ${path} geschrieben.` }
      : { status: 'failed', message: result.message ?? 'Schreiben fehlgeschlagen.' };
  },

  'telegram.send': async ({ deps, input }) => {
    const message = text(input.text).trim();
    if (!message) return { status: 'failed', message: 'Keine Nachricht angegeben.' };
    if (!deps.runConnectorAction) {
      return { status: 'failed', message: 'Telegram ist in diesem Kontext nicht erreichbar.' };
    }
    const result = await deps.runConnectorAction('telegram', 'send-message', {
      text: message,
      chatId: text(input.chatId) || undefined,
    });
    return result.ok
      ? { status: 'ok', message: result.message ?? 'Nachricht gesendet.' }
      : { status: 'failed', message: result.message ?? 'Senden fehlgeschlagen.' };
  },

  'discord.send': async ({ deps, input }) => {
    const message = text(input.text).trim();
    const channelId = text(input.channelId).trim();
    if (!message || !channelId) {
      return { status: 'failed', message: 'Kanal-ID und Nachricht sind erforderlich.' };
    }
    if (!deps.runConnectorAction) {
      return { status: 'failed', message: 'Discord ist in diesem Kontext nicht erreichbar.' };
    }
    const result = await deps.runConnectorAction('discord', 'send-message', {
      channelId,
      text: message,
    });
    return result.ok
      ? { status: 'ok', message: result.message ?? 'Nachricht gesendet.' }
      : { status: 'failed', message: result.message ?? 'Senden fehlgeschlagen.' };
  },
};

/** Tool ids that have a real implementation behind them. */
export const IMPLEMENTED_TOOL_IDS = Object.keys(HANDLERS);

/**
 * `email.send`, `calendar.write`, `files.write` and `finance.export` are
 * deliberately absent: their connectors do not expose a send/write path yet,
 * and a handler that silently did nothing would be worse than none. The
 * runtime reports them as "not implemented" rather than pretending.
 */
