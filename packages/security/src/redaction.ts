/**
 * Redaction helpers used by exports, logs and error reporting.
 *
 * A token that reaches a log file is a leaked token. Everything that gets
 * written outside the encrypted store goes through here first.
 */

const SECRET_KEY_PATTERN =
  /(token|secret|password|passwort|api[_-]?key|authorization|cookie|refresh|client[_-]?secret|bearer)/i;

const VALUE_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /gh[pousr]_[A-Za-z0-9]{20,}/g, replacement: '[github-token]' },
  { pattern: /github_pat_[A-Za-z0-9_]{20,}/g, replacement: '[github-token]' },
  { pattern: /sk-[A-Za-z0-9-_]{20,}/g, replacement: '[openai-key]' },
  { pattern: /ya29\.[A-Za-z0-9\-_]+/g, replacement: '[google-token]' },
  { pattern: /eyJ[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+/g, replacement: '[jwt]' },
  { pattern: /\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, replacement: '[card-number]' },
  { pattern: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, replacement: '[iban]' },
];

export function redactString(value: string): string {
  let result = value;
  for (const { pattern, replacement } of VALUE_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/** Deep-redact an arbitrary object before it is logged or exported. */
export function redactObject<T>(value: T, depth = 0): T {
  if (depth > 8) return '[max-depth]' as unknown as T;
  if (typeof value === 'string') return redactString(value) as unknown as T;
  if (Array.isArray(value))
    return value.map((item) => redactObject(item, depth + 1)) as unknown as T;
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SECRET_KEY_PATTERN.test(key) ? '[redacted]' : redactObject(entry, depth + 1);
    }
    return output as unknown as T;
  }
  return value;
}

/** Mask an email for display in shared contexts: `e***@example.com`. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '[email]';
  const visible = local.slice(0, 1);
  return `${visible}${'*'.repeat(Math.max(2, local.length - 1))}@${domain}`;
}

/** Error message safe to show in the UI and write to the audit log. */
export function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return redactString(error.message);
  if (typeof error === 'string') return redactString(error);
  return 'Unbekannter Fehler';
}
