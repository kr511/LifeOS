/** Locale-aware formatting helpers. German by default, matching the UI copy. */

const LOCALE = 'de-DE';

export function formatDate(value: string | Date, options?: Intl.DateTimeFormatOptions): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(
    LOCALE,
    options ?? { day: '2-digit', month: 'short', year: 'numeric' },
  );
}

export function formatTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(value: string | Date): string {
  return `${formatDate(value, { day: '2-digit', month: '2-digit', year: '2-digit' })} ${formatTime(value)}`;
}

/** "vor 3 Minuten", "in 2 Tagen" — uses the platform's relative formatter. */
export function formatRelative(value: string | Date | null): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';

  const deltaSeconds = (date.getTime() - Date.now()) / 1000;
  const formatter = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ];

  for (const [unit, seconds] of units) {
    if (Math.abs(deltaSeconds) >= seconds || unit === 'second') {
      return formatter.format(Math.round(deltaSeconds / seconds), unit);
    }
  }
  return '—';
}

export function formatNumber(value: number, fractionDigits = 0): string {
  return value.toLocaleString(LOCALE, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

/** Amounts are stored in minor units to avoid floating point drift. */
export function formatCurrencyMinor(amountMinor: number, currency = 'EUR'): string {
  return (amountMinor / 100).toLocaleString(LOCALE, { style: 'currency', currency });
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return '—';
  const units = ['B', 'kB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`;
}

/**
 * Split a string into highlighted and plain segments.
 * Returning data rather than markup keeps this testable and XSS-free — the
 * caller renders <mark>, so no HTML string is ever injected.
 */
export function splitHighlights(
  text: string,
  spans: Array<{ start: number; end: number }>,
): Array<{ text: string; highlighted: boolean }> {
  if (spans.length === 0) return [{ text, highlighted: false }];
  const parts: Array<{ text: string; highlighted: boolean }> = [];
  let cursor = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.start > cursor)
      parts.push({ text: text.slice(cursor, span.start), highlighted: false });
    parts.push({ text: text.slice(span.start, span.end), highlighted: true });
    cursor = span.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), highlighted: false });
  return parts;
}

export const SOURCE_LABELS: Record<string, string> = {
  lifeos: 'LifeOS',
  demo: 'Demo',
  obsidian: 'Obsidian',
  'local-files': 'Lokale Dateien',
  github: 'GitHub',
  'google-calendar': 'Google Kalender',
  gmail: 'Gmail',
  vercel: 'Vercel',
  supabase: 'Supabase',
  yazio: 'Yazio',
  paypal: 'PayPal',
  youtube: 'YouTube',
  netflix: 'Netflix',
  spotify: 'Spotify',
  steam: 'Steam',
  discord: 'Discord',
  telegram: 'Telegram',
  'browser-extension': 'Browser',
  openai: 'OpenAI',
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}
