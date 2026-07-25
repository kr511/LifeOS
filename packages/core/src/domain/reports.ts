import type {
  CalendarEvent,
  DevelopmentActivity,
  DocumentIndex,
  Event,
  FinancialTransaction,
  GameActivity,
  MediaActivity,
  MetricSample,
  MetricType,
  Task,
} from '@lifeos/schemas';
import { aggregateDaily, AGGREGATION, aggregate } from './metrics.js';
import { completedOn } from './tasks.js';
import {
  addDays,
  eachDayKey,
  endOfDay,
  monthRange,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toDayKey,
  weekRange,
  type DateRange,
  type DayKey,
} from '../util/time.js';

/**
 * Periodic reports.
 *
 * Deterministic aggregation — no AI, no network. Anything an AI narrative
 * might later add sits on top of these numbers rather than replacing them,
 * so a report is always available and always reproducible.
 */

export type ReportPeriod = 'week' | 'month';

export interface ReportInput {
  period: ReportPeriod;
  /** Any date inside the period of interest. */
  reference?: Date;
  weekStartsOn?: number;
  events: Event[];
  tasks: Task[];
  metrics: MetricSample[];
  calendarEvents: CalendarEvent[];
  development: DevelopmentActivity[];
  documents: DocumentIndex[];
  media: MediaActivity[];
  games: GameActivity[];
  transactions: FinancialTransaction[];
}

export interface MetricSummary {
  metricType: MetricType;
  total: number;
  average: number;
  daysWithData: number;
  /** Change against the preceding period, or null when it had no data. */
  changePercent: number | null;
  unit: string;
}

export interface ReportSection {
  key: string;
  title: string;
  lines: string[];
  /** Set when the section had no data, so the UI can say why. */
  emptyReason?: string;
}

export interface PeriodReport {
  period: ReportPeriod;
  range: DateRange;
  label: string;
  previousRange: DateRange;
  headline: string;
  sections: ReportSection[];
  metrics: MetricSummary[];
  dayKeys: DayKey[];
  totals: {
    events: number;
    tasksCompleted: number;
    meetings: number;
    meetingMinutes: number;
    commits: number;
    failedBuilds: number;
    notesTouched: number;
    mediaMinutes: number;
    gamingMinutes: number;
    netCents: number | null;
  };
}

const REPORT_METRICS: MetricType[] = [
  'calories',
  'protein-grams',
  'steps',
  'sleep-minutes',
  'body-weight-kg',
  'coding-minutes',
  'learning-minutes',
  'screen-time-minutes',
];

function rangeFor(period: ReportPeriod, reference: Date, weekStartsOn: number): DateRange {
  return period === 'week' ? weekRange(reference, weekStartsOn) : monthRange(reference);
}

function previousRangeFor(
  period: ReportPeriod,
  reference: Date,
  weekStartsOn: number,
): DateRange {
  if (period === 'week') {
    return weekRange(addDays(startOfWeek(reference, weekStartsOn), -7), weekStartsOn);
  }
  const start = startOfMonth(reference);
  start.setMonth(start.getMonth() - 1);
  return monthRange(start);
}

function within(range: DateRange, value: string | null | undefined): boolean {
  if (!value) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && time >= Date.parse(range.from) && time <= Date.parse(range.to);
}

function summariseMetrics(
  samples: MetricSample[],
  range: DateRange,
  previous: DateRange,
): MetricSummary[] {
  const summaries: MetricSummary[] = [];

  for (const metricType of REPORT_METRICS) {
    const inRange = samples.filter(
      (sample) => sample.metricType === metricType && within(range, sample.measuredAt),
    );
    if (inRange.length === 0) continue;

    const daily = aggregateDaily(inRange);
    const mode = AGGREGATION[metricType] ?? 'sum';
    // Daily points are already aggregated per day; the period value is the
    // sum of daily totals for accumulating metrics, and the mean of daily
    // readings for point-in-time ones.
    const total =
      mode === 'sum'
        ? daily.reduce((sum, point) => sum + point.total, 0)
        : aggregate(daily.map((point) => point.total), mode === 'last' ? 'average' : mode);

    const priorSamples = samples.filter(
      (sample) => sample.metricType === metricType && within(previous, sample.measuredAt),
    );
    let changePercent: number | null = null;
    if (priorSamples.length > 0) {
      const priorDaily = aggregateDaily(priorSamples);
      const priorTotal =
        mode === 'sum'
          ? priorDaily.reduce((sum, point) => sum + point.total, 0)
          : aggregate(priorDaily.map((point) => point.total), mode === 'last' ? 'average' : mode);
      if (priorTotal !== 0) {
        changePercent = ((total - priorTotal) / Math.abs(priorTotal)) * 100;
      }
    }

    summaries.push({
      metricType,
      total: Number(total.toFixed(2)),
      average: Number((total / Math.max(1, daily.length)).toFixed(2)),
      daysWithData: daily.length,
      changePercent: changePercent === null ? null : Number(changePercent.toFixed(1)),
      unit: daily[0]?.unit ?? '',
    });
  }

  return summaries;
}

