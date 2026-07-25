import type { AgentDefinition, AgentId } from '@lifeos/schemas';
import {
  AGENT_DEFINITIONS,
  DATA_SCOPE_LABELS_DE,
  PERMISSION_LABELS_DE,
  TOOL_MAP,
  buildAgentContext,
  buildPrompt,
  createProvider,
  renderContext,
  type AgentContext,
} from '@lifeos/agents';
import { Badge, Button, GlassPanel, PrivacyBadge, Select, Textarea } from '@lifeos/ui';
import { Bot, Clipboard, ExternalLink, ShieldCheck } from 'lucide-react';
import * as React from 'react';
import { formatRelative } from '../lib/format.js';
import { useCollection, useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';
import { copyToClipboard } from '../lib/platform.js';

const CHATGPT_URL = 'https://chat.openai.com/';

/**
 * Agents.
 *
 * Phase 4 ships the agents themselves; what ships now is the part that must
 * exist first — the permission contract, the context builder that enforces
 * it, and the free clipboard mode that works with no API key at all.
 */
export function AgentsRoute() {
  const { store, settings, platform, audit } = useLifeOs();
  const invalidate = useInvalidate();
  const memories = useCollection('memories', { limit: 200 });

  const [agentId, setAgentId] = React.useState<AgentId>('daily-planner');
  const [question, setQuestion] = React.useState('');
  const [context, setContext] = React.useState<AgentContext | null>(null);
  const [prompt, setPrompt] = React.useState('');
  const [answer, setAnswer] = React.useState('');
  const [status, setStatus] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const agent = React.useMemo(
    () => AGENT_DEFINITIONS.find((entry) => entry.id === agentId) as AgentDefinition,
    [agentId],
  );

  const build = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const built = await buildAgentContext(store, agent);
      setContext(built);
      const text = buildPrompt(agent, built, question);
      setPrompt(text);

      const provider = createProvider(settings.ai);
      const result = await provider.complete({ prompt: text });

      await audit.record({
        actor: agent.id,
        actorType: 'agent',
        action: 'agent.build-context',
        summary: `Kontext erstellt (${built.usedScopes.join(', ') || 'keine Daten'})`,
        dataSources: built.usedScopes,
        permissionLevel: agent.maxPermissionLevel,
        outcome: 'success',
      });

      if (result.status === 'completed' && result.text) {
        setAnswer(result.text);
        setStatus(result.message);
      } else {
        setStatus(result.message);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    const ok = await copyToClipboard(prompt);
    setStatus(
      ok ? 'Prompt in die Zwischenablage kopiert.' : 'Kopieren wurde vom Browser blockiert.',
    );
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Bot className="size-5" />
          Agenten
        </h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Agenten sehen ausschließlich die Datenbereiche, die ihnen ausdrücklich zugewiesen sind.
          Aktionen mit Außenwirkung benötigen immer eine Bestätigung.
        </p>
      </header>

      <GlassPanel className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <label
              htmlFor="agent"
              className="mb-1 block text-xs font-medium text-[var(--color-muted-foreground)]"
            >
              Agent
            </label>
            <Select
              id="agent"
              value={agentId}
              onChange={(event) => setAgentId(event.target.value as AgentId)}
            >
              {AGENT_DEFINITIONS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </Select>
          </div>
          <Badge tone="outline">{PERMISSION_LABELS_DE[agent.maxPermissionLevel]}</Badge>
          <Badge tone="outline">Phase {agent.phase}</Badge>
        </div>

        <p className="text-xs text-[var(--color-muted-foreground)]">{agent.description}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold">
              <ShieldCheck className="size-3" /> Erlaubte Datenbereiche
            </h3>
            <div className="flex flex-wrap gap-1">
              {agent.allowedDataScopes.map((scope) => (
                <Badge key={scope} tone="outline">
                  {DATA_SCOPE_LABELS_DE[scope]}
                </Badge>
              ))}
            </div>
          </div>
          <div>
            <h3 className="mb-1 text-xs font-semibold">Erlaubte Werkzeuge</h3>
            <ul className="space-y-0.5 text-[11px] text-[var(--color-muted-foreground)]">
              {agent.allowedTools.map((toolId) => {
                const tool = TOOL_MAP[toolId];
                return (
                  <li key={toolId}>
                    {tool?.name ?? toolId}
                    {tool?.alwaysConfirm ? ' — Bestätigung nötig' : ''}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </GlassPanel>

      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Anfrage</h2>
        <Textarea
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Was soll der Agent tun? (leer lassen für eine allgemeine Zusammenfassung)"
          aria-label="Anfrage an den Agenten"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void build()}>
            Kontext & Prompt erzeugen
          </Button>
          <span className="text-[11px] text-[var(--color-muted-foreground)]">
            Modus:{' '}
            {settings.ai.mode === 'manual-clipboard'
              ? 'kostenlos (Zwischenablage)'
              : settings.ai.mode}
          </span>
        </div>
        {status ? (
          <p className="rounded-lg bg-[var(--color-muted)] p-2 text-xs" role="status">
            {status}
          </p>
        ) : null}
      </GlassPanel>

      {context ? (
        <GlassPanel className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Kontext ({context.estimatedTokens} Tokens geschätzt)
            </h2>
            <div className="flex flex-wrap gap-1">
              {context.usedScopes.map((scope) => (
                <Badge key={scope} tone="primary">
                  {DATA_SCOPE_LABELS_DE[scope]}
                </Badge>
              ))}
            </div>
          </div>

          <pre className="max-h-64 overflow-auto rounded-xl bg-[var(--color-muted)] p-3 font-mono text-[11px] whitespace-pre-wrap">
            {renderContext(context.sections) || '(keine Daten in den erlaubten Bereichen)'}
          </pre>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void copy()}>
              <Clipboard />
              Prompt kopieren
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void platform.openExternal(CHATGPT_URL)}
            >
              <ExternalLink />
              ChatGPT öffnen
            </Button>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="answer"
              className="text-xs font-medium text-[var(--color-muted-foreground)]"
            >
              Antwort zurück importieren
            </label>
            <Textarea
              id="answer"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="Antwort aus ChatGPT hier einfügen …"
              className="min-h-32"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!answer.trim()}
              onClick={async () => {
                await store.put('agentRuns', {
                  id: crypto.randomUUID(),
                  userId: 'local',
                  agentId: agent.id,
                  prompt,
                  mode: settings.ai.mode === 'openai-api' ? 'openai-api' : 'manual-clipboard',
                  contextSummary: context.usedScopes,
                  response: answer,
                  status: 'completed',
                  startedAt: context.builtAt,
                  finishedAt: new Date().toISOString(),
                  tokenEstimate: context.estimatedTokens,
                  privacyScope: 'local-only',
                  metadata: {},
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                });
                invalidate('agentRuns');
                setStatus('Antwort gespeichert (nur lokal).');
              }}
            >
              Antwort speichern
            </Button>
          </div>
        </GlassPanel>
      ) : null}

      <GlassPanel className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Erinnerungen</h2>
          <PrivacyBadge scope="local-only" />
        </div>
        <p className="mb-2 text-[11px] text-[var(--color-muted-foreground)]">
          Erinnerungen liegen als lesbare Markdown-Dateien unter LifeOS/Memory und sind jederzeit
          bearbeitbar und löschbar. Automatisch erzeugte Erinnerungen werden erst nach Bestätigung
          gespeichert.
        </p>
        {(memories.data ?? []).length === 0 ? (
          <p className="text-xs text-[var(--color-muted-foreground)]">Noch keine Erinnerungen.</p>
        ) : (
          <ul className="space-y-1.5">
            {(memories.data ?? []).map((memory) => (
              <li key={memory.id} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="outline">{memory.kind}</Badge>
                <span className="font-medium">{memory.title}</span>
                <span className="truncate text-[var(--color-muted-foreground)]">
                  {memory.content}
                </span>
                <Badge tone={memory.confirmedByUser ? 'success' : 'warning'}>
                  {memory.confirmedByUser ? 'bestätigt' : 'unbestätigt'}
                </Badge>
                <span className="ml-auto text-[10px] text-[var(--color-muted-foreground)]">
                  {formatRelative(memory.createdAt)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await store.delete('memories', memory.id);
                    invalidate('memories');
                  }}
                >
                  Löschen
                </Button>
              </li>
            ))}
          </ul>
        )}
      </GlassPanel>
    </div>
  );
}
