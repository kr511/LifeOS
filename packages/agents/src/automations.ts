import type {
  Automation,
  AutomationAction,
  AutomationRunResult,
  AutomationTrigger,
} from '@lifeos/schemas';
import {
  buildDailySummary,
  createId,
  nowIso,
  rankTasks,
  renderDailyNote,
  suggestsTask,
  toDayKey,
  type LifeOsStore,
} from '@lifeos/core';

/**
 * Rule-based automation engine.
 *
 * Everything here is deterministic — no model, no network, no API key. AI
 * automations are a separate category (`requiresAi`) that cannot even be
 * enabled until the user has explicitly approved them.
 */

export const DEFAULT_AUTOMATIONS: Array<
  Omit<Automation, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
> = [
  {
    name: 'Morgendliches Tagesbriefing',
    description: 'Fasst Termine, wichtigste Aufgabe, Gewohnheiten und offene Fehler zusammen.',
    enabled: false,
    trigger: { kind: 'schedule', time: '07:30', days: [1, 2, 3, 4, 5] },
    actions: [{ kind: 'daily-briefing', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Abendlicher Tagesbericht',
    description: 'Erstellt die Tageszusammenfassung aus allen erfassten Daten.',
    enabled: false,
    trigger: { kind: 'schedule', time: '21:00', days: [0, 1, 2, 3, 4, 5, 6] },
    actions: [{ kind: 'daily-report', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Wöchentliche Auswertung',
    description: 'Wochenrückblick über Aufgaben, Termine, Gesundheit und Entwicklung.',
    enabled: false,
    trigger: { kind: 'schedule', time: '18:00', days: [0] },
    actions: [{ kind: 'weekly-review', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Monatliche Auswertung',
    description: 'Monatsbericht inklusive Finanzsaldo und Zielfortschritt.',
    enabled: false,
    trigger: { kind: 'schedule', time: '19:00', days: [1] },
    actions: [{ kind: 'monthly-review', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Termine in Aufgaben umwandeln',
    description: 'Erstellt Aufgaben aus Terminen, die nach Vorbereitung aussehen.',
    enabled: false,
    trigger: { kind: 'event', eventName: 'calendar.synced' },
    actions: [{ kind: 'calendar-to-task', params: {} }],
    requiresConfirmation: true,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'GitHub-Fehler hervorheben',
    description: 'Meldet fehlgeschlagene Workflow-Läufe.',
    enabled: false,
    trigger: { kind: 'interval', everyMinutes: 60 },
    actions: [{ kind: 'highlight-failing-builds', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Wichtige ungelesene E-Mails anzeigen',
    description: 'Hebt ungelesene Nachrichten hervor, die als wichtig markiert sind.',
    enabled: false,
    trigger: { kind: 'interval', everyMinutes: 30 },
    actions: [{ kind: 'surface-important-unread-mail', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Neue Obsidian-Dateien indexieren',
    description: 'Startet die Vault-Indexierung, wenn sich Dateien geändert haben.',
    enabled: false,
    trigger: { kind: 'interval', everyMinutes: 15 },
    actions: [{ kind: 'index-new-vault-files', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Connector-Fehler melden',
    description: 'Sammelt Verbindungen mit Fehlern oder abgelaufener Anmeldung.',
    enabled: false,
    trigger: { kind: 'interval', everyMinutes: 60 },
    actions: [{ kind: 'report-connector-errors', params: {} }],
    requiresConfirmation: false,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
  {
    name: 'Daily Note in Obsidian schreiben',
    description: 'Legt die Tagesnotiz in LifeOS/Daily an, sofern sie noch nicht existiert.',
    enabled: false,
    trigger: { kind: 'schedule', time: '06:45', days: [0, 1, 2, 3, 4, 5, 6] },
    actions: [{ kind: 'write-daily-note', params: {} }],
    requiresConfirmation: true,
    requiresAi: false,
    aiApproved: false,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunMessage: null,
    runCount: 0,
    metadata: {},
  },
];

/** Is this trigger due right now? */
export function isDue(
  trigger: AutomationTrigger,
  lastRunAt: string | null,
  now: Date = new Date(),
): boolean {
  switch (trigger.kind) {
    case 'manual':
    case 'event':
      return false;
    case 'interval': {
      if (!lastRunAt) return true;
      return now.getTime() - Date.parse(lastRunAt) >= trigger.everyMinutes * 60_000;
    }
    case 'schedule': {
      if (!trigger.days.includes(now.getDay())) return false;
      const [hour, minute] = trigger.time.split(':').map(Number);
      const scheduled = new Date(now);
      scheduled.setHours(hour ?? 0, minute ?? 0, 0, 0);
      if (now.getTime() < scheduled.getTime()) return false;
      // Already ran today after the scheduled time?
      if (lastRunAt && toDayKey(lastRunAt) === toDayKey(now)) {
        return Date.parse(lastRunAt) < scheduled.getTime();
      }
      return true;
    }
  }
}

export interface AutomationDependencies {
  store: LifeOsStore;
  /** Called for actions that need a connector (vault write, sync trigger). */
  runConnectorAction?: (connectorId: string, action: string, payload: unknown) => Promise<boolean>;
  notify?: (title: string, body: string) => void;
}

export class AutomationEngine {
  constructor(
    private readonly deps: AutomationDependencies,
    private readonly userId = 'local',
  ) {}

  /** Install the default catalogue once, all disabled. */
  async seedDefaults(): Promise<number> {
    const existing = await this.deps.store.list('automations', { limit: 100 });
    if (existing.length > 0) return 0;
    const timestamp = nowIso();
    let created = 0;
    for (const template of DEFAULT_AUTOMATIONS) {
      await this.deps.store.put('automations', {
        ...template,
        id: createId(),
        userId: this.userId,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      created += 1;
    }
    return created;
  }

  async dueAutomations(now: Date = new Date()): Promise<Automation[]> {
    const all = await this.deps.store.list('automations', { limit: 200 });
    return all.filter(
      (automation) =>
        automation.enabled &&
        (!automation.requiresAi || automation.aiApproved) &&
        isDue(automation.trigger, automation.lastRunAt, now),
    );
  }

  async runDue(now: Date = new Date()): Promise<AutomationRunResult[]> {
    const results: AutomationRunResult[] = [];
    for (const automation of await this.dueAutomations(now)) {
      results.push(await this.run(automation, now));
    }
    return results;
  }

  async run(automation: Automation, now: Date = new Date()): Promise<AutomationRunResult> {
    if (automation.requiresAi && !automation.aiApproved) {
      return {
        automationId: automation.id,
        ranAt: nowIso(),
        status: 'skipped',
        message: 'KI-Automatisierung wurde noch nicht freigegeben.',
        producedEntities: [],
      };
    }

    const produced: AutomationRunResult['producedEntities'] = [];
    const messages: string[] = [];
    let status: AutomationRunResult['status'] = 'success';

    for (const action of automation.actions) {
      try {
        const outcome = await this.runAction(action, now);
        messages.push(outcome.message);
        produced.push(...outcome.produced);
        if (outcome.status === 'awaiting-confirmation') status = 'awaiting-confirmation';
      } catch (error) {
        status = 'failed';
        messages.push(error instanceof Error ? error.message : String(error));
      }
    }

    const timestamp = nowIso();
    await this.deps.store.put('automations', {
      ...automation,
      lastRunAt: timestamp,
      lastRunStatus:
        status === 'awaiting-confirmation' ? 'success' : status === 'failed' ? 'failed' : 'success',
      lastRunMessage: messages.join(' · '),
      runCount: automation.runCount + 1,
      updatedAt: timestamp,
    });

    return {
      automationId: automation.id,
      ranAt: timestamp,
      status,
      message: messages.join(' · ') || 'Nichts zu tun.',
      producedEntities: produced,
    };
  }

  private async runAction(
    action: AutomationAction,
    now: Date,
  ): Promise<{
    status: 'success' | 'awaiting-confirmation';
    message: string;
    produced: AutomationRunResult['producedEntities'];
  }> {
    const store = this.deps.store;

    switch (action.kind) {
      case 'daily-briefing': {
        const summary = await this.buildSummary(now);
        const top = rankTasks(await store.list('tasks', { limit: 500 }), now)[0];
        const body = [summary.headline, top ? `Fokus: ${top.task.title}` : null]
          .filter(Boolean)
          .join(' — ');
        this.deps.notify?.('Tagesbriefing', body);
        return { status: 'success', message: `Briefing erstellt: ${body}`, produced: [] };
      }

      case 'daily-report': {
        const summary = await this.buildSummary(now);
        await store.put('summaries', summary);
        return {
          status: 'success',
          message: `Tagesbericht gespeichert (${summary.date})`,
          produced: [{ entity: 'summaries', id: summary.id }],
        };
      }

      case 'weekly-review':
      case 'monthly-review': {
        const summary = await this.buildSummary(now);
        await store.put('summaries', summary);
        return {
          status: 'success',
          message:
            action.kind === 'weekly-review'
              ? 'Wochenauswertung erstellt'
              : 'Monatsauswertung erstellt',
          produced: [{ entity: 'summaries', id: summary.id }],
        };
      }

      case 'calendar-to-task': {
        const events = await store.list('calendarEvents', { limit: 300 });
        const candidates = events.filter(suggestsTask);
        const existing = await store.list('tasks', { limit: 1000 });
        const known = new Set(existing.map((task) => task.originEntityId).filter(Boolean));
        const produced: AutomationRunResult['producedEntities'] = [];

        for (const event of candidates) {
          if (known.has(event.id)) continue;
          const timestamp = nowIso();
          const id = createId();
          await store.put('tasks', {
            id,
            userId: this.userId,
            source: 'lifeos',
            sourceAccountId: null,
            externalId: null,
            importedAt: null,
            lastSyncedAt: null,
            rawPayloadHash: null,
            title: event.title,
            notes: `Automatisch aus Termin am ${event.startsAt.slice(0, 10)} erstellt.`,
            status: 'todo',
            priority: 'medium',
            dueAt: event.startsAt,
            scheduledFor: event.startsAt.slice(0, 10),
            completedAt: null,
            estimateMinutes: null,
            projectId: null,
            tags: ['aus-termin'],
            originEntity: 'calendarEvents',
            originEntityId: event.id,
            privacyScope: 'cloud-synced',
            metadata: {},
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          produced.push({ entity: 'tasks', id });
        }
        return {
          status: 'success',
          message: `${produced.length} Aufgabe(n) aus Terminen erstellt`,
          produced,
        };
      }

      case 'highlight-failing-builds': {
        const failing = await store.list('development', {
          where: (item) => item.conclusion === 'failure',
          sort: { key: 'occurredAt', direction: 'desc' },
          limit: 20,
        });
        if (failing.length > 0) {
          this.deps.notify?.(
            'Fehlgeschlagene Builds',
            failing.map((item) => `${item.repository}: ${item.title}`).join('\n'),
          );
        }
        return {
          status: 'success',
          message: `${failing.length} fehlgeschlagene(r) Build(s)`,
          produced: [],
        };
      }

      case 'surface-important-unread-mail': {
        const mails = await store.list('emails', {
          where: (email) => email.unread && email.important,
          limit: 20,
        });
        return {
          status: 'success',
          message: `${mails.length} wichtige ungelesene E-Mail(s)`,
          produced: [],
        };
      }

      case 'index-new-vault-files': {
        const ran = await this.deps.runConnectorAction?.('obsidian', 'pull', {});
        return {
          status: 'success',
          message: ran ? 'Vault-Indexierung gestartet' : 'Obsidian nicht verbunden — übersprungen',
          produced: [],
        };
      }

      case 'import-paypal-csv': {
        return {
          status: 'success',
          message: 'PayPal-Import wird über die Datei-Auswahl gestartet.',
          produced: [],
        };
      }

      case 'report-connector-errors': {
        const failing = await store.list('connectorAccounts', {
          where: (account) => account.status === 'error' || account.status === 'expired',
          limit: 50,
        });
        if (failing.length > 0) {
          this.deps.notify?.(
            'Connector-Fehler',
            failing
              .map(
                (account) =>
                  `${account.connectorId}: ${account.lastErrorMessage ?? account.status}`,
              )
              .join('\n'),
          );
        }
        return { status: 'success', message: `${failing.length} Connector-Fehler`, produced: [] };
      }

      case 'write-daily-note': {
        const summary = await this.buildSummary(now);
        const contents = renderDailyNote(summary);
        const written = await this.deps.runConnectorAction?.('obsidian', 'create-daily-note', {
          date: summary.date,
          contents,
        });
        return {
          status: written ? 'success' : 'awaiting-confirmation',
          message: written
            ? `Daily Note ${summary.date} geschrieben`
            : 'Daily Note nicht geschrieben (Obsidian nicht verbunden oder Datei existiert)',
          produced: [],
        };
      }

      case 'notify': {
        const title = String(action.params.title ?? 'LifeOS');
        const body = String(action.params.body ?? '');
        this.deps.notify?.(title, body);
        return { status: 'success', message: 'Benachrichtigung gesendet', produced: [] };
      }
    }
  }

  private async buildSummary(now: Date) {
    const store = this.deps.store;
    const [events, tasks, metrics, calendarEvents] = await Promise.all([
      store.list('events', { limit: 2000 }),
      store.list('tasks', { limit: 1000 }),
      store.list('metrics', { limit: 3000 }),
      store.list('calendarEvents', { limit: 500 }),
    ]);
    return buildDailySummary({ date: now, events, tasks, metrics, calendarEvents });
  }
}