export function buildPeriodReport(input: ReportInput): PeriodReport {
  const reference = input.reference ?? new Date();
  const weekStartsOn = input.weekStartsOn ?? 1;
  const range = rangeFor(input.period, reference, weekStartsOn);
  const previousRange = previousRangeFor(input.period, reference, weekStartsOn);

  const events = input.events.filter((event) => within(range, event.occurredAt));
  const meetings = input.calendarEvents.filter(
    (event) => within(range, event.startsAt) && event.busy && event.status !== 'cancelled',
  );
  const meetingMinutes = meetings.reduce(
    (total, event) =>
      total + Math.max(0, Math.round((Date.parse(event.endsAt) - Date.parse(event.startsAt)) / 60_000)),
    0,
  );

  const dayKeys = eachDayKey(range);
  const tasksCompleted = dayKeys.reduce(
    (total, day) => total + completedOn(input.tasks, `${day}T12:00:00`).length,
    0,
  );

  const development = input.development.filter((item) => within(range, item.occurredAt));
  const commits = development.filter((item) => item.kind === 'commit').length;
  const failedBuilds = development.filter((item) => item.conclusion === 'failure').length;

  const notes = input.documents.filter((document) => within(range, document.modifiedAt));
  const media = input.media.filter((item) => within(range, item.occurredAt));
  const mediaSeconds = media.reduce((total, item) => total + (item.durationSeconds ?? 0), 0);
  const gamingMinutes = input.games.reduce(
    (total, game) => total + (within(range, game.lastPlayedAt) ? game.playtimeMinutesRecent : 0),
    0,
  );

  const transactions = input.transactions.filter((entry) => within(range, entry.occurredAt));
  const income = transactions
    .filter((entry) => entry.direction === 'income')
    .reduce((sum, entry) => sum + entry.amountMinor, 0);
  const expense = transactions
    .filter((entry) => entry.direction === 'expense')
    .reduce((sum, entry) => sum + entry.amountMinor, 0);

  const metrics = summariseMetrics(input.metrics, range, previousRange);

  const sections: ReportSection[] = [
    {
      key: 'planning',
      title: 'Planung',
      lines: [
        `${tasksCompleted} Aufgabe(n) erledigt`,
        `${meetings.length} Termin(e), zusammen ${Math.round(meetingMinutes / 60)} h`,
        `${events.length} Ereignisse insgesamt`,
      ],
    },
    {
      key: 'development',
      title: 'Entwicklung',
      lines:
        development.length > 0
          ? [
              `${commits} Commit(s)`,
              `${development.filter((item) => item.kind === 'pull-request').length} Pull Request(s)`,
              failedBuilds > 0 ? `${failedBuilds} fehlgeschlagene(r) Build(s)` : 'Keine fehlgeschlagenen Builds',
            ]
          : [],
      ...(development.length === 0 ? { emptyReason: 'Keine Entwicklungsaktivität erfasst.' } : {}),
    },
    {
      key: 'health',
      title: 'Gesundheit',
      lines: metrics
        .filter((metric) =>
          ['calories', 'protein-grams', 'steps', 'sleep-minutes', 'body-weight-kg'].includes(
            metric.metricType,
          ),
        )
        .map((metric) => formatMetricLine(metric)),
      ...(metrics.length === 0 ? { emptyReason: 'Keine Messwerte in diesem Zeitraum.' } : {}),
    },
    {
      key: 'knowledge',
      title: 'Second Brain',
      lines: notes.length > 0 ? [`${notes.length} Notiz(en) geändert oder erstellt`] : [],
      ...(notes.length === 0 ? { emptyReason: 'Keine Notizänderungen erfasst.' } : {}),
    },
    {
      key: 'media',
      title: 'Medien & Gaming',
      lines: [
        ...(media.length > 0
          ? [`${media.length} Medieneinträge, ca. ${Math.round(mediaSeconds / 3600)} h`]
          : []),
        ...(gamingMinutes > 0 ? [`${Math.round(gamingMinutes / 60)} h Spielzeit`] : []),
      ],
      ...(media.length === 0 && gamingMinutes === 0
        ? { emptyReason: 'Keine Medien- oder Spielaktivität erfasst.' }
        : {}),
    },
    {
      key: 'finance',
      title: 'Finanzen',
      lines:
        transactions.length > 0
          ? [
              `Einnahmen ${(income / 100).toFixed(2)}`,
              `Ausgaben ${(expense / 100).toFixed(2)}`,
              `Saldo ${((income - expense) / 100).toFixed(2)}`,
            ]
          : [],
      ...(transactions.length === 0 ? { emptyReason: 'Keine Transaktionen importiert.' } : {}),
    },
  ];

  return {
    period: input.period,
    range,
    previousRange,
    label: formatPeriodLabel(input.period, range),
    headline: buildReportHeadline({
      period: input.period,
      tasksCompleted,
      meetings: meetings.length,
      commits,
      failedBuilds,
    }),
    sections,
    metrics,
    dayKeys,
    totals: {
      events: events.length,
      tasksCompleted,
      meetings: meetings.length,
      meetingMinutes,
      commits,
      failedBuilds,
      notesTouched: notes.length,
      mediaMinutes: Math.round(mediaSeconds / 60),
      gamingMinutes,
      netCents: transactions.length > 0 ? income - expense : null,
    },
  };
}

