import type { AgentDefinition, AgentId } from '@lifeos/schemas';
import {
  AGENT_DEFINITIONS,
  AgentRuntime,
  AuditLogger,
  DATA_SCOPE_LABELS_DE,
  PERMISSION_LABELS_DE,
  TOOL_MAP,
  budgetMonthKey,
  buildAgentContext,
  buildPrompt,
  createProvider,
  renderContext,
  spendThisMonth,
  type AgentContext,
  type ToolOutcome,
} from '@lifeos/agents';
import { Badge, Button, GlassPanel, Input, PrivacyBadge, Select, Textarea } from '@lifeos/ui';
import { Bot, Clipboard, ExternalLink, Play, ShieldCheck, Wrench } from 'lucide-react';
import * as React from 'react';
import { formatRelative } from '../lib/format.js';
import { useCollection, useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';
import { copyToClipboard } from '../lib/platform.js';
import { OPENAI_KEY_REF } from '../lib/secret-refs.js';

const CHATGPT_URL = 'https://chat.openai.com/';

/** Free-text parameters a tool accepts, so the panel can render inputs. */
const TOOL_INPUTS: Record<string, Array<{ key: string; label: string; placeholder?: string }>> = {
  'documents.search': [{ key: 'query', label: 'Suchbegriff', placeholder: 'z. B. Projektziele' }],
  'note.draft': [
    { key: 'title', label: 'Titel' },
    { key: 'body', label: 'Inhalt' },
  ],
  'email.draft': [
    { key: 'to', label: 'An' },
    { key: 'subject', label: 'Betreff' },
    { key: 'body', label: 'Text' },
  ],
  'tasks.create': [
    { key: 'title', label: 'Titel' },
    { key: 'dueAt', label: 'Fällig am (ISO, optional)', placeholder: '2026-08-01T09:00:00Z' },
  ],
  'memory.persist': [
    { key: 'title', label: 'Titel' },
    { key: 'content', label: 'Inhalt' },
  ],
  'obsidian.overwrite': [
    { key: 'path', label: 'Pfad im Vault', placeholder: 'LifeOS/Knowledge/Notiz.md' },
    { key: 'contents', label: 'Neuer Inhalt' },
  ],
  'telegram.send': [{ key: 'text', label: 'Nachricht' }],
  'discord.send': [
    { key: 'channelId', label: 'Kanal-ID' },
    { key: 'text', label: 'Nachricht' },
  ],
};

/**
 * Direct tool execution.
 *
 * This is the deterministic half of the agent: the user picks a tool, the
 * runtime applies the agent's permission grant, side-effecting tools ask
 * first, and every call — including refusals — lands in the audit log. No
 * language model is involved, so it works with no key and no network.
 */
function ToolPanel({
  agent,
  runtime,
  onRan,
}: {
  agent: AgentDefinition;
  runtime: AgentRuntime;
  onRan: () => Promise<void>;
}) {
  const tools = React.useMemo(() => runtime.availableTools(agent), [agent, runtime]);
  const [selected, setSelected] = React.useState<string>(() => tools[0]?.tool.id ?? '');
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [outcome, setOutcome] = React.useState<ToolOutcome | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setSelected(tools[0]?.tool.id ?? '');
    setValues({});
    setOutcome(null);
  }, [tools]);

  const entry = tools.find((candidate) => candidate.tool.id === selected);
  const fields = TOOL_INPUTS[selected] ?? [];

  return (
    <GlassPanel className="space-y-3 p-4">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Wrench className="size-4" />
          Werkzeuge direkt ausführen
        </h2>
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          Ohne KI, ohne Netzwerk. Die Berechtigungsprüfung, die Bestätigung und der Audit-Eintrag
          laufen genauso wie bei einem Modellaufruf.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <label
            htmlFor="tool"
            className="mb-1 block text-xs font-medium text-[var(--color-muted-foreground)]"
          >
            Werkzeug
          </label>
          <Select
            id="tool"
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value);
              setValues({});
              setOutcome(null);
            }}
          >
            {tools.map((candidate) => (
              <option key={candidate.tool.id} value={candidate.tool.id}>
                {candidate.tool.name}
                {candidate.implemented ? '' : ' (noch nicht implementiert)'}
              </option>
            ))}
          </Select>
        </div>
        {entry?.requiresConfirmation ? <Badge tone="warning">Bestätigung nötig</Badge> : null}
        {entry && !entry.implemented ? <Badge tone="neutral">nicht implementiert</Badge> : null}
      </div>

      {entry ? (
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          {entry.tool.description}
          {entry.reason ? ` — ${entry.reason}` : ''}
        </p>
      ) : null}

      {fields.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {fields.map((field) => (
            <div key={field.key} className="space-y-1">
              <label
                htmlFor={`tool-${field.key}`}
                className="text-[11px] font-medium text-[var(--color-muted-foreground)]"
              >
                {field.label}
              </label>
              <Input
                id={`tool-${field.key}`}
                value={values[field.key] ?? ''}
                placeholder={field.placeholder ?? ''}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.key]: event.target.value }))
                }
              />
            </div>
          ))}
        </div>
      ) : null}

      <Button
        variant="primary"
        size="sm"
        disabled={busy || !entry || !entry.allowed || !entry.implemented}
        onClick={() => {
          setBusy(true);
          setOutcome(null);
          void runtime
            .execute(agent, { toolId: selected, input: values })
            .then(async (result) => {
              setOutcome(result);
              await onRan();
            })
            .finally(() => setBusy(false));
        }}
      >
        <Play />
        Ausführen
      </Button>

      {outcome ? (
        <div className="space-y-1">
          <p
            className="rounded-lg bg-[var(--color-muted)] p-2 text-xs"
            role="status"
            data-testid="tool-outcome"
          >
            <Badge
              tone={
                outcome.status === 'ok'
                  ? 'success'
                  : outcome.status === 'cancelled'
                    ? 'neutral'
                    : 'danger'
              }
            >
              {outcome.status}
            </Badge>{' '}
            {outcome.message}
          </p>
          {outcome.status === 'ok' && outcome.data !== undefined ? (
            <pre className="max-h-64 overflow-auto rounded-xl bg-[var(--color-muted)] p-3 font-mono text-[11px] whitespace-pre-wrap">
              {JSON.stringify(outcome.data, null, 2)}
            </pre>
          ) : null}
        </div>
      ) : null}
    </GlassPanel>
  );
}

