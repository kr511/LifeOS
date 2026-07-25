import { z } from 'zod';
import {
  BaseRecordFields,
  ExternalRecordFields,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
} from './common.js';

/**
 * MetricSample — one numeric measurement at one point in time.
 *
 * Deliberately narrow: everything that can be charted, summed per day or
 * compared week over week lands here, whatever produced it. Domain specifics
 * (which meal, which repo) stay in the typed tables and in `metadata`.
 */
export const MetricType = z.enum([
  // nutrition
  'calories',
  'protein-grams',
  'carbs-grams',
  'fat-grams',
  'water-ml',
  'active-calories',
  // body
  'body-weight-kg',
  'steps',
  'sleep-minutes',
  'resting-heart-rate',
  // attention
  'screen-time-minutes',
  'coding-minutes',
  'gaming-minutes',
  'listening-minutes',
  'watching-minutes',
  'learning-minutes',
  // money
  'income',
  'expense',
  'balance',
  // work
  'commits',
  'pull-requests-open',
  'deployments',
  'tasks-completed',
  'notes-created',
]);
export type MetricType = z.infer<typeof MetricType>;

/** Canonical unit per metric type — used for display and for import mapping. */
export const METRIC_UNITS: Record<MetricType, string> = {
  calories: 'kcal',
  'protein-grams': 'g',
  'carbs-grams': 'g',
  'fat-grams': 'g',
  'water-ml': 'ml',
  'active-calories': 'kcal',
  'body-weight-kg': 'kg',
  steps: 'steps',
  'sleep-minutes': 'min',
  'resting-heart-rate': 'bpm',
  'screen-time-minutes': 'min',
  'coding-minutes': 'min',
  'gaming-minutes': 'min',
  'listening-minutes': 'min',
  'watching-minutes': 'min',
  'learning-minutes': 'min',
  income: 'currency',
  expense: 'currency',
  balance: 'currency',
  commits: 'count',
  'pull-requests-open': 'count',
  deployments: 'count',
  'tasks-completed': 'count',
  'notes-created': 'count',
};

/** How much we trust the number. Manual entry beats a scraped estimate. */
export const MetricConfidence = z.enum(['measured', 'reported', 'estimated', 'derived']);
export type MetricConfidence = z.infer<typeof MetricConfidence>;

export const MetricSampleSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  metricType: MetricType,
  value: z.number().finite(),
  unit: z.string().min(1),
  measuredAt: IsoDateTime,
  confidence: MetricConfidence.default('reported'),
  privacyScope: PrivacyScope,
  metadata: MetadataSchema,
});
export type MetricSample = z.infer<typeof MetricSampleSchema>;

export const MetricQuerySchema = z.object({
  metricTypes: z.array(MetricType).optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  sources: z.array(z.string()).optional(),
  limit: z.number().int().positive().max(5000).default(1000),
});
export type MetricQuery = z.infer<typeof MetricQuerySchema>;

/** Daily rollup produced by `aggregateDaily` in @lifeos/core. */
export const MetricDailyPointSchema = z.object({
  date: z.string(),
  metricType: MetricType,
  total: z.number(),
  average: z.number(),
  min: z.number(),
  max: z.number(),
  count: z.number().int().nonnegative(),
  unit: z.string(),
});
export type MetricDailyPoint = z.infer<typeof MetricDailyPointSchema>;