function formatMetricLine(metric: MetricSummary): string {
  const change =
    metric.changePercent === null
      ? ''
      : ` (${metric.changePercent > 0 ? '+' : ''}${metric.changePercent} % ggü. Vorperiode)`;
  const value = Number.isInteger(metric.total) ? metric.total : metric.total.toFixed(1);
  return `${METRIC_LABELS[metric.metricType] ?? metric.metricType}: ${value} ${metric.unit}${change}`;
}

export const METRIC_LABELS: Partial<Record<MetricType, string>> = {
  calories: 'Kalorien',
  'protein-grams': 'Protein',
  'carbs-grams': 'Kohlenhydrate',
  'fat-grams': 'Fett',
  steps: 'Schritte',
  'sleep-minutes': 'Schlaf',
  'body-weight-kg': 'Gewicht',
  'coding-minutes': 'Programmierzeit',
  'learning-minutes': 'Lernzeit',
  'screen-time-minutes': 'Bildschirmzeit',
  'gaming-minutes': 'Spielzeit',
  'active-calories': 'Aktivitätskalorien',
};

function formatPeriodLabel(period: ReportPeriod, range: DateRange): string {
  const from = new Date(range.from);
  if (period === 'month') {
    return from.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  }
  const to = new Date(range.to);
  const format = (date: Date) => date.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  return `${format(from)} – ${format(to)}`;
}

function buildReportHeadline(input: {
  period: ReportPeriod;
  tasksCompleted: number;
  meetings: number;
  commits: number;
  failedBuilds: number;
}): string {
  const parts: string[] = [];
  if (input.tasksCompleted > 0) parts.push(`${input.tasksCompleted} erledigt`);
  if (input.meetings > 0) parts.push(`${input.meetings} Termine`);
  if (input.commits > 0) parts.push(`${input.commits} Commits`);
  if (input.failedBuilds > 0) parts.push(`${input.failedBuilds} rote Builds`);
  if (parts.length === 0) {
    return input.period === 'week'
      ? 'Für diese Woche wurden noch keine Daten erfasst.'
      : 'Für diesen Monat wurden noch keine Daten erfasst.';
  }
  return parts.join(' · ');
}

/* -------------------------------------------------------------------------- */
/* Correlations                                                                */
/* -------------------------------------------------------------------------- */

export interface Correlation {
  a: MetricType;
  b: MetricType;
  /** Pearson coefficient over paired daily values, -1 … 1. */
  coefficient: number;
  /** Number of days where both metrics have a value. */
  sampleSize: number;
  strength: 'stark' | 'moderat' | 'schwach';
  direction: 'gleichlaufend' | 'gegenläufig';
  description: string;
}

/** Pearson correlation. Returns null when the input cannot support one. */
export function pearson(xs: number[], ys: number[]): number | null {
  if (xs.length !== ys.length || xs.length < 3) return null;

  const n = xs.length;
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;

  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = (xs[i] as number) - meanX;
    const dy = (ys[i] as number) - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }

  // A constant series has no variance and therefore no correlation — not a
  // coefficient of zero, which would imply "measured, found nothing".
  if (varianceX === 0 || varianceY === 0) return null;
  return covariance / Math.sqrt(varianceX * varianceY);
}

export interface CorrelationOptions {
  /** Minimum days with both values before a pair is considered at all. */
  minimumSamples?: number;
  /** Coefficients below this are noise and are not reported. */
  minimumStrength?: number;
  metrics?: MetricType[];
}