/**
 * Agents.
 *
 * Two halves that share one permission model. The tool panel executes real
 * deterministic actions through the runtime — no model, no network, no key.
 * The prompt panel assembles the context an agent is allowed to see and hands
 * it to whichever AI mode is configured, defaulting to the free clipboard
 * flow. Neither half can reach data outside the agent's grant.
 */
export function AgentsRoute() {
  const {
    store,
    settings,
    updateSettings,
    platform,
    audit,
    secrets,
    search,
    push,
    requestConfirmation,
    refreshSearch,
  } = useLifeOs();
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

  const runtime = React.useMemo(
    () =>
      new AgentRuntime({
        store,
        audit: new AuditLogger(store),
        confirm: (request) => requestConfirmation(request),
        search,
        runConnectorAction: async (connectorId, action, payload) => {
          const result = await push(connectorId, { type: action, payload });
          return { ok: result.ok, ...(result.message ? { message: result.message } : {}) };
        },
      }),
    [push, requestConfirmation, search, store],
  );

  /**
   * Persist what an API call actually cost.
   *
   * Stamped with the month so the counter resets on its own instead of
   * accumulating for ever and silently blocking every future request.
   */
  const recordSpend = React.useCallback(
    async (usd: number) => {
      const month = budgetMonthKey();
      const carried = spendThisMonth(settings.ai);
      await updateSettings({
        ai: { ...settings.ai, spentThisMonthUsd: carried + usd, budgetMonth: month },
      });
    },
    [settings.ai, updateSettings],
  );

  const build = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const built = await buildAgentContext(store, agent);
      setContext(built);
      const text = buildPrompt(agent, built, question);
      setPrompt(text);

      // In API mode the key is read from the secret store for this one call
      // and never held in component state.
      const apiKey =
        settings.ai.mode === 'openai-api' && settings.ai.apiKeyRef
          ? await secrets.get(settings.ai.apiKeyRef ?? OPENAI_KEY_REF)
          : null;

      const provider = createProvider(settings.ai, {
        apiKey,
        onSpend: (usd) => void recordSpend(usd),
      });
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

      <ToolPanel
        agent={agent}
        runtime={runtime}
        onRan={async () => {
          invalidate('tasks', 'memories', 'auditLogs');
          await refreshSearch();
        }}
      />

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
            {settings.ai.mode === 'openai-api'
              ? ` · ${spendThisMonth(settings.ai).toFixed(4)} von ${settings.ai.monthlyBudgetUsd.toFixed(2)} USD diesen Monat`
              : ''}
          </span>
          {settings.ai.mode === 'openai-api' && !settings.ai.apiKeyRef ? (
            <Badge tone="warning">Kein Schlüssel hinterlegt — es wird nichts gesendet</Badge>
          ) : null}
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
