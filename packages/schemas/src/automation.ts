import { z } from 'zod';
import { BaseRecordFields, IsoDateTime, MetadataSchema } from './common.js';

/**
 * Automations — deterministic, rule-based, no AI required.
 *
 * Phase 1 ships the engine and the rule catalogue; AI-driven automations are
 * a separate, explicitly approved category (`requiresAi`) that stays off
 * until the user turns it on.
 */

export const AutomationTriggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('schedule'),
    /** Local time HH:mm. Cron is overkill for a single-user daily rhythm. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    days: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
  }),
  z.object({
    kind: z.literal('interval'),
    everyMinutes: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('event'),
    /** e.g. `document.indexed`, `connector.error`, `calendar.event.created` */
    eventName: z.string(),
  }),
  z.object({ kind: z.literal('manual') }),
]);
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;

export const AutomationActionKind = z.enum([
  'daily-briefing',
  'daily-report',
  'weekly-review',
  'monthly-review',
  'calendar-to-task',
  'highlight-failing-builds',
  'surface-important-unread-mail',
  'index-new-vault-files',
  'import-paypal-csv',
  'report-connector-errors',
  'write-daily-note',
  'notify',
]);
export type AutomationActionKind = z.infer<typeof AutomationActionKind>;

export const AutomationActionSchema = z.object({
  kind: AutomationActionKind,
  params: z.record(z.string(), z.unknown()).default({}),
});
export type AutomationAction = z.infer<typeof AutomationActionSchema>;

export const AutomationSchema = z.object({
  ...BaseRecordFields,
  name: z.string().min(1),
  description: z.string().default(''),
  enabled: z.boolean().default(false),
  trigger: AutomationTriggerSchema,
  actions: z.array(AutomationActionSchema).min(1),
  /** True when an action leaves the device or mutates a source. */
  requiresConfirmation: z.boolean().default(false),
  /** AI automations must be explicitly approved before they can be enabled. */
  requiresAi: z.boolean().default(false),
  aiApproved: z.boolean().default(false),
  lastRunAt: IsoDateTime.nullable().default(null),
  lastRunStatus: z.enum(['success', 'failed', 'skipped']).nullable().default(null),
  lastRunMessage: z.string().nullable().default(null),
  runCount: z.number().int().nonnegative().default(0),
  metadata: MetadataSchema,
});
export type Automation = z.infer<typeof AutomationSchema>;

export const AutomationRunResultSchema = z.object({
  automationId: z.string(),
  ranAt: IsoDateTime,
  status: z.enum(['success', 'failed', 'skipped', 'awaiting-confirmation']),
  message: z.string(),
  producedEntities: z.array(z.object({ entity: z.string(), id: z.string() })).default([]),
});
export type AutomationRunResult = z.infer<typeof AutomationRunResultSchema>;
