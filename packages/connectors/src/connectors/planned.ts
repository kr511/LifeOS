import type { ConnectorHealth, ConnectorManifest } from '@lifeos/schemas';
import { BaseConnector } from '../sdk/base.js';
import {
  NotImplementedInThisPhaseError,
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullResult,
} from '../sdk/types.js';

/**
 * Connectors whose contracts are fixed but whose implementation belongs to a
 * later phase.
 *
 * They are registered on purpose. The Integrations page shows a real card
 * with the real manifest — what would be read, what would be written, which
 * scopes are needed, what is *not* possible — and a status that says plainly
 * "noch nicht verbunden". What they never do is return invented data: every
 * call fails with an explicit "in dieser Phase nicht implementiert".
 */
export class PlannedConnector extends BaseConnector {
  constructor(readonly manifest: ConnectorManifest) {
    super();
  }

  override async connect(_context: ConnectorContext, _input: ConnectInput): Promise<ConnectResult> {
    return {
      kind: 'failed',
      message: `${this.name} ist für Phase ${this.manifest.phase} geplant und in dieser Version noch nicht verbunden.`,
    };
  }

  override async pull(_context: ConnectorContext): Promise<PullResult[]> {
    throw new NotImplementedInThisPhaseError(
      this.id,
      `${this.name} ist für Phase ${this.manifest.phase} geplant.`,
    );
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    return {
      ...base,
      status: 'disconnected',
      reachable: false,
      message: `Geplant für Phase ${this.manifest.phase} — noch nicht verbunden`,
    };
  }
}

export const OPENAI_MANIFEST: ConnectorManifest = {
  id: 'openai',
  name: 'OpenAI (optional)',
  category: 'ai',
  status: 'experimental',
  authenticationType: 'api-key',
  capabilities: ['read'],
  description:
    'Optionaler API-Modus mit deinem eigenen OpenAI-Schlüssel. Ohne Schlüssel funktioniert LifeOS vollständig im kostenlosen Modus: Kontext sammeln, Prompt erzeugen, kopieren, Antwort zurück importieren.',
  limitations: [
    'Kostenpflichtig — nur mit eigenem Schlüssel und ausdrücklich gesetztem Budget.',
    'Keine versteckten API-Aufrufe: jede Anfrage wird angezeigt und gezählt.',
    'Der Schlüssel liegt ausschließlich im lokalen Secret Store.',
  ],
  reads: [],
  writes: [],
  requiredScopes: [],
  docsUrl: 'https://platform.openai.com/docs/api-reference',
  setupUrl: 'https://platform.openai.com/api-keys',
  desktopOnly: false,
  featureFlag: 'ai-api-mode',
  pollIntervalMinutes: null,
  rateLimit: { requests: 20, windowSeconds: 60 },
  phase: 4,
};

/**
 * Manifests without an implementation.
 *
 * Only OpenAI remains: it is reached through the AI provider abstraction in
 * `@lifeos/agents` rather than by pulling data, so a connector card exists to
 * document the cost and the key handling, but there is nothing to sync.
 */
export const PLANNED_MANIFESTS: ConnectorManifest[] = [OPENAI_MANIFEST];

export function createPlannedConnectors(): PlannedConnector[] {
  return PLANNED_MANIFESTS.map((manifest) => new PlannedConnector(manifest));
}
