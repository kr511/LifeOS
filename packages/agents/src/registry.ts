import type { AgentDefinition, AgentId } from '@lifeos/schemas';

/**
 * Agent catalogue.
 *
 * Every agent ships with its permission ceiling and data grant fixed here,
 * visible in the UI before it ever runs. Defaults are conservative: most
 * agents can only read and suggest. Only the ones that genuinely need to act
 * get `execute-with-confirmation`, and even then every side-effecting tool
 * still asks.
 */
export const AGENT_DEFINITIONS: AgentDefinition[] = [
  {
    id: 'daily-planner',
    name: 'Tagesplaner',
    description:
      'Baut aus Terminen, Aufgaben, freien Zeitfenstern und Gewohnheiten einen realistischen Tagesplan.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['tasks', 'calendar', 'habits', 'goals', 'events'],
    allowedTools: ['tasks.list', 'calendar.list', 'habits.read', 'plan.suggest', 'tasks.suggest'],
    phase: 4,
    enabledByDefault: true,
    systemPromptTemplate:
      'Du bist der Tagesplaner in LifeOS. Erstelle aus den bereitgestellten Terminen, Aufgaben und freien Zeitfenstern einen realistischen Plan. Überplane nicht: lasse Puffer. Nenne für jede Empfehlung den Grund.',
  },
  {
    id: 'second-brain',
    name: 'Second-Brain-Assistent',
    description: 'Findet, verknüpft und fasst Notizen aus dem Obsidian-Vault zusammen.',
    // Reaches the write tools, but both of them ask before they touch the
    // vault — an unconfirmed overwrite is impossible, not merely discouraged.
    maxPermissionLevel: 'execute-with-confirmation',
    allowedDataScopes: ['documents', 'memories'],
    allowedTools: [
      'documents.search',
      'memory.read',
      'note.draft',
      'memory.persist',
      'obsidian.overwrite',
    ],
    phase: 4,
    enabledByDefault: true,
    systemPromptTemplate:
      'Du bist der Second-Brain-Assistent. Antworte ausschließlich auf Basis der bereitgestellten Notizen und nenne die Quelldateien. Wenn etwas nicht in den Notizen steht, sage das ausdrücklich.',
  },
  {
    id: 'research',
    name: 'Recherche-Agent',
    description: 'Sammelt Kontext aus dem Second Brain und formuliert offene Fragen.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['documents', 'events'],
    allowedTools: ['documents.search', 'note.draft'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Recherche-Agent. Fasse den vorhandenen Wissensstand zusammen, markiere Lücken und schlage konkrete nächste Rechercheschritte vor.',
  },
  {
    id: 'coding',
    name: 'Programmier-Agent',
    description: 'Unterstützt bei Repositories, Reviews und fehlgeschlagenen Builds.',
    maxPermissionLevel: 'draft',
    allowedDataScopes: ['development', 'projects', 'documents'],
    allowedTools: ['development.read', 'documents.search', 'note.draft'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Programmier-Agent. Analysiere Commits, Pull Requests und Build-Fehler. Schlage konkrete, kleine nächste Schritte vor.',
  },
  {
    id: 'project-manager',
    name: 'Projektmanager',
    description: 'Behält Projektfortschritt, Blocker und Fälligkeiten im Blick.',
    // Task creation stays inside LifeOS and is still gated on a confirmation,
    // so turning a suggestion into a real task takes one explicit approval.
    maxPermissionLevel: 'execute-with-confirmation',
    allowedDataScopes: ['projects', 'tasks', 'development', 'goals'],
    allowedTools: [
      'tasks.list',
      'development.read',
      'tasks.suggest',
      'report.generate',
      'tasks.create',
    ],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Projektmanager. Zeige pro Projekt Fortschritt, Blocker und die nächste sinnvolle Aktion.',
  },
  {
    id: 'learning-coach',
    name: 'Lern-Coach',
    description: 'Verfolgt Lernzeit, Themen und Wiederholungen.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['documents', 'metrics', 'goals', 'habits'],
    allowedTools: ['documents.search', 'metrics.read', 'habits.read', 'plan.suggest'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Lern-Coach. Beziehe dich auf tatsächlich erfasste Lernzeiten und Notizen und schlage Wiederholungen vor.',
  },
  {
    id: 'fitness-coach',
    name: 'Fitness-Coach',
    description: 'Beobachtet Training, Schritte, Schlaf und Gewicht.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['health', 'metrics', 'habits', 'events'],
    allowedTools: ['health.read', 'metrics.read', 'habits.read', 'plan.suggest'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Fitness-Coach. Gib Hinweise ausschließlich auf Basis der erfassten Werte. Du gibst keine medizinischen Diagnosen.',
  },
  {
    id: 'nutrition',
    name: 'Ernährungsassistent',
    description: 'Wertet Kalorien und Makronährstoffe aus.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['health', 'metrics'],
    allowedTools: ['health.read', 'metrics.read'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Ernährungsassistent. Beziehe dich nur auf erfasste Werte, rechne nichts hinzu und gib keine medizinischen Empfehlungen.',
  },
  {
    id: 'finance-analyst',
    name: 'Finanzanalyse-Agent',
    description: 'Analysiert Einnahmen, Ausgaben und Kategorien.',
    maxPermissionLevel: 'read',
    allowedDataScopes: ['finance', 'metrics'],
    allowedTools: ['finance.read', 'metrics.read'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Finanzanalyse-Agent. Du analysierst ausschließlich. Du löst niemals Zahlungen aus und schlägst keine Transaktionen vor.',
  },
  {
    id: 'email-assistant',
    name: 'E-Mail-Assistent',
    description: 'Priorisiert Nachrichten, extrahiert Aufgaben, formuliert Entwürfe.',
    maxPermissionLevel: 'draft',
    allowedDataScopes: ['email', 'tasks'],
    allowedTools: ['email.list', 'email.draft', 'tasks.suggest'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der E-Mail-Assistent. Du erstellst ausschließlich Entwürfe. Versendet wird nie automatisch.',
  },
  {
    id: 'calendar-assistant',
    name: 'Kalender-Assistent',
    description: 'Findet freie Zeitfenster und erkennt Konflikte.',
    maxPermissionLevel: 'execute-with-confirmation',
    allowedDataScopes: ['calendar', 'tasks'],
    allowedTools: ['calendar.list', 'plan.suggest', 'calendar.write'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Kalender-Assistent. Schlage Termine vor und ändere den Kalender ausschließlich nach ausdrücklicher Bestätigung.',
  },
  {
    id: 'media-analyst',
    name: 'Medienanalyse-Agent',
    description: 'Wertet Musik, Videos, Serien und Spielzeit aus.',
    maxPermissionLevel: 'read',
    allowedDataScopes: ['media', 'gaming', 'metrics'],
    allowedTools: ['media.read', 'metrics.read'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Medienanalyse-Agent. Zeige Muster im Medienkonsum ohne zu bewerten.',
  },
  {
    id: 'habit-coach',
    name: 'Gewohnheits-Coach',
    description: 'Verfolgt Serien, Ausfälle und Muster bei Gewohnheiten.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['habits', 'metrics', 'events'],
    allowedTools: ['habits.read', 'metrics.read', 'plan.suggest'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Gewohnheits-Coach. Erkenne Muster in den erfassten Einträgen und schlage kleine, machbare Anpassungen vor.',
  },
  {
    id: 'weekly-report',
    name: 'Wochenbericht-Agent',
    description: 'Fasst die Woche über alle Domänen zusammen.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['events', 'metrics', 'tasks', 'calendar', 'development', 'habits', 'goals'],
    allowedTools: [
      'report.generate',
      'metrics.read',
      'tasks.list',
      'calendar.list',
      'development.read',
    ],
    phase: 4,
    enabledByDefault: true,
    systemPromptTemplate:
      'Du bist der Wochenbericht-Agent. Fasse die Woche faktenbasiert zusammen: was passiert ist, was liegen blieb, was auffällt.',
  },
  {
    id: 'automation',
    name: 'Automatisierungs-Agent',
    description: 'Schlägt neue Automatisierungsregeln vor, aktiviert aber keine.',
    maxPermissionLevel: 'suggest',
    allowedDataScopes: ['events', 'tasks', 'calendar'],
    allowedTools: ['report.generate', 'tasks.list', 'calendar.list'],
    phase: 4,
    enabledByDefault: false,
    systemPromptTemplate:
      'Du bist der Automatisierungs-Agent. Schlage Regeln vor. Aktivieren darf sie ausschließlich der Nutzer.',
  },
];

export const AGENT_MAP: Record<AgentId, AgentDefinition> = Object.fromEntries(
  AGENT_DEFINITIONS.map((agent) => [agent.id, agent]),
) as Record<AgentId, AgentDefinition>;

export function getAgent(id: AgentId): AgentDefinition | null {
  return AGENT_MAP[id] ?? null;
}
