import { describe, expect, it } from 'vitest';
import { MemoryStore, seedDemoData } from '@lifeos/core';
import { AGENT_DEFINITIONS, getAgent } from './registry.js';
import {
  checkPermission,
  describeDenial,
  isConfirmationRequiredAction,
  requiresConfirmation,
} from './permissions.js';
import { AGENT_TOOLS, getTool, TOOL_MAP } from './tools.js';
import { AuditLogger, ConfirmationQueue } from './audit.js';
import { buildAgentContext, buildPrompt } from './context-builder.js';
import {
  budgetMonthKey,
  checkBudget,
  createProvider,
  estimateCostUsd,
  ManualClipboardProvider,
  spendThisMonth,
} from './providers.js';
import { AutomationEngine, DEFAULT_AUTOMATIONS, isDue } from './automations.js';
import { AgentRuntime, IMPLEMENTED_TOOL_IDS } from './runtime.js';

const settings = {
  mode: 'openai-api' as const,
  apiKeyRef: null,
  model: 'gpt-4o-mini',
  monthlyBudgetUsd: 5,
  spentThisMonthUsd: 0,
  budgetMonth: budgetMonthKey(),
  warnAboveUsd: 1,
  localModelEndpoint: null,
};

describe('permission model', () => {
  it('refuses a tool the agent was not granted', () => {
    const agent = getAgent('nutrition')!;
    const result = checkPermission(agent, TOOL_MAP['email.send']!);
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.denial.reason).toBe('tool-not-allowed');
  });

  it('refuses a tool that needs a higher level than the agent has', () => {
    const readOnly = { ...getAgent('finance-analyst')!, allowedTools: ['finance.export'] };
    const result = checkPermission(readOnly, TOOL_MAP['finance.export']!);
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.denial.reason).toBe('level-too-low');
  });

  it('refuses a tool touching data outside the agent grant', () => {
    const agent = { ...getAgent('nutrition')!, allowedTools: ['finance.read'] };
    const result = checkPermission(agent, TOOL_MAP['finance.read']!);
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.denial.reason).toBe('scope-not-granted');
  });

  it('allows a granted tool within the level and scopes', () => {
    const agent = getAgent('daily-planner')!;
    const result = checkPermission(agent, TOOL_MAP['tasks.list']!);
    expect(result.allowed).toBe(true);
  });

  it('marks side-effecting tools as confirmation-required', () => {
    for (const id of [
      'email.send',
      'calendar.write',
      'files.write',
      'obsidian.overwrite',
      'memory.persist',
    ]) {
      expect(requiresConfirmation(TOOL_MAP[id]!)).toBe(true);
      expect(isConfirmationRequiredAction(id)).toBe(true);
    }
    expect(requiresConfirmation(TOOL_MAP['tasks.list']!)).toBe(false);
  });

  it('explains every denial in words', () => {
    expect(describeDenial({ reason: 'tool-not-allowed', toolId: 'x' })).toContain(
      'nicht freigegeben',
    );
    expect(describeDenial({ reason: 'scope-not-granted', scopes: ['finance'] })).toContain(
      'finance',
    );
  });

  it('offers no tool that moves money', () => {
    const forbidden = AGENT_TOOLS.filter((tool) =>
      /transfer|pay\b|payment|überweis/i.test(`${tool.id} ${tool.name}`),
    );
    expect(forbidden).toEqual([]);
  });

  it('every agent references only tools that exist', () => {
    for (const agent of AGENT_DEFINITIONS) {
      for (const toolId of agent.allowedTools) {
        expect(getTool(toolId), `${agent.id} references unknown tool ${toolId}`).not.toBeNull();
      }
    }
  });

  it('ships the fifteen planned agents', () => {
    expect(AGENT_DEFINITIONS).toHaveLength(15);
    expect(AGENT_DEFINITIONS.every((agent) => agent.systemPromptTemplate.length > 40)).toBe(true);
  });
});