/**
 * Find noteworthy relationships between daily metric series.
 *
 * This is descriptive statistics, not causality, and the wording says so.
 * Pairs with too few overlapping days are dropped rather than reported with a
 * confident-looking number computed from four points.
 */
export function findCorrelations(
  samples: MetricSample[],
  range: DateRange,
  options: CorrelationOptions = {},
): Correlation[] {
  const minimumSamples = options.minimumSamples ?? 7;
  const minimumStrength = options.minimumStrength ?? 0.4;
  const candidates =
    options.metrics ??
    ([
      'sleep-minutes',
      'steps',
      'calories',
      'protein-grams',
      'coding-minutes',
      'screen-time-minutes',
      'gaming-minutes',
      'learning-minutes',
      'body-weight-kg',
      'active-calories',
    ] as MetricType[]);

  const inRange = samples.filter((sample) => within(range, sample.measuredAt));
  const daily = aggregateDaily(inRange);

  const byMetric = new Map<MetricType, Map<DayKey, number>>();
  for (const point of daily) {
    const bucket = byMetric.get(point.metricType) ?? new Map<DayKey, number>();
    bucket.set(point.date, point.total);
    byMetric.set(point.metricType, bucket);
  }

  const available = candidates.filter(
    (metric) => (byMetric.get(metric)?.size ?? 0) >= minimumSamples,
  );

  const correlations: Correlation[] = [];
  for (let i = 0; i < available.length; i += 1) {
    for (let j = i + 1; j < available.length; j += 1) {
      const a = available[i] as MetricType;
      const b = available[j] as MetricType;
      const seriesA = byMetric.get(a);
      const seriesB = byMetric.get(b);
      if (!seriesA || !seriesB) continue;

      const xs: number[] = [];
      const ys: number[] = [];
      for (const [day, value] of seriesA) {
        const other = seriesB.get(day);
        if (other !== undefined) {
          xs.push(value);
          ys.push(other);
        }
      }
      if (xs.length < minimumSamples) continue;

      const coefficient = pearson(xs, ys);
      if (coefficient === null || Math.abs(coefficient) < minimumStrength) continue;

      const magnitude = Math.abs(coefficient);
      correlations.push({
        a,
        b,
        coefficient: Number(coefficient.toFixed(3)),
        sampleSize: xs.length,
        strength: magnitude >= 0.7 ? 'stark' : magnitude >= 0.5 ? 'moderat' : 'schwach',
        direction: coefficient > 0 ? 'gleichlaufend' : 'gegenläufig',
        description: describeCorrelation(a, b, coefficient, xs.length),
      });
    }
  }

  return correlations.sort((x, y) => Math.abs(y.coefficient) - Math.abs(x.coefficient));
}

function describeCorrelation(
  a: MetricType,
  b: MetricType,
  coefficient: number,
  sampleSize: number,
): string {
  const labelA = METRIC_LABELS[a] ?? a;
  const labelB = METRIC_LABELS[b] ?? b;
  const direction = coefficient > 0 ? 'gemeinsam' : 'gegenläufig';
  return `${labelA} und ${labelB} bewegen sich ${direction} (r = ${coefficient.toFixed(2)}, ${sampleSize} Tage). Das beschreibt einen Zusammenhang, keine Ursache.`;
}

/** Markdown for `LifeOS/Reports`, so a report can live in the vault too. */
export function renderReportMarkdown(report: PeriodReport): string {
  const lines: string[] = [
    '---',
    `type: ${report.period === 'week' ? 'weekly-report' : 'monthly-report'}`,
    `period: ${report.label}`,
    `from: ${report.range.from.slice(0, 10)}`,
    `to: ${report.range.to.slice(0, 10)}`,
    'source: LifeOS',
    'tags: [lifeos, report]',
    '---',
    '',
    `# ${report.period === 'week' ? 'Wochenbericht' : 'Monatsbericht'} ${report.label}`,
    '',
    `> ${report.headline}`,
    '',
  ];

  for (const section of report.sections) {
    lines.push(`## ${section.title}`, '');
    if (section.lines.length === 0) {
      lines.push(`_${section.emptyReason ?? 'Keine Daten.'}_`, '');
      continue;
    }
    for (const line of section.lines) lines.push(`- ${line}`);
    lines.push('');
  }

  lines.push('## Notizen', '', '');
  return lines.join('\n');
}

/** The day boundaries a report covers, useful for filtering the timeline. */
export function reportBounds(period: ReportPeriod, reference = new Date(), weekStartsOn = 1) {
  const range = rangeFor(period, reference, weekStartsOn);
  return {
    range,
    from: startOfDay(range.from),
    to: endOfDay(range.to),
    days: eachDayKey(range),
    today: toDayKey(reference),
  };
}
