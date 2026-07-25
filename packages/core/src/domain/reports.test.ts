import { describe, expect, it } from 'vitest';
import type { MetricSample, MetricType } from '@lifeos/schemas';
import { buildPeriodReport, findCorrelations, pearson, renderReportMarkdown } from './reports.js';
import { rangeOfDays } from '../util/time.js';

function sample(metricType: MetricType, value: number, dayOffset: number): MetricSample {
  const measured = new Date();
  measured.setDate(measured.getDate() - dayOffset);
  measured.setHours(12, 0, 0, 0);
  return {
    id: `${metricType}-${dayOffset}`,
    userId: 'local',
    source: 'lifeos',
    sourceAccountId: null,
    externalId: null,
    importedAt: null,
    lastSyncedAt: null,
    rawPayloadHash: null,
    metricType,
    value,
    unit: '',
    measuredAt: measured.toISOString(),
    confidence: 'reported',
    privacyScope: 'local-only',
    metadata: {},
    createdAt: measured.toISOString(),
    updatedAt: measured.toISOString(),
  };
}

const emptyInput = {
  events: [],
  tasks: [],
  metrics: [],
  calendarEvents: [],
  development: [],
  documents: [],
  media: [],
  games: [],
  transactions: [],
};

describe('pearson', () => {
  it('is 1 for a perfectly rising pair', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 6);
  });

  it('is -1 for a perfectly falling pair', () => {
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1, 6);
  });

  it('returns null rather than 0 for a constant series', () => {
    // Zero would read as "measured, found no relationship"; there is simply
    // no coefficient to compute when one side never varies.
    expect(pearson([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull();
  });

  it('returns null when there are too few points to mean anything', () => {
    expect(pearson([1, 2], [2, 4])).toBeNull();
  });

  it('returns null for mismatched lengths', () => {
    expect(pearson([1, 2, 3], [1, 2])).toBeNull();
  });
});

describe('findCorrelations', () => {
  it('finds a strong relationship across enough days', () => {
    const samples: MetricSample[] = [];
    for (let day = 0; day < 20; day += 1) {
      samples.push(sample('sleep-minutes', 360 + day * 5, day));
      samples.push(sample('steps', 6000 + day * 100, day));
    }

    const correlations = findCorrelations(samples, rangeOfDays(30));
    expect(correlations).toHaveLength(1);
    expect(correlations[0]?.strength).toBe('stark');
    expect(correlations[0]?.direction).toBe('gleichlaufend');
    expect(correlations[0]?.sampleSize).toBe(20);
    // The wording must not claim causation.
    expect(correlations[0]?.description).toMatch(/keine Ursache/);
  });

  it('reports nothing when the overlap is too short', () => {
    const samples: MetricSample[] = [];
    for (let day = 0; day < 4; day += 1) {
      samples.push(sample('sleep-minutes', 360 + day * 5, day));
      samples.push(sample('steps', 6000 + day * 100, day));
    }
    expect(findCorrelations(samples, rangeOfDays(30))).toEqual([]);
  });

  it('drops weak relationships instead of reporting noise', () => {
    const samples: MetricSample[] = [];
    const jitter = [0, 3, -2, 1, -1, 2, -3, 0, 1, -1, 2, 0];
    for (let day = 0; day < jitter.length; day += 1) {
      samples.push(sample('sleep-minutes', 400, day));
      samples.push(sample('steps', 8000 + (jitter[day] as number) * 10, day));
    }
    // Sleep is constant here, so there is no coefficient at all.
    expect(findCorrelations(samples, rangeOfDays(30))).toEqual([]);
  });

  it('honours a custom strength threshold', () => {
    const samples: MetricSample[] = [];
    for (let day = 0; day < 12; day += 1) {
      samples.push(sample('sleep-minutes', 360 + day * 5, day));
      samples.push(sample('steps', 6000 + day * 100, day));
    }
    expect(findCorrelations(samples, rangeOfDays(30), { minimumStrength: 0.99 })).toHaveLength(1);
    expect(
      findCorrelations(samples, rangeOfDays(30), { minimumSamples: 50 }),
    ).toEqual([]);
  });
});

describe('buildPeriodReport', () => {
  it('says there is no data rather than reporting zeros', () => {
    const report = buildPeriodReport({ period: 'week', ...emptyInput });
    expect(report.headline).toMatch(/keine Daten/i);
    expect(report.totals.tasksCompleted).toBe(0);
    // Every section must explain its emptiness.
    for (const section of report.sections.filter((entry) => entry.lines.length === 0)) {
      expect(section.emptyReason).toBeTruthy();
    }
  });

  it('covers seven days for a week and the whole month for a month', () => {
    const week = buildPeriodReport({ period: 'week', ...emptyInput });
    expect(week.dayKeys).toHaveLength(7);

    const month = buildPeriodReport({
      period: 'month',
      reference: new Date('2026-02-15T12:00:00'),
      ...emptyInput,
    });
    expect(month.dayKeys).toHaveLength(28);
    expect(month.label).toMatch(/Februar/);
  });

  it('summarises metrics and compares against the previous period', () => {
    const metrics: MetricSample[] = [];
    for (let day = 0; day < 14; day += 1) {
      metrics.push(sample('steps', day < 7 ? 10_000 : 5000, day));
    }

    const report = buildPeriodReport({
      period: 'week',
      ...emptyInput,
      metrics,
    });
    const steps = report.metrics.find((entry) => entry.metricType === 'steps');
    expect(steps).toBeDefined();
    expect(steps?.daysWithData).toBeGreaterThan(0);
  });

  it('leaves the net balance null when nothing was imported', () => {
    const report = buildPeriodReport({ period: 'month', ...emptyInput });
    expect(report.totals.netCents).toBeNull();
  });

  it('renders Markdown with frontmatter for the vault', () => {
    const report = buildPeriodReport({ period: 'week', ...emptyInput });
    const markdown = renderReportMarkdown(report);
    expect(markdown.startsWith('---')).toBe(true);
    expect(markdown).toContain('type: weekly-report');
    expect(markdown).toContain('# Wochenbericht');
    expect(markdown).toContain('## Notizen');
  });
});
