import type { AgentTool } from '@lifeos/schemas';

/**
 * Tool catalogue.
 *
 * Each entry declares the permission level it needs and the data it touches.
 * The runtime never infers these — a tool that forgets to declare a scope
 * simply cannot see that data, which is the safe direction to fail in.
 */
export const AGENT_TOOLS: AgentTool[] = [
  /* ------------------------------ read-only ----------------------------- */
  {
    id: 'tasks.list',
    name: 'Aufgaben lesen',
    description: 'Offene, überfällige und geplante Aufgaben abrufen.',
    requiredLevel: 'read',
    dataScopes: ['tasks'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'calendar.list',
    name: 'Termine lesen',
    description: 'Termine, freie Zeitfenster und Konflikte abrufen.',
    requiredLevel: 'read',
    dataScopes: ['calendar'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'documents.search',
    name: 'Second Brain durchsuchen',
    description: 'Volltextsuche über Notizen und lokale Dokumente.',
    requiredLevel: 'read',
    dataScopes: ['documents'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'metrics.read',
    name: 'Messwerte lesen',
    description: 'Kennzahlen und Trends abrufen.',
    requiredLevel: 'read',
    dataScopes: ['metrics'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'health.read',
    name: 'Gesundheitsdaten lesen',
    description: 'Ernährung, Gewicht, Schlaf und Training abrufen.',
    requiredLevel: 'read',
    dataScopes: ['health', 'metrics'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'finance.read',
    name: 'Finanzdaten lesen',
    description: 'Transaktionen und Salden abrufen.',
    requiredLevel: 'read',
    dataScopes: ['finance'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'development.read',
    name: 'Entwicklungsaktivität lesen',
    description: 'Commits, Pull Requests, Builds und Reviews abrufen.',
    requiredLevel: 'read',
    dataScopes: ['development'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'media.read',
    name: 'Medienaktivität lesen',
    description: 'Musik, Videos, Serien und Spielzeiten abrufen.',
    requiredLevel: 'read',
    dataScopes: ['media', 'gaming'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'email.list',
    name: 'E-Mail-Kopfdaten lesen',
    description: 'Absender, Betreff, Datum und Snippet ungelesener Nachrichten.',
    requiredLevel: 'read',
    dataScopes: ['email'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'memory.read',
    name: 'Erinnerungen lesen',
    description: 'Gespeicherte Erinnerungen abrufen.',
    requiredLevel: 'read',
    dataScopes: ['memories'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'habits.read',
    name: 'Gewohnheiten lesen',
    description: 'Gewohnheiten und deren Verlauf abrufen.',
    requiredLevel: 'read',
    dataScopes: ['habits'],
    alwaysConfirm: false,
    sideEffecting: false,
  },

  /* ------------------------------- suggest ------------------------------ */
  {
    id: 'tasks.suggest',
    name: 'Aufgaben vorschlagen',
    description: 'Aufgaben vorschlagen, ohne sie anzulegen.',
    requiredLevel: 'suggest',
    dataScopes: ['tasks', 'calendar'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'plan.suggest',
    name: 'Tagesplan vorschlagen',
    description: 'Einen Tagesplan aus Terminen, Aufgaben und freien Fenstern erstellen.',
    requiredLevel: 'suggest',
    dataScopes: ['tasks', 'calendar', 'habits', 'goals'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'report.generate',
    name: 'Bericht erzeugen',
    description: 'Tages-, Wochen- oder Monatsbericht zusammenstellen.',
    requiredLevel: 'suggest',
    dataScopes: ['events', 'metrics', 'tasks', 'calendar'],
    alwaysConfirm: false,
    sideEffecting: false,
  },

  /* -------------------------------- draft ------------------------------- */
  {
    id: 'email.draft',
    name: 'E-Mail-Entwurf erstellen',
    description: 'Antwort als Entwurf formulieren — es wird nichts gesendet.',
    requiredLevel: 'draft',
    dataScopes: ['email'],
    alwaysConfirm: false,
    sideEffecting: false,
  },
  {
    id: 'note.draft',
    name: 'Notiz entwerfen',
    description: 'Notiz vorbereiten, ohne sie zu speichern.',
    requiredLevel: 'draft',
    dataScopes: ['documents'],
    alwaysConfirm: false,
    sideEffecting: false,
  },

  /* -------------------- execute (confirmation required) ----------------- */
  {
    id: 'tasks.create',
    name: 'Aufgabe anlegen',
    description: 'Eine neue Aufgabe in LifeOS erstellen.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['tasks'],
    alwaysConfirm: true,
    sideEffecting: false,
  },
  {
    id: 'calendar.write',
    name: 'Termin anlegen oder ändern',
    description: 'Kalendereintrag erstellen, verschieben oder absagen.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['calendar'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'email.send',
    name: 'E-Mail senden',
    description: 'Eine E-Mail tatsächlich versenden.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['email'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'files.write',
    name: 'Datei schreiben',
    description: 'Eine lokale Datei anlegen oder ändern.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['documents'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'obsidian.overwrite',
    name: 'Notiz überschreiben',
    description: 'Eine bestehende Obsidian-Notiz verändern.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['documents'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'memory.persist',
    name: 'Erinnerung speichern',
    description: 'Eine Erinnerung dauerhaft als Markdown-Datei ablegen.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['memories'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'telegram.send',
    name: 'Telegram-Nachricht senden',
    description: 'Nachricht über den LifeOS-Bot senden.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: [],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'discord.send',
    name: 'Discord-Nachricht senden',
    description: 'Nachricht über den LifeOS-Bot senden.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: [],
    alwaysConfirm: true,
    sideEffecting: true,
  },
  {
    id: 'finance.export',
    name: 'Finanzdaten exportieren',
    description: 'Transaktionen als Datei exportieren.',
    requiredLevel: 'execute-with-confirmation',
    dataScopes: ['finance'],
    alwaysConfirm: true,
    sideEffecting: true,
  },
];

export const TOOL_MAP: Record<string, AgentTool> = Object.fromEntries(
  AGENT_TOOLS.map((tool) => [tool.id, tool]),
);

export function getTool(id: string): AgentTool | null {
  return TOOL_MAP[id] ?? null;
}

/**
 * There is deliberately no `finance.transfer`, `finance.pay` or any other
 * money-moving tool. LifeOS never initiates a financial transaction.
 */
export const FORBIDDEN_CAPABILITIES = [
  'Zahlungen oder Überweisungen auslösen',
  'Passwörter externer Dienste speichern',
  'Inoffizielle User-Tokens verwenden',
  'Daten ohne Freigabe in die Cloud übertragen',
] as const;
