import { z } from 'zod';
import { BaseRecordFields, IsoDateTime, MetadataSchema, PrivacyScope } from './common.js';

/**
 * Agent contracts.
 *
 * The permission level is the enforcement point: an agent declares the
 * highest level it may reach, every tool declares the level it needs, and the
 * runtime refuses any call that exceeds the grant. Nothing that leaves the
 * device or mutates a source runs without an explicit confirmation record.
 */

export const AgentPermissionLevel = z.enum([
  'read',
  'suggest',
  'draft',
  'execute-with-confirmation',
]);
export type AgentPermissionLevel = z.infer<typeof AgentPermissionLevel>;

export const PERMISSION_RANK: Record<AgentPermissionLevel, number> = {
  read: 0,
  suggest: 1,
  draft: 2,
  'execute-with-confirmation': 3,
};

export const AgentIdSchema = z.enum([
  'daily-planner',
  'second-brain',
  'research',
  'coding',
  'project-manager',
  'learning-coach',
  'fitness-coach',
  'nutrition',
  'finance-analyst',
  'email-assistant',
  'calendar-assistant',
  'media-analyst',
  'habit-coach',
  'weekly-report',
  'automation',
]);
export type AgentId = z.infer<typeof AgentIdSchema>;

/** Data domains an agent may be granted. Enforced when building context. */
export const DataScope = z.enum([
  'tasks',
  'projects',
  'calendar',
  'email',
  'documents',
  'memories',
  'metrics',
  'health',
  'finance',
  'development',
  'media',
  'gaming',
  'browser',
  'events',
  'habits',
  'goals',
]);
export type DataScope = z.infer<typeof DataScope>;

export const AgentToolSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  requiredLevel: AgentPermissionLevel,
  dataScopes: z.array(DataScope).default([]),
  /** Actions on this list always need a confirmation, whatever the level. */
  alwaysConfirm: z.boolean().default(false),
  /** True when the effect reaches outside LifeOS (mail, files, messages). */
  sideEffecting: z.boolean().default(false),
});
export type AgentTool = z.infer<typeof AgentToolSchema>;

export const AgentDefinitionSchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  description: z.string(),
  /** Ceiling for this agent — a tool needing more is simply not callable. */
  maxPermissionLevel: AgentPermissionLevel.default('suggest'),
  allowedDataScopes: z.array(DataScope).default([]),
  allowedTools: z.array(z.string()).default([]),
  /** 4 for every agent: agents ship in Phase 4, contracts ship now. */
  phase: z.number().int().min(1).max(4).default(4),
  enabledByDefault: z.boolean().default(false),
  systemPromptTemplate: z.string(),
});
export type AgentDefinition = z.infer<typeof AgentDefinitionSchema>;

/** Actions that require an explicit user confirmation, without exception. */
export const CONFIRMATION_REQUIRED_ACTIONS = [
  'email.send',
  'calendar.write',
  'files.write',
  'files.delete',
  'obsidian.overwrite',
  'discord.send',
  'telegram.send',
  'finance.export',
  'sync.sensitive',
  'memory.persist',
] as const;
export type ConfirmationRequiredAction = (typeof CONFIRMATION_REQUIRED_ACTIONS)[number];

/* -------------------------------------------------------------------------- */
/* AuditLog                                                                    */
/* -------------------------------------------------------------------------- */

export const AuditOutcome = z.enum(['success', 'failed', 'denied', 'cancelled', 'pending']);
export type AuditOutcome = z.infer<typeof AuditOutcome>;

/**
 * Every privileged action leaves a row here — agent runs, connector writes,
 * exports, deletions, cloud syncs of sensitive data. Append-only by policy.
 */
export const AuditLogSchema = z.object({
  ...BaseRecordFields,
  /** Agent id, connector id, or `user` for direct actions. */
  actor: z.string(),
  actorType: z.enum(['agent', 'connector', 'automation', 'user', 'system']).default('user'),
  action: z.string(),
  /** Which data the actor touched, for the "what did it see" question. */
  dataSources: z.array(z.string()).default([]),
  targetEntity: z.string().nullable().default(null),
  targetEntityId: z.string().nullable().default(null),
  summary: z.string(),
  permissionLevel: AgentPermissionLevel.nullable().default(null),
  requiredConfirmation: z.boolean().default(false),
  confirmedByUser: z.boolean().default(false),
  confirmedAt: IsoDateTime.nullable().default(null),
  outcome: AuditOutcome.default('pending'),
  occurredAt: IsoDateTime,
  durationMs: z.number().int().nonnegative().nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

/* -------------------------------------------------------------------------- */
/* Agent runs & pending confirmations                                          */
/* -------------------------------------------------------------------------- */

export const AgentRunSchema = z.object({
  ...BaseRecordFields,
  agentId: AgentIdSchema,
  prompt: z.string(),
  /** Which mode produced the answer — free clipboard mode needs no key. */
  mode: z
    .enum(['manual-clipboard', 'openai-api', 'local-model', 'rules'])
    .default('manual-clipboard'),
  contextSummary: z.array(z.string()).default([]),
  response: z.string().nullable().default(null),
  status: z.enum(['drafted', 'awaiting-user', 'completed', 'failed']).default('drafted'),
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable().default(null),
  tokenEstimate: z.number().int().nonnegative().nullable().default(null),
  privacyScope: PrivacyScope.default('local-only'),
  metadata: MetadataSchema,
});
export type AgentRun = z.infer<typeof AgentRunSchema>;

export const PendingConfirmationSchema = z.object({
  ...BaseRecordFields,
  actor: z.string(),
  action: z.string(),
  summary: z.string(),
  /** Rendered diff/preview so the user sees exactly what will happen. */
  preview: z.string(),
  payload: z.unknown(),
  risk: z.enum(['low', 'medium', 'high']).default('medium'),
  expiresAt: IsoDateTime.nullable().default(null),
  status: z.enum(['pending', 'approved', 'rejected', 'expired']).default('pending'),
  decidedAt: IsoDateTime.nullable().default(null),
});
export type PendingConfirmation = z.infer<typeof PendingConfirmationSchema>;