describe('context builder', () => {
  it('only reads the data domains the agent was granted', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);

    const nutrition = await buildAgentContext(store, getAgent('nutrition')!);
    expect(nutrition.usedScopes).not.toContain('finance');
    expect(nutrition.usedScopes).not.toContain('email');
    expect(nutrition.usedScopes).not.toContain('documents');

    const brain = await buildAgentContext(store, getAgent('second-brain')!);
    expect(brain.usedScopes).toContain('documents');
    expect(brain.usedScopes).not.toContain('finance');
  });

  it('estimates tokens and records what it saw', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);

    const context = await buildAgentContext(store, getAgent('daily-planner')!);
    expect(context.estimatedTokens).toBeGreaterThan(0);
    expect(context.sections.length).toBeGreaterThan(0);
    expect(context.agentId).toBe('daily-planner');
  });

  it('builds a prompt containing the rules and the question', async () => {
    const store = new MemoryStore();
    await store.init();
    const agent = getAgent('daily-planner')!;
    const context = await buildAgentContext(store, agent);
    const prompt = buildPrompt(agent, context, 'Was ist heute wichtig?');

    expect(prompt).toContain(agent.systemPromptTemplate);
    expect(prompt).toContain('Was ist heute wichtig?');
    expect(prompt).toContain('Nutze ausschließlich die oben genannten Daten.');
  });

  it('handles an empty store without throwing', async () => {
    const store = new MemoryStore();
    await store.init();
    const context = await buildAgentContext(store, getAgent('weekly-report')!);
    expect(context.sections.every((section) => section.lines.length > 0)).toBe(true);
  });
});

describe('AI providers', () => {
  it('defaults to the free clipboard mode', async () => {
    const provider = createProvider({ ...settings, mode: 'manual-clipboard' });
    expect(provider.costsMoney).toBe(false);

    const result = await provider.complete({ prompt: 'Hallo' });
    expect(result.status).toBe('awaiting-user');
    expect(result.clipboardPayload).toBe('Hallo');
  });

  it('falls back to clipboard mode when the API key is missing', () => {
    const provider = createProvider(settings, { apiKey: null });
    expect(provider).toBeInstanceOf(ManualClipboardProvider);
  });

  it('refuses a request that would exceed the monthly budget', () => {
    const exhausted = checkBudget({ ...settings, spentThisMonthUsd: 5 }, 100_000, 2000);
    expect(exhausted.allowed).toBe(false);
    expect(exhausted.message).toMatch(/budget/i);
  });

  it('allows a request inside the budget and warns near the threshold', () => {
    const check = checkBudget(settings, 1000, 500);
    expect(check.allowed).toBe(true);
    expect(check.estimatedCostUsd).toBeGreaterThan(0);
    expect(check.warn).toBe(false);
  });

  it('estimates cost from the model price table', () => {
    expect(estimateCostUsd('gpt-4o-mini', 1_000_000, 0)).toBeCloseTo(0.15);
    // An unknown model falls back to the cheapest known price rather than 0.
    expect(estimateCostUsd('unbekannt', 1_000_000, 0)).toBeGreaterThan(0);
  });
});

describe('audit log', () => {
  it('records who did what, on which data, with which outcome', async () => {
    const store = new MemoryStore();
    await store.init();
    const audit = new AuditLogger(store);

    const entry = await audit.record({
      actor: 'obsidian',
      actorType: 'connector',
      action: 'obsidian.overwrite',
      summary: 'Notiz geändert',
      dataSources: ['obsidian'],
      requiredConfirmation: true,
      confirmedByUser: true,
      outcome: 'success',
    });

    expect(entry.confirmedAt).not.toBeNull();
    expect(entry.privacyScope).toBe('local-only');
    expect(await audit.recent()).toHaveLength(1);
    expect(await audit.forActor('obsidian')).toHaveLength(1);
  });

  it('closes out a pending entry', async () => {
    const store = new MemoryStore();
    await store.init();
    const audit = new AuditLogger(store);
    const entry = await audit.record({ actor: 'user', action: 'x', summary: 'y' });
    expect(entry.outcome).toBe('pending');

    await audit.complete(entry.id, 'failed', { errorMessage: 'kaputt' });
    const [updated] = await audit.recent();
    expect(updated!.outcome).toBe('failed');
    expect(updated!.errorMessage).toBe('kaputt');
  });
});

describe('confirmation queue', () => {
  it('holds an action until it is approved or rejected', async () => {
    const store = new MemoryStore();
    await store.init();
    const queue = new ConfirmationQueue(store);

    const request = await queue.request({
      actor: 'calendar-assistant',
      action: 'calendar.write',
      summary: 'Termin anlegen',
      preview: 'Montag 10:00',
    });
    expect(await queue.pending()).toHaveLength(1);

    const decided = await queue.decide(request.id, true);
    expect(decided!.status).toBe('approved');
    expect(await queue.pending()).toHaveLength(0);
  });

  it('expires stale requests rather than leaving them actionable', async () => {
    const store = new MemoryStore();
    await store.init();
    const queue = new ConfirmationQueue(store);
    const request = await queue.request({
      actor: 'x',
      action: 'email.send',
      summary: 's',
      preview: 'p',
      expiresInMinutes: -1,
    });

    expect(await queue.pending()).toHaveLength(0);
    const stored = await store.get('confirmations', request.id);
    expect(stored!.status).toBe('expired');
  });
});

