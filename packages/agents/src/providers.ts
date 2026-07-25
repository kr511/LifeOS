import type { AiSettings } from '@lifeos/schemas';

/**
 * AI provider abstraction.
 *
 * Mode 1 (`manual-clipboard`) is the default and costs nothing: LifeOS builds
 * the prompt, the user copies it into ChatGPT and pastes the answer back.
 * Mode 2 (`openai-api`) uses the user's own key with a hard budget stop.
 * Mode 3 (`local-model`) targets any OpenAI-compatible local endpoint.
 *
 * No provider is ever called implicitly. Every completion is an explicit,
 * user-initiated action, and the cost estimate is shown before it runs.
 */

export interface CompletionRequest {
  prompt: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface CompletionResult {
  status: 'completed' | 'awaiting-user' | 'refused' | 'failed';
  text: string | null;
  /** Set for `awaiting-user`: the exact text the user should paste. */
  clipboardPayload?: string;
  message: string;
  usage?: { promptTokens: number; completionTokens: number; estimatedCostUsd: number };
}

export interface AiProvider {
  readonly id: AiSettings['mode'];
  readonly label: string;
  readonly requiresKey: boolean;
  readonly costsMoney: boolean;
  isAvailable(): boolean;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

/* -------------------------------------------------------------------------- */
/* Free mode                                                                   */
/* -------------------------------------------------------------------------- */

export const CHATGPT_WEB_URL = 'https://chat.openai.com/';

export class ManualClipboardProvider implements AiProvider {
  readonly id = 'manual-clipboard' as const;
  readonly label = 'Kostenlos (Prompt kopieren)';
  readonly requiresKey = false;
  readonly costsMoney = false;

  isAvailable(): boolean {
    return true;
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const payload = request.systemPrompt
      ? `${request.systemPrompt}\n\n${request.prompt}`
      : request.prompt;
    return {
      status: 'awaiting-user',
      text: null,
      clipboardPayload: payload,
      message:
        'Prompt vorbereitet. Kopieren, in ChatGPT einfügen und die Antwort anschließend hier zurück importieren.',
    };
  }
}

/* -------------------------------------------------------------------------- */
/* API mode                                                                    */
/* -------------------------------------------------------------------------- */

/** Rough per-1M-token prices in USD; used only for the pre-flight estimate. */
export const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
};

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const pricing = MODEL_PRICING[model] ?? MODEL_PRICING['gpt-4o-mini']!;
  return (
    (promptTokens / 1_000_000) * pricing.input + (completionTokens / 1_000_000) * pricing.output
  );
}

