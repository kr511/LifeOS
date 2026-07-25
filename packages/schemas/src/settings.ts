import { z } from 'zod';
import { IsoDateTime, PrivacyScope } from './common.js';

/* -------------------------------------------------------------------------- */
/* Dashboard widgets                                                           */
/* -------------------------------------------------------------------------- */

export const WidgetId = z.enum([
  'today-agenda',
  'open-tasks',
  'top-priority',
  'nutrition',
  'body',
  'activity',
  'training',
  'finance',
  'github-activity',
  'deployments',
  'learning-time',
  'browser-time',
  'media-consumption',
  'gaming-time',
  'recent-notes',
  'correlations',
  'connector-errors',
  'ai-daily-summary',
  'habits',
  'goals',
  'sync-status',
]);
export type WidgetId = z.infer<typeof WidgetId>;

export const WidgetSize = z.enum(['sm', 'md', 'lg', 'xl']);
export type WidgetSize = z.infer<typeof WidgetSize>;

export const WidgetConfigSchema = z.object({
  id: WidgetId,
  visible: z.boolean().default(true),
  order: z.number().int().nonnegative().default(0),
  size: WidgetSize.default('md'),
  /** Restrict the widget to these connector ids; empty means "all". */
  sourceFilter: z.array(z.string()).default([]),
  settings: z.record(z.string(), z.unknown()).default({}),
});
export type WidgetConfig = z.infer<typeof WidgetConfigSchema>;

/** Static description of a widget: what it shows and where the data lives. */
export const WidgetDescriptorSchema = z.object({
  id: WidgetId,
  title: z.string(),
  description: z.string(),
  defaultSize: WidgetSize,
  privacyScope: PrivacyScope,
  /** Connectors that feed it — used for the "no data yet" hint. */
  sources: z.array(z.string()).default([]),
  category: z.enum(['planning', 'health', 'finance', 'development', 'media', 'system']),
});
export type WidgetDescriptor = z.infer<typeof WidgetDescriptorSchema>;

/* -------------------------------------------------------------------------- */
/* App settings                                                                */
/* -------------------------------------------------------------------------- */

export const ThemeMode = z.enum(['light', 'dark', 'system']);
export type ThemeMode = z.infer<typeof ThemeMode>;

export const AiMode = z.enum(['manual-clipboard', 'openai-api', 'local-model', 'off']);
export type AiMode = z.infer<typeof AiMode>;

export const AiSettingsSchema = z.object({
  mode: AiMode.default('manual-clipboard'),
  /** Reference into the secret store, never the key itself. */
  apiKeyRef: z.string().nullable().default(null),
  model: z.string().default('gpt-4o-mini'),
  /** Hard stop so an API-mode mistake can never run up a bill silently. */
  monthlyBudgetUsd: z.number().nonnegative().default(5),
  spentThisMonthUsd: z.number().nonnegative().default(0),
  /** `YYYY-MM` the spend belongs to, so the counter resets on its own. */
  budgetMonth: z.string().nullable().default(null),
  warnAboveUsd: z.number().nonnegative().default(1),
  localModelEndpoint: z.string().nullable().default(null),
});
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export const PrivacySettingsSchema = z.object({
  /** Master switch. Off means nothing at all leaves the device. */
  cloudSyncEnabled: z.boolean().default(false),
  /** Opt-in only, default off, no hidden analytics anywhere. */
  telemetryEnabled: z.boolean().default(false),
  encryptSensitiveFields: z.boolean().default(true),
  /** Ask before any record classified `sensitive` is uploaded. */
  confirmSensitiveSync: z.boolean().default(true),
  redactExports: z.boolean().default(false),
  autoDeleteRawPayloadsAfterDays: z.number().int().positive().nullable().default(30),
});
export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export const VaultSettingsSchema = z.object({
  vaultPath: z.string().nullable().default(null),
  /** Folders LifeOS owns inside the vault. */
  folders: z
    .object({
      inbox: z.string().default('LifeOS/Inbox'),
      daily: z.string().default('LifeOS/Daily'),
      projects: z.string().default('LifeOS/Projects'),
      knowledge: z.string().default('LifeOS/Knowledge'),
      goals: z.string().default('LifeOS/Goals'),
      memory: z.string().default('LifeOS/Memory'),
      reports: z.string().default('LifeOS/Reports'),
      attachments: z.string().default('LifeOS/Attachments'),
    })
    .prefault({}),
  dailyNoteFormat: z.string().default('yyyy-MM-dd'),
  watchForChanges: z.boolean().default(true),
  /** Never true by default: writes to existing notes always ask first. */
  allowOverwriteWithoutConfirmation: z.boolean().default(false),
  ignoredGlobs: z.array(z.string()).default(['.obsidian/**', '.trash/**', '.git/**']),
});
export type VaultSettings = z.infer<typeof VaultSettingsSchema>;

export const AppSettingsSchema = z.object({
  theme: ThemeMode.default('system'),
  locale: z.string().default('de-DE'),
  weekStartsOn: z.number().int().min(0).max(6).default(1),
  reducedMotion: z.boolean().default(false),
  demoMode: z.boolean().default(false),
  widgets: z.array(WidgetConfigSchema).default([]),
  ai: AiSettingsSchema.prefault({}),
  privacy: PrivacySettingsSchema.prefault({}),
  vault: VaultSettingsSchema.prefault({}),
  /** Explicitly granted local directories. Nothing outside them is read. */
  allowedDirectories: z.array(z.string()).default([]),
  featureFlags: z.array(z.string()).default([]),
  updatedAt: IsoDateTime.optional(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

export const FEATURE_FLAGS = {
  yazioExperimental: 'yazio-experimental',
  semanticSearch: 'semantic-search',
  aiApiMode: 'ai-api-mode',
} as const;