describe('automations', () => {
  it('ships every catalogue entry disabled', () => {
    expect(DEFAULT_AUTOMATIONS.every((automation) => !automation.enabled)).toBe(true);
    expect(DEFAULT_AUTOMATIONS.every((automation) => !automation.requiresAi)).toBe(true);
  });

  it('seeds defaults exactly once', async () => {
    const store = new MemoryStore();
    await store.init();
    const engine = new AutomationEngine({ store });

    expect(await engine.seedDefaults()).toBe(DEFAULT_AUTOMATIONS.length);
    expect(await engine.seedDefaults()).toBe(0);
  });

  it('fires an interval trigger only once the interval has elapsed', () => {
    const now = new Date('2026-03-10T12:00:00');
    expect(isDue({ kind: 'interval', everyMinutes: 60 }, null, now)).toBe(true);
    expect(isDue({ kind: 'interval', everyMinutes: 60 }, '2026-03-10T11:30:00', now)).toBe(false);
    expect(isDue({ kind: 'interval', everyMinutes: 60 }, '2026-03-10T10:30:00', now)).toBe(true);
  });

  it('fires a schedule trigger after its time, once per day', () => {
    const now = new Date('2026-03-10T08:00:00'); // Tuesday
    const trigger = { kind: 'schedule' as const, time: '07:30', days: [2] };

    expect(isDue(trigger, null, now)).toBe(true);
    expect(isDue(trigger, '2026-03-10T07:35:00', now)).toBe(false);
    expect(isDue({ ...trigger, days: [0] }, null, now)).toBe(false);
    expect(isDue({ ...trigger, time: '09:00' }, null, now)).toBe(false);
  });

  it('never auto-fires manual or event triggers', () => {
    expect(isDue({ kind: 'manual' }, null)).toBe(false);
    expect(isDue({ kind: 'event', eventName: 'x' }, null)).toBe(false);
  });

  it('skips an AI automation that has not been approved', async () => {
    const store = new MemoryStore();
    await store.init();
    const engine = new AutomationEngine({ store });
    await engine.seedDefaults();

    const [automation] = await store.list('automations', { limit: 1 });
    const aiAutomation = { ...automation!, requiresAi: true, aiApproved: false, enabled: true };
    await store.put('automations', aiAutomation);

    const result = await engine.run(aiAutomation);
    expect(result.status).toBe('skipped');
    expect(result.message).toContain('freigegeben');
  });

  it('runs the daily report and stores a summary', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);
    const engine = new AutomationEngine({ store });
    await engine.seedDefaults();

    const automations = await store.list('automations', { limit: 100 });
    const report = automations.find((entry) => entry.actions[0]?.kind === 'daily-report')!;

    const result = await engine.run(report);
    expect(result.status).toBe('success');
    expect(await store.count('summaries')).toBe(1);
  });

  it('converts preparation-style appointments into tasks without duplicating', async () => {
    const store = new MemoryStore();
    await store.init();
    await seedDemoData(store);
    await store.put('calendarEvents', {
      id: 'prep',
      userId: 'local',
      source: 'demo',
      sourceAccountId: null,
      externalId: 'prep',
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      calendarId: 'primary',
      calendarName: null,
      title: 'Präsentation vorbereiten',
      description: null,
      location: null,
      startsAt: '2026-03-11T09:00:00',
      endsAt: '2026-03-11T10:00:00',
      allDay: false,
      timeZone: null,
      status: 'confirmed',
      busy: true,
      recurringEventId: null,
      attendees: [],
      conferenceUrl: null,
      htmlLink: null,
      writable: true,
      tags: [],
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });

    const engine = new AutomationEngine({ store });
    await engine.seedDefaults();
    const automations = await store.list('automations', { limit: 100 });
    const rule = automations.find((entry) => entry.actions[0]?.kind === 'calendar-to-task')!;

    const first = await engine.run(rule);
    expect(first.producedEntities.length).toBeGreaterThanOrEqual(1);

    // The point of the test: running again must not create the tasks twice.
    const second = await engine.run(rule);
    expect(second.producedEntities).toHaveLength(0);
  });
});