/** The `YYYY-MM` bucket the current spend belongs to. */
export function budgetMonthKey(now: Date = new Date()): string {
  return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, '0')}`;
}

/**
 * Spend carried into the current month.
 *
 * A counter stamped with a previous month is stale, not a debt: returning 0
 * is what makes "Monatsbudget" mean a month rather than "since you first
 * enabled the API mode".
 */
export function spendThisMonth(settings: AiSettings, now: Date = new Date()): number {
  return settings.budgetMonth === budgetMonthKey(now) ? settings.spentThisMonthUsd : 0;
}

export interface BudgetCheck {
  allowed: boolean;
  estimatedCostUsd: number;
  remainingUsd: number;
  warn: boolean;
  message: string;
}

/**
 * Pre-flight budget check.
 *
 * Refuses rather than warns when the estimate would exceed the monthly cap —
 * an accidental loop must not be able to spend money.
 */
export function checkBudget(
  settings: AiSettings,
  promptTokens: number,
  maxCompletionTokens: number,
  now: Date = new Date(),
): BudgetCheck {
  const estimatedCostUsd = estimateCostUsd(settings.model, promptTokens, maxCompletionTokens);
  const spent = spendThisMonth(settings, now);
  const remainingUsd = Math.max(0, settings.monthlyBudgetUsd - spent);
  const allowed = estimatedCostUsd <= remainingUsd;
  const warn = allowed && estimatedCostUsd >= settings.warnAboveUsd;

  return {
    allowed,
    estimatedCostUsd,
    remainingUsd,
    warn,
    message: allowed
      ? `Geschätzte Kosten: ${estimatedCostUsd.toFixed(4)} USD · Budget übrig: ${remainingUsd.toFixed(2)} USD`
      : `Monatsbudget erschöpft (${spent.toFixed(2)} von ${settings.monthlyBudgetUsd.toFixed(2)} USD). Anfrage nicht gesendet.`,
  };
}

export interface OpenAiProviderOptions {
  settings: AiSettings;
  apiKey: string;
  fetchImpl?: typeof globalThis.fetch;
  baseUrl?: string;
  onSpend?: (amountUsd: number) => Promise<void> | void;
}

export class OpenAiProvider implements AiProvider {
  readonly id = 'openai-api' as const;
  readonly label = 'OpenAI API (eigener Schlüssel)';
  readonly requiresKey = true;
  readonly costsMoney = true;

  constructor(private readonly options: OpenAiProviderOptions) {}

  isAvailable(): boolean {
    return Boolean(this.options.apiKey);
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    if (!this.isAvailable()) {
      return { status: 'refused', text: null, message: 'Kein API-Schlüssel hinterlegt.' };
    }

    const maxTokens = request.maxTokens ?? 1200;
    const promptTokens = Math.ceil(
      (request.prompt.length + (request.systemPrompt?.length ?? 0)) / 4,
    );
    const budget = checkBudget(this.options.settings, promptTokens, maxTokens);
    if (!budget.allowed) {
      return { status: 'refused', text: null, message: budget.message };
    }

    const fetchImpl = this.options.fetchImpl ?? globalThis.fetch;
    const baseUrl = this.options.baseUrl ?? 'https://api.openai.com/v1';

    try {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.settings.model,
          max_tokens: maxTokens,
          temperature: request.temperature ?? 0.3,
          messages: [
            ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
            { role: 'user', content: request.prompt },
          ],
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        return {
          status: 'failed',
          text: null,
          message: `OpenAI antwortete mit ${response.status}: ${detail.slice(0, 200)}`,
        };
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens: number; completion_tokens: number };
      };

      const text = payload.choices?.[0]?.message?.content ?? null;
      const usedPrompt = payload.usage?.prompt_tokens ?? promptTokens;
      const usedCompletion = payload.usage?.completion_tokens ?? 0;
      const cost = estimateCostUsd(this.options.settings.model, usedPrompt, usedCompletion);
      await this.options.onSpend?.(cost);

      return {
        status: text ? 'completed' : 'failed',
        text,
        message: text ? `Antwort erhalten (${cost.toFixed(4)} USD)` : 'Leere Antwort erhalten.',
        usage: {
          promptTokens: usedPrompt,
          completionTokens: usedCompletion,
          estimatedCostUsd: cost,
        },
      };
    } catch (error) {
      return {
        status: 'failed',
        text: null,
        message: error instanceof Error ? error.message : 'Anfrage fehlgeschlagen.',
      };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Local model                                                                 */
/* -------------------------------------------------------------------------- */

/** Any OpenAI-compatible local server (Ollama, LM Studio, llama.cpp, …). */
export class LocalModelProvider implements AiProvider {
  readonly id = 'local-model' as const;
  readonly label = 'Lokales Modell';
  readonly requiresKey = false;
  readonly costsMoney = false;

  constructor(
    private readonly endpoint: string,
    private readonly model: string,
    private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  ) {}

  isAvailable(): boolean {
    return Boolean(this.endpoint);
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    if (!this.isAvailable()) {
      return { status: 'refused', text: null, message: 'Kein lokaler Endpunkt konfiguriert.' };
    }
    try {
      const response = await this.fetchImpl(
        `${this.endpoint.replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: this.model,
            messages: [
              ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
              { role: 'user', content: request.prompt },
            ],
          }),
        },
      );
      if (!response.ok) {
        return {
          status: 'failed',
          text: null,
          message: `Lokales Modell antwortete mit ${response.status}.`,
        };
      }
      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = payload.choices?.[0]?.message?.content ?? null;
      return {
        status: text ? 'completed' : 'failed',
        text,
        message: text ? 'Antwort vom lokalen Modell erhalten.' : 'Leere Antwort.',
      };
    } catch (error) {
      return {
        status: 'failed',
        text: null,
        message:
          error instanceof Error ? error.message : 'Verbindung zum lokalen Modell fehlgeschlagen.',
      };
    }
  }
}

export function createProvider(
  settings: AiSettings,
  options: {
    apiKey?: string | null;
    fetchImpl?: typeof globalThis.fetch;
    onSpend?: (usd: number) => void;
  } = {},
): AiProvider {
  switch (settings.mode) {
    case 'openai-api':
      return options.apiKey
        ? new OpenAiProvider({
            settings,
            apiKey: options.apiKey,
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
            ...(options.onSpend ? { onSpend: options.onSpend } : {}),
          })
        : new ManualClipboardProvider();
    case 'local-model':
      return settings.localModelEndpoint
        ? new LocalModelProvider(
            settings.localModelEndpoint,
            settings.model,
            options.fetchImpl ?? globalThis.fetch,
          )
        : new ManualClipboardProvider();
    case 'off':
    case 'manual-clipboard':
    default:
      return new ManualClipboardProvider();
  }
}
