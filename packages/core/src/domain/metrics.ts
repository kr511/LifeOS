import {
  METRIC_UNITS,
  type MetricDailyPoint,
  type MetricSample,
  type MetricType,
} from '@lifeos/schemas';
import { eachDayKey, toDayKey, type DateRange, type DayKey } from '../util/time.js';

/**
 * Metric aggregation.
 *
 * Some metrics accumulate over a day (calories, steps, minutes), others are
 * point-in-time readings where a daily *sum* would be nonsense (body weight,
 * resting heart rate). `AGGREGATION` encodes which is which, and every
 * consumer uses `dailyValue` rather than deciding for itself.
 */

export type Aggregation = 'sum' | 'last' | 'average' | 'max';

export const AGGREGATION: Record<MetricType, Aggregation> = {
  calories: 'sum',
  'protein-grams': 'sum',
  'carbs-grams': 'sum',
  'fat-grams': 'sum',
  'water-ml': 'sum',
  'active-calories': 'sum',
  'body-weight-kg': 'last',
  steps: 'sum',
  'sleep-minutes': 'sum',
  'resting-heart-rate': 'average',
  'screen-time-minutes': 'sum',
  'coding-minutes': 'sum',
  'gaming-minutes': 'sum',
  'listening-minutes': 'sum',
  'watching-minutes': 'sum',
  'learning-minutes': 'sum',
  income: 'sum',
  expense: 'sum',
  balance: 'last',
  commits: 'sum',
  'pull-requests-open': 'last',
  deployments: 'sum',
  'tasks-completed': 'sum',
  'notes-created': 'sum',
};

export function unitFor(metricType: MetricType): string {
  return METRIC_UNITS[metricType] ?? '';
}

export function aggregate(values: number[], mode: Aggregation): number {
  if (values.length === 0) return 0;
  switch (mode) {
    case 'sum':
      return values.reduce((total, value) => total + value, 0);
    case 'average':
      return values.reduce((total, value) => total + value, 0) / values.length;
    case 'max':
      return Math.max(...values);
    case 'last':
      return values[values.length - 1] ?? 0;
  }
}

/** Group samples into one point per (day, metric type). */
export function aggregateDaily(samples: MetricSample[]): MetricDailyPoint[] {
  const buckets = new Map<string, MetricSample[]>();
  for (const sample of samples) {
    const key = `${toDayKey(sample.measuredAt)}|${sample.metricType}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(sample);
    else buckets.set(key, [sample]);
  }

  const points: MetricDailyPoint[] = [];
  for (const [key, bucket] of buckets) {
    const [date, metricType] = key.split('|') as [string, MetricType];
    const ordered = [...bucket].sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
    const values = ordered.map((sample) => sample.value);
    points.push({
      date,
      metricType,
      total: aggregate(values, AGGREGATION[metricType] ?? 'sum'),
      average: values.reduce((sum, value) => sum + value, 0) / values.length,
      min: Math.min(...values),
      max: Math.max(...values),
      count: values.length,
      unit: ordered[0]?.unit ?? unitFor(metricType),
    });
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

/** Today's (or any day's) value for one metric, using the right aggregation. */
export function dailyValue(
  samples: MetricSample[],
  metricType: MetricType,
  day: Date | string = new Date(),
): number | null {
  const key = toDayKey(day);
  const matching = samples
    .filter((sample) => sample.metricType === metricType && toDayKey(sample.measuredAt) === key)
    .sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt));
  if (matching.length === 0) return null;
  return aggregate(
    matching.map((sample) => sample.value),
    AGGREGATION[metricType] ?? 'sum',
  );
}

/** Gap-free series for charts — missing days become null, not holes. */
export function series(
  samples: MetricSample[],
  metricType: MetricType,
  range: DateRange,
): Array<{ date: DayKey; value: number | null }> {
  const daily = aggregateDaily(samples.filter((sample) => sample.metricType === metricType));
  const lookup = new Map(daily.map((point) => [point.date, point.total]));
  return eachDayKey(range).map((date) => ({ date, value: lookup.get(date) ?? null }));
}

export interface MetricTrend {
  metricType: MetricType;
  current: number | null;
  previous: number | null;
  changePercent: number | null;
  direction: 'up' | 'down' | 'flat' | 'unknown';
}

/** Compare a window against the window before it (this week vs last week). */
export function trend(
  samples: MetricSample[],
  metricType: MetricType,
  windowDays: number,
  now: Date = new Date(),
): MetricTrend {
  const dayMs = 86_400_000;
  const currentFrom = now.getTime() - windowDays * dayMs;
  const previousFrom = currentFrom - windowDays * dayMs;

  const inWindow = (from: number, to: number) =>
    samples.filter((sample) => {
      if (sample.metricType !== metricType) return false;
      const time = Date.parse(sample.measuredAt);
      return time >= from && time < to;
    });

  const mode = AGGREGATION[metricType] ?? 'sum';
  const currentSamples = inWindow(currentFrom, now.getTime() + 1);
  const previousSamples = inWindow(previousFrom, currentFrom);

  const current = currentSamples.length
    ? aggregate(
        currentSamples.map((s) => s.value),
        mode,
      )
    : null;
  const previous = previousSamples.length
    ? aggregate(
        previousSamples.map((s) => s.value),
        mode,
      )
    : null;

  let changePercent: number | null = null;
  let direction: MetricTrend['direction'] = 'unknown';
  if (current !== null && previous !== null && previous !== 0) {
    changePercent = ((current - previous) / Math.abs(previous)) * 100;
    if (Math.abs(changePercent) < 1) direction = 'flat';
    else direction = changePercent > 0 ? 'up' : 'down';
  }

  return { metricType, current, previous, changePercent, direction };
}
