import { z } from 'zod';
import {
  BaseRecordFields,
  ExternalRecordFields,
  IsoDate,
  IsoDateTime,
  MetadataSchema,
  PrivacyScope,
  TagList,
} from './common.js';

/* -------------------------------------------------------------------------- */
/* Task                                                                        */
/* -------------------------------------------------------------------------- */

export const TaskStatus = z.enum(['inbox', 'todo', 'in-progress', 'blocked', 'done', 'cancelled']);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskPriority = z.enum(['none', 'low', 'medium', 'high', 'critical']);
export type TaskPriority = z.infer<typeof TaskPriority>;

export const TASK_PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

export const TaskSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  title: z.string().min(1),
  notes: z.string().nullable().default(null),
  status: TaskStatus.default('todo'),
  priority: TaskPriority.default('none'),
  dueAt: IsoDateTime.nullable().default(null),
  scheduledFor: IsoDate.nullable().default(null),
  completedAt: IsoDateTime.nullable().default(null),
  estimateMinutes: z.number().int().positive().nullable().default(null),
  projectId: z.string().nullable().default(null),
  tags: TagList,
  /** Where this task came from: an email, a calendar event, a note … */
  originEntity: z.string().nullable().default(null),
  originEntityId: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type Task = z.infer<typeof TaskSchema>;

export const TaskDraftSchema = TaskSchema.partial({
  id: true,
  userId: true,
  createdAt: true,
  updatedAt: true,
  source: true,
});
export type TaskDraft = z.input<typeof TaskDraftSchema>;

/* -------------------------------------------------------------------------- */
/* Project                                                                     */
/* -------------------------------------------------------------------------- */

export const ProjectStatus = z.enum(['idea', 'active', 'paused', 'done', 'archived']);
export type ProjectStatus = z.infer<typeof ProjectStatus>;

export const ProjectSchema = z.object({
  ...BaseRecordFields,
  ...ExternalRecordFields,
  name: z.string().min(1),
  description: z.string().nullable().default(null),
  status: ProjectStatus.default('active'),
  color: z.string().nullable().default(null),
  startedAt: IsoDateTime.nullable().default(null),
  targetDate: IsoDate.nullable().default(null),
  completedAt: IsoDateTime.nullable().default(null),
  tags: TagList,
  /** Links into other domains — repo URL, vault folder, Vercel project id. */
  repositoryUrl: z.string().nullable().default(null),
  vaultFolder: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

/* -------------------------------------------------------------------------- */
/* Habit                                                                       */
/* -------------------------------------------------------------------------- */

export const HabitCadence = z.enum(['daily', 'weekly', 'monthly', 'custom']);
export type HabitCadence = z.infer<typeof HabitCadence>;

export const HabitSchema = z.object({
  ...BaseRecordFields,
  name: z.string().min(1),
  description: z.string().nullable().default(null),
  cadence: HabitCadence.default('daily'),
  /** Target count per cadence period, e.g. 3 workouts per week. */
  targetCount: z.number().int().positive().default(1),
  /** Optional metric that auto-completes the habit (e.g. steps >= 8000). */
  linkedMetricType: z.string().nullable().default(null),
  linkedMetricThreshold: z.number().nullable().default(null),
  active: z.boolean().default(true),
  color: z.string().nullable().default(null),
  tags: TagList,
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type Habit = z.infer<typeof HabitSchema>;

export const HabitEntrySchema = z.object({
  ...BaseRecordFields,
  habitId: z.string().min(1),
  date: IsoDate,
  count: z.number().int().nonnegative().default(1),
  note: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('cloud-synced'),
});
export type HabitEntry = z.infer<typeof HabitEntrySchema>;

/* -------------------------------------------------------------------------- */
/* Goal                                                                        */
/* -------------------------------------------------------------------------- */

export const GoalHorizon = z.enum(['week', 'month', 'quarter', 'year', 'life']);
export type GoalHorizon = z.infer<typeof GoalHorizon>;

export const GoalSchema = z.object({
  ...BaseRecordFields,
  title: z.string().min(1),
  description: z.string().nullable().default(null),
  horizon: GoalHorizon.default('quarter'),
  targetValue: z.number().nullable().default(null),
  currentValue: z.number().nullable().default(null),
  unit: z.string().nullable().default(null),
  linkedMetricType: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  dueDate: IsoDate.nullable().default(null),
  achievedAt: IsoDateTime.nullable().default(null),
  /** Markdown note in LifeOS/Goals that mirrors this goal. */
  vaultPath: z.string().nullable().default(null),
  tags: TagList,
  privacyScope: PrivacyScope.default('cloud-synced'),
  metadata: MetadataSchema,
});
export type Goal = z.infer<typeof GoalSchema>;

/* -------------------------------------------------------------------------- */
/* DailySummary                                                                */
/* -------------------------------------------------------------------------- */

export const DailySummarySchema = z.object({
  ...BaseRecordFields,
  date: IsoDate,
  /** Rule-based summary — always available, no AI required. */
  headline: z.string(),
  highlights: z.array(z.string()).default([]),
  /** Optional AI narrative; null unless the user ran an AI summary. */
  narrative: z.string().nullable().default(null),
  narrativeSource: z.enum(['rules', 'openai', 'local-model', 'manual']).default('rules'),
  metrics: z.record(z.string(), z.number()).default({}),
  eventCount: z.number().int().nonnegative().default(0),
  tasksCompleted: z.number().int().nonnegative().default(0),
  /** Path of the generated daily note in the vault, when written. */
  vaultPath: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type DailySummary = z.infer<typeof DailySummarySchema>;