describe('budget month rollover', () => {
  it('ignores spend stamped with a previous month', () => {
    const stale = { ...settings, spentThisMonthUsd: 4.9, budgetMonth: '2020-01' };
    expect(spendThisMonth(stale)).toBe(0);
    // With the stale counter ignored, the full budget is available again.
    expect(checkBudget(stale, 1000, 500).allowed).toBe(true);
  });

  it('counts spend stamped with the current month', () => {
    const current = { ...settings, spentThisMonthUsd: 4.9, budgetMonth: budgetMonthKey() };
    expect(spendThisMonth(current)).toBeCloseTo(4.9);
    expect(checkBudget(current, 1_000_000, 100_000).allowed).toBe(false);
  });
});

describe('agent runtime', () => {
  const planner = getAgent('daily-planner')!;

  function makeRuntime(options: { approve: boolean } = { approve: true }) {
    const store = new MemoryStore();
    const confirmations: string[] = [];
    const runtime = new AgentRuntime({
      store,
      audit: new AuditLogger(store),
      confirm: async (request) => {
        confirmations.push(request.action);
        return options.approve;
      },
    });
    return { store, runtime, confirmations };
  }

  it('refuses a tool outside the agent allow-list and still audits it', async () => {
    const { store, runtime } = makeRuntime();
    await store.init();

    const outcome = await runtime.execute(planner, { toolId: 'email.send' });
    expect(outcome.status).toBe('denied');

    const log = await store.list('auditLogs', { limit: 10 });
    expect(log).toHaveLength(1);
    expect(log[0]?.outcome).toBe('denied');
    expect(log[0]?.actor).toBe('daily-planner');
  });

  it('refuses an unknown tool id', async () => {
    const { runtime } = makeRuntime();
    const outcome = await runtime.execute(planner, { toolId: 'does.not.exist' });
    expect(outcome.status).toBe('denied');
  });

  it('runs a read tool without asking for confirmation', async () => {
    const { store, runtime, confirmations } = makeRuntime();
    await store.init();

    const outcome = await runtime.execute(planner, { toolId: 'tasks.list' });
    expect(outcome.status).toBe('ok');
    expect(confirmations).toHaveLength(0);
  });

  it('changes nothing when the user declines a confirmed action', async () => {
    const store = new MemoryStore();
    await store.init();
    const runtime = new AgentRuntime({
      store,
      audit: new AuditLogger(store),
      confirm: async () => false,
    });
    // A planner cannot create tasks; the automation agent can.
    const executor = { ...planner, maxPermissionLevel: 'execute-with-confirmation' as const,
      allowedTools: [...planner.allowedTools, 'tasks.create'] };

    const outcome = await runtime.execute(executor, {
      toolId: 'tasks.create',
      input: { title: 'Sollte nicht entstehen' },
    });
    expect(outcome.status).toBe('cancelled');
    expect(await store.count('tasks')).toBe(0);

    const log = await store.list('auditLogs', { limit: 10 });
    expect(log[0]?.requiredConfirmation).toBe(true);
    expect(log[0]?.confirmedByUser).toBe(false);
  });

  it('creates the task once the user approves, and records the approval', async () => {
    const { store, runtime } = makeRuntime({ approve: true });
    await store.init();
    const executor = { ...planner, maxPermissionLevel: 'execute-with-confirmation' as const,
      allowedTools: [...planner.allowedTools, 'tasks.create'] };

    const outcome = await runtime.execute(executor, {
      toolId: 'tasks.create',
      input: { title: 'Vom Agenten angelegt' },
    });
    expect(outcome.status).toBe('ok');

    const tasks = await store.list('tasks', { limit: 10 });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe('Vom Agenten angelegt');

    const log = await store.list('auditLogs', { limit: 10 });
    expect(log[0]?.confirmedByUser).toBe(true);
    expect(log[0]?.outcome).toBe('success');
  });

  it('reports which of an agent tools are reachable and implemented', () => {
    const { runtime } = makeRuntime();
    const available = runtime.availableTools(planner);
    expect(available.length).toBeGreaterThan(0);
    expect(available.every((entry) => entry.allowed)).toBe(true);
  });

  it('never exposes a money-moving tool', () => {
    expect(IMPLEMENTED_TOOL_IDS.some((id) => /transfer|pay|payment/i.test(id))).toBe(false);
  });
});
