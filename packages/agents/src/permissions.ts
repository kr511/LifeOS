import {
  CONFIRMATION_REQUIRED_ACTIONS,
  PERMISSION_RANK,
  type AgentDefinition,
  type AgentPermissionLevel,
  type AgentTool,
  type DataScope,
} from '@lifeos/schemas';

/**
 * Permission enforcement.
 *
 * Three independent gates, all of which must pass before a tool runs:
 *   1. the agent's permission ceiling covers the tool's required level
 *   2. every data scope the tool touches is in the agent's grant
 *   3. the tool is on the agent's explicit allow-list
 *
 * Anything on {@link CONFIRMATION_REQUIRED_ACTIONS} additionally needs a
 * user confirmation, regardless of how permissive the grant is.
 */

export type PermissionDenial =
  | { reason: 'level-too-low'; required: AgentPermissionLevel; granted: AgentPermissionLevel }
  | { reason: 'scope-not-granted'; scopes: DataScope[] }
  | { reason: 'tool-not-allowed'; toolId: string };

export type PermissionCheck =
  | { allowed: true; requiresConfirmation: boolean }
  | { allowed: false; denial: PermissionDenial };

export function checkPermission(agent: AgentDefinition, tool: AgentTool): PermissionCheck {
  if (!agent.allowedTools.includes(tool.id)) {
    return { allowed: false, denial: { reason: 'tool-not-allowed', toolId: tool.id } };
  }

  if (PERMISSION_RANK[tool.requiredLevel] > PERMISSION_RANK[agent.maxPermissionLevel]) {
    return {
      allowed: false,
      denial: {
        reason: 'level-too-low',
        required: tool.requiredLevel,
        granted: agent.maxPermissionLevel,
      },
    };
  }

  const missing = tool.dataScopes.filter((scope) => !agent.allowedDataScopes.includes(scope));
  if (missing.length > 0) {
    return { allowed: false, denial: { reason: 'scope-not-granted', scopes: missing } };
  }

  return { allowed: true, requiresConfirmation: requiresConfirmation(tool) };
}

export function requiresConfirmation(tool: AgentTool): boolean {
  if (tool.alwaysConfirm) return true;
  if (tool.requiredLevel === 'execute-with-confirmation') return true;
  if (tool.sideEffecting) return true;
  return (CONFIRMATION_REQUIRED_ACTIONS as readonly string[]).includes(tool.id);
}

export function isConfirmationRequiredAction(action: string): boolean {
  return (CONFIRMATION_REQUIRED_ACTIONS as readonly string[]).includes(action);
}

export function describeDenial(denial: PermissionDenial): string {
  switch (denial.reason) {
    case 'level-too-low':
      return `Berechtigungsstufe "${denial.granted}" reicht nicht — benötigt wird "${denial.required}".`;
    case 'scope-not-granted':
      return `Kein Zugriff auf: ${denial.scopes.join(', ')}.`;
    case 'tool-not-allowed':
      return `Das Werkzeug "${denial.toolId}" ist für diesen Agenten nicht freigegeben.`;
  }
}

export const PERMISSION_LABELS_DE: Record<AgentPermissionLevel, string> = {
  read: 'Nur lesen',
  suggest: 'Vorschlagen',
  draft: 'Entwurf erstellen',
  'execute-with-confirmation': 'Ausführen nach Bestätigung',
};

export const DATA_SCOPE_LABELS_DE: Record<DataScope, string> = {
  tasks: 'Aufgaben',
  projects: 'Projekte',
  calendar: 'Kalender',
  email: 'E-Mail',
  documents: 'Dokumente & Notizen',
  memories: 'Erinnerungen',
  metrics: 'Messwerte',
  health: 'Gesundheit',
  finance: 'Finanzen',
  development: 'Entwicklung',
  media: 'Medien',
  gaming: 'Gaming',
  browser: 'Browser',
  events: 'Ereignisse',
  habits: 'Gewohnheiten',
  goals: 'Ziele',
};
