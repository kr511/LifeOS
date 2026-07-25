import type { AgentDefinition, DataScope } from '@lifeos/schemas';
import {
  buildDayAgenda,
  dailyValue,
  rankTasks,
  taskStats,
  toDayKey,
  type LifeOsStore,
} from '@lifeos/core';

/**
 * Context assembly for agents.
 *
 * The permission grant is enforced *here*, at the point where data is read —
 * not later, when a model is called. An agent without the `finance` scope
 * cannot have finance data in its prompt, because this function never fetches
 * it. Every section is labelled with its source so the audit log can record
 * exactly what the agent saw.
 */

export interface ContextSection {
  scope: DataScope;
  title: string;
  lines: string[];
  /** Records that fed this section, for the audit trail. */
  recordCount: number;
}

export interface AgentContext {
  agentId: string;
  builtAt: string;
  sections: ContextSection[];
  /** Which scopes actually produced data — shown before the prompt is sent. */
  usedScopes: DataScope[];
  skippedScopes: Array<{ scope: DataScope; reason: string }>;
  estimatedTokens: number;
}

export interface BuildContextOptions {
  date?: Date;
  /** Cap the size of each section so a prompt stays reviewable. */
  maxItemsPerSection?: number;
}

export async function buildAgentContext(
  store: LifeOsStore,
  agent: AgentDefinition,
  options: BuildContextOptions = {},
): Promise<AgentContext> {
  const date = options.date ?? new Date();
  const maxItems = options.maxItemsPerSection ?? 15;
  const sections: ContextSection[] = [];
  const skipped: Array<{ scope: DataScope; reason: string }> = [];

  const granted = new Set(agent.allowedDataScopes);
  const has = (scope: DataScope) => granted.has(scope);

  if (has('tasks')) {
    const tasks = await store.list('tasks', { limit: 500 });
    const ranked = rankTasks(tasks, date).slice(0, maxItems);
    const stats = taskStats(tasks, date);
    sections.push({
      scope: 'tasks',
      title: 'Aufgaben',
      recordCount: tasks.length,
      lines: [
        `${stats.open} offen, ${stats.overdue} überfällig, ${stats.dueToday} heute fällig, ${stats.completedToday} heute erledigt`,
        ...ranked.map(
          (entry) =>
            `- [${entry.task.priority}] ${entry.task.title}${
              entry.reasons.length ? ` (${entry.reasons.join(', ')})` : ''
            }`,
        ),
      ],
    });
  }

  if (has('calendar')) {
    const events = await store.list('calendarEvents', { limit: 500 });
    const agenda = buildDayAgenda(events, date, date);
    sections.push({
      scope: 'calendar',
      title: 'Kalender heute',
      recordCount: agenda.events.length,
      lines: [
        ...agenda.events
          .slice(0, maxItems)
          .map(
            (event) => `- ${formatTime(event.startsAt)}–${formatTime(event.endsAt)} ${event.title}`,
          ),
        agenda.freeSlots.length > 0
          ? `Freie Fenster: ${agenda.freeSlots
              .map((slot) => `${formatTime(slot.startsAt)}–${formatTime(slot.endsAt)}`)
              .join(', ')}`
          : 'Keine freien Fenster im Arbeitsfenster.',
        ...(agenda.conflicts.length > 0 ? [`⚠ ${agenda.conflicts.length} Terminkonflikt(e)`] : []),
      ],
    });
  }

  if (has('projects')) {
    const projects = await store.list('projects', {
      where: (project) => project.status === 'active',
      limit: maxItems,
    });
    sections.push({
      scope: 'projects',
      title: 'Aktive Projekte',
      recordCount: projects.length,
      lines: projects.map(
        (project) => `- ${project.name}${project.targetDate ? ` (bis ${project.targetDate})` : ''}`,
      ),
    });
  }

  if (has('metrics') || has('health')) {
    const metrics = await store.list('metrics', { limit: 3000 });
    const wanted = [
      'calories',
      'protein-grams',
      'steps',
      'sleep-minutes',
      'body-weight-kg',
      'coding-minutes',
    ] as const;
    const lines = wanted
      .map((metricType) => {
        const value = dailyValue(metrics, metricType, date);
        return value === null ? null : `- ${metricType}: ${Math.round(value * 10) / 10}`;
      })
      .filter((line): line is string => line !== null);
    if (lines.length > 0) {
      sections.push({
        scope: 'metrics',
        title: 'Kennzahlen heute',
        recordCount: metrics.length,
        lines,
      });
    } else {
      skipped.push({ scope: 'metrics', reason: 'keine Werte für heute erfasst' });
    }
  }

  if (has('habits')) {
    const habits = await store.list('habits', { where: (habit) => habit.active, limit: maxItems });
    const entries = await store.list('habitEntries', {
      where: (entry) => entry.date === toDayKey(date),
      limit: 100,
    });
    const doneToday = new Set(entries.map((entry) => entry.habitId));
    sections.push({
      scope: 'habits',
      title: 'Gewohnheiten',
      recordCount: habits.length,
      lines: habits.map(
        (habit) => `- ${habit.name}: ${doneToday.has(habit.id) ? 'heute erledigt' : 'offen'}`,
      ),
    });
  }

  if (has('goals')) {
    const goals = await store.list('goals', { where: (goal) => !goal.achievedAt, limit: maxItems });
    sections.push({
      scope: 'goals',
      title: 'Ziele',
      recordCount: goals.length,
      lines: goals.map((goal) => {
        const progress =
          goal.targetValue && goal.currentValue !== null
            ? ` (${Math.round((goal.currentValue / goal.targetValue) * 100)} %)`
            : '';
        return `- ${goal.title}${progress}`;
      }),
    });
  }

  if (has('development')) {
    const activity = await store.list('development', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit: maxItems,
    });
    sections.push({
      scope: 'development',
      title: 'Entwicklung',
      recordCount: activity.length,
      lines: activity.map(
        (item) => `- [${item.kind}/${item.conclusion}] ${item.repository}: ${item.title}`,
      ),
    });
  }

  if (has('documents')) {
    const documents = await store.list('documents', {
      sort: { key: 'modifiedAt', direction: 'desc' },
      limit: maxItems,
    });
    sections.push({
      scope: 'documents',
      title: 'Zuletzt geänderte Notizen',
      recordCount: documents.length,
      lines: documents.map(
        (document) => `- ${document.path}: ${document.excerpt?.slice(0, 120) ?? ''}`,
      ),
    });
  }

  if (has('memories')) {
    const memories = await store.list('memories', {
      where: (memory) => memory.confirmedByUser,
      sort: { key: 'lastUsedAt', direction: 'desc' },
      limit: maxItems,
    });
    sections.push({
      scope: 'memories',
      title: 'Bestätigte Erinnerungen',
      recordCount: memories.length,
      lines: memories.map((memory) => `- ${memory.title}: ${memory.content.slice(0, 160)}`),
    });
  }

  if (has('email')) {
    const emails = await store.list('emails', {
      where: (email) => email.unread,
      sort: { key: 'receivedAt', direction: 'desc' },
      limit: maxItems,
    });
    sections.push({
      scope: 'email',
      title: 'Ungelesene E-Mails (nur Kopfdaten)',
      recordCount: emails.length,
      lines: emails.map((email) => `- ${email.fromName ?? email.fromAddress}: ${email.subject}`),
    });
  }

  if (has('finance')) {
    const transactions = await store.list('transactions', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit: maxItems,
    });
    sections.push({
      scope: 'finance',
      title: 'Letzte Transaktionen',
      recordCount: transactions.length,
      lines: transactions.map(
        (transaction) =>
          `- ${transaction.occurredAt.slice(0, 10)} ${transaction.direction} ${(transaction.amountMinor / 100).toFixed(2)} ${transaction.currency}`,
      ),
    });
  }

  if (has('media') || has('gaming')) {
    const media = await store.list('media', {
      sort: { key: 'occurredAt', direction: 'desc' },
      limit: maxItems,
    });
    if (media.length > 0) {
      sections.push({
        scope: 'media',
        title: 'Medienkonsum',
        recordCount: media.length,
        lines: media.map((item) => `- ${item.kind}: ${item.title}`),
      });
    }
  }

  const nonEmpty = sections.filter((section) => section.lines.length > 0);
  const text = renderContext(nonEmpty);

  return {
    agentId: agent.id,
    builtAt: new Date().toISOString(),
    sections: nonEmpty,
    usedScopes: nonEmpty.map((section) => section.scope),
    skippedScopes: skipped,
    // ~4 characters per token is the usual rough rule for mixed German text.
    estimatedTokens: Math.ceil(text.length / 4),
  };
}

export function renderContext(sections: ContextSection[]): string {
  return sections.map((section) => `## ${section.title}\n${section.lines.join('\n')}`).join('\n\n');
}

/**
 * The complete prompt.
 *
 * In free mode this string is what the user copies into ChatGPT; in API mode
 * it is exactly what gets sent. Same text either way, so what you review is
 * what gets used.
 */
export function buildPrompt(
  agent: AgentDefinition,
  context: AgentContext,
  question: string,
): string {
  return [
    agent.systemPromptTemplate,
    '',
    '# Kontext aus LifeOS',
    `_Stand: ${new Date(context.builtAt).toLocaleString('de-DE')}_`,
    '',
    renderContext(context.sections) || '_(keine Daten verfügbar)_',
    '',
    '# Aufgabe',
    question.trim() ||
      'Fasse den aktuellen Stand zusammen und nenne die drei wichtigsten nächsten Schritte.',
    '',
    '# Regeln',
    '- Nutze ausschließlich die oben genannten Daten.',
    '- Wenn eine Information fehlt, sage das ausdrücklich statt zu raten.',
    '- Nenne für jede Empfehlung den konkreten Grund aus den Daten.',
  ].join('\n');
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
