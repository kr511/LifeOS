import type {
  CalendarEvent,
  DailySummary,
  Event,
  MetricSample,
  MetricType,
  Task,
} from '@lifeos/schemas';
import { createId, nowIso } from '../util/id.js';
import { formatDuration, toDayKey } from '../util/time.js';
import { buildDayAgenda } from './calendar.js';
import { dailyValue } from './metrics.js';
import { completedOn, rankTasks, taskStats } from './tasks.js';

/**
 * Rule-based daily summary.
 *
 * This runs with no API key, no model and no network. The AI narrative is an
 * optional *addition* stored in a separate field — the headline and the
 * highlights are always deterministic, so the dashboard never shows an empty
 * card just because AI is switched off.
 */

export interface SummaryInput {
  date?: Date;
  events: Event[];
  tasks: Task[];
  metrics: MetricSample[];
  calendarEvents: CalendarEvent[];
  locale?: string;
}

const HIGHLIGHT_METRICS: Array<{ type: MetricType; label: string; unit: string }> = [
  { type: 'calories', label: 'Kalorien', unit: 'kcal' },
  { type: 'protein-grams', label: 'Protein', unit: 'g' },
  { type: 'steps', label: 'Schritte', unit: '' },
  { type: 'sleep-minutes', label: 'Schlaf', unit: 'min' },
  { type: 'body-weight-kg', label: 'Gewicht', unit: 'kg' },
  { type: 'coding-minutes', label: 'Programmierzeit', unit: 'min' },
];

export function buildDailySummary(input: SummaryInput): DailySummary {
  const date = input.date ?? new Date();
  const dayKey = toDayKey(date);
  const timestamp = nowIso();

  const dayEvents = input.events.filter((event) => toDayKey(event.occurredAt) === dayKey);
  const agenda = buildDayAgenda(input.calendarEvents, date, date);
  const stats = taskStats(input.tasks, date);
  const completed = completedOn(input.tasks, date);
  const ranked = rankTasks(input.tasks, date);

  const metrics: Record<string, number> = {};
  const highlights: string[] = [];

  for (const entry of HIGHLIGHT_METRICS) {
    const value = dailyValue(input.metrics, entry.type, date);
    if (value === null) continue;
    metrics[entry.type] = Number(value.toFixed(2));
    if (entry.type === 'sleep-minutes') {
      highlights.push(`${entry.label}: ${formatDuration(value * 60)}`);
    } else {
      const rounded = Number.isInteger(value) ? value : Number(value.toFixed(1));
      highlights.push(`${entry.label}: ${rounded}${entry.unit ? ` ${entry.unit}` : ''}`);
    }
  }

  if (agenda.events.length > 0) {
    highlights.unshift(
      `${agenda.events.length} Termin${agenda.events.length === 1 ? '' : 'e'} (${Math.round(agenda.busyMinutes / 60)} h belegt)`,
    );
  }
  if (agenda.conflicts.length > 0) {
    highlights.push(`${agenda.conflicts.length} Terminkonflikt(e)`);
  }
  if (completed.length > 0) {
    highlights.push(`${completed.length} Aufgabe(n) erledigt`);
  }
  if (stats.overdue > 0) {
    highlights.push(`${stats.overdue} überfällige Aufgabe(n)`);
  }

  const bySource = new Map<string, number>();
  for (const event of dayEvents) {
    bySource.set(event.source, (bySource.get(event.source) ?? 0) + 1);
  }
  const busiestSource = [...bySource.entries()].sort((a, b) => b[1] - a[1])[0];
  if (busiestSource) {
    highlights.push(`Aktivste Quelle: ${busiestSource[0]} (${busiestSource[1]} Ereignisse)`);
  }

  return {
    id: createId(),
    userId: 'local',
    date: dayKey,
    headline: buildHeadline({
      eventCount: dayEvents.length,
      meetings: agenda.events.length,
      completed: completed.length,
      overdue: stats.overdue,
      topTask: ranked[0]?.task.title ?? null,
    }),
    highlights,
    narrative: null,
    narrativeSource: 'rules',
    metrics,
    eventCount: dayEvents.length,
    tasksCompleted: completed.length,
    vaultPath: null,
    privacyScope: 'local-only',
    metadata: {
      freeSlots: agenda.freeSlots.length,
      busyMinutes: agenda.busyMinutes,
      openTasks: stats.open,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function buildHeadline(input: {
  eventCount: number;
  meetings: number;
  completed: number;
  overdue: number;
  topTask: string | null;
}): string {
  const parts: string[] = [];
  if (input.meetings > 0) parts.push(`${input.meetings} Termin${input.meetings === 1 ? '' : 'e'}`);
  if (input.completed > 0) parts.push(`${input.completed} erledigt`);
  if (input.overdue > 0) parts.push(`${input.overdue} überfällig`);
  if (parts.length === 0 && input.eventCount > 0) parts.push(`${input.eventCount} Ereignisse`);
  if (parts.length === 0) return 'Ruhiger Tag — noch keine Daten erfasst.';
  const summary = parts.join(' · ');
  return input.topTask ? `${summary} · Fokus: ${input.topTask}` : summary;
}

/**
 * Markdown body for the Obsidian daily note.
 *
 * Written into `LifeOS/Daily/<date>.md`. Existing notes are never overwritten
 * without confirmation — the connector diffs first and asks.
 */
export function renderDailyNote(
  summary: DailySummary,
  agenda?: { title: string; time: string }[],
): string {
  const lines: string[] = [
    '---',
    `date: ${summary.date}`,
    'source: LifeOS',
    `generated: ${summary.createdAt}`,
    'tags: [lifeos, daily]',
    '---',
    '',
    `# ${summary.date}`,
    '',
    `> ${summary.headline}`,
    '',
  ];

  if (agenda && agenda.length > 0) {
    lines.push('## Termine', '');
    for (const entry of agenda) lines.push(`- ${entry.time} — ${entry.title}`);
    lines.push('');
  }

  if (summary.highlights.length > 0) {
    lines.push('## Kennzahlen', '');
    for (const highlight of summary.highlights) lines.push(`- ${highlight}`);
    lines.push('');
  }

  lines.push('## Notizen', '', '', '## Reflexion', '', '');
  return lines.join('\n');
}
