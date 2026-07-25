/**
 * CSV parsing and column mapping.
 *
 * This is the honest fallback for every service without a usable free API:
 * the user exports their own data and imports it here. It is also why the
 * mapping UI exists — export formats differ per country and per year, so the
 * importer must adapt rather than assume.
 */

export interface ParsedCsv {
  headers: string[];
  rows: Array<Record<string, string>>;
  delimiter: string;
  /** Rows the parser had to skip, with the reason. Never silently dropped. */
  skipped: Array<{ line: number; reason: string }>;
}

/** Pick the delimiter by counting candidates outside quoted sections. */
export function detectDelimiter(sample: string): string {
  const candidates = [',', ';', '\t', '|'];
  const firstLine = sample.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  let best = ',';
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = countOutsideQuotes(firstLine, candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, delimiter: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && char === delimiter) {
      count += 1;
    }
  }
  return count;
}

/** RFC 4180 style parser: quoted fields, escaped quotes, embedded newlines. */
export function parseCsv(input: string, delimiter?: string): ParsedCsv {
  const text = input.replace(/^\uFEFF/, ''); // strip BOM from Excel exports
  const sep = delimiter ?? detectDelimiter(text);

  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === sep) {
      record.push(field);
      field = '';
    } else if (char === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const headerRow = records.shift() ?? [];
  const headers = headerRow.map((header, index) => header.trim() || `Spalte ${index + 1}`);
  const rows: Array<Record<string, string>> = [];
  const skipped: Array<{ line: number; reason: string }> = [];

  records.forEach((values, index) => {
    if (values.every((value) => value.trim() === '')) return;
    if (values.length < headers.length / 2) {
      skipped.push({
        line: index + 2,
        reason: `Nur ${values.length} von ${headers.length} Spalten`,
      });
      return;
    }
    const row: Record<string, string> = {};
    headers.forEach((header, column) => {
      row[header] = (values[column] ?? '').trim();
    });
    rows.push(row);
  });

  return { headers, rows, delimiter: sep, skipped };
}

/* -------------------------------------------------------------------------- */
/* Mapping                                                                     */
/* -------------------------------------------------------------------------- */

export interface FieldDefinition {
  key: string;
  label: string;
  required: boolean;
  type: 'string' | 'number' | 'date' | 'currency';
  /** Header names commonly used for this field, for auto-detection. */
  aliases: string[];
  description?: string;
}

export type ColumnMapping = Record<string, string | null>;

/** Suggest a mapping by matching headers against the known aliases. */
export function suggestMapping(headers: string[], fields: FieldDefinition[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalized = headers.map((header) => ({ header, key: normalizeHeader(header) }));

  for (const field of fields) {
    const aliases = [field.key, field.label, ...field.aliases].map(normalizeHeader);
    const exact = normalized.find((entry) => aliases.includes(entry.key));
    if (exact) {
      mapping[field.key] = exact.header;
      continue;
    }
    const partial = normalized.find((entry) =>
      aliases.some((alias) => alias.length > 3 && entry.key.includes(alias)),
    );
    mapping[field.key] = partial?.header ?? null;
  }
  return mapping;
}

function normalizeHeader(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export interface MappingValidation {
  valid: boolean;
  missing: string[];
}

export function validateMapping(
  mapping: ColumnMapping,
  fields: FieldDefinition[],
): MappingValidation {
  const missing = fields
    .filter((field) => field.required && !mapping[field.key])
    .map((field) => field.label);
  return { valid: missing.length === 0, missing };
}

export function readMapped(
  row: Record<string, string>,
  mapping: ColumnMapping,
  key: string,
): string {
  const column = mapping[key];
  return column ? (row[column] ?? '') : '';
}

/* -------------------------------------------------------------------------- */
/* Value coercion                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Parse an amount that may be German (`1.234,56`) or English (`1,234.56`)
 * formatted, with an optional currency symbol and sign. Returns minor units.
 */
export function parseAmountToMinor(value: string): number | null {
  if (!value) return null;
  const cleaned = value.replace(/[^\d,.\-+]/g, '').trim();
  if (!cleaned) return null;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;

  if (lastComma > lastDot) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    normalized = cleaned.replace(/,/g, '');
  } else if (lastComma !== -1) {
    normalized = cleaned.replace(',', '.');
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed * 100);
}

export function parseNumber(value: string): number | null {
  const minor = parseAmountToMinor(value);
  return minor === null ? null : minor / 100;
}

/**
 * Parse a date from the formats real exports use, preferring day-first
 * because the German exports this app targets use `DD.MM.YYYY`.
 */
export function parseFlexibleDate(value: string, timeValue?: string): string | null {
  if (!value) return null;
  const raw = timeValue ? `${value} ${timeValue}` : value;

  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(
    raw,
  );
  if (dmy) {
    const [, day, month, yearRaw, hour = '0', minute = '0', second = '0'] = dmy;
    const year = Number(yearRaw) < 100 ? 2000 + Number(yearRaw) : Number(yearRaw);
    const date = new Date(
      year,
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    );
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  return null;
}

export interface ImportPreview {
  headers: string[];
  sampleRows: Array<Record<string, string>>;
  totalRows: number;
  mapping: ColumnMapping;
  validation: MappingValidation;
  skipped: Array<{ line: number; reason: string }>;
}

/** Everything the mapping UI needs to render a preview before importing. */
export function buildImportPreview(
  contents: string,
  fields: FieldDefinition[],
  mappingOverride?: ColumnMapping,
): ImportPreview {
  const parsed = parseCsv(contents);
  const mapping = { ...suggestMapping(parsed.headers, fields), ...(mappingOverride ?? {}) };
  return {
    headers: parsed.headers,
    sampleRows: parsed.rows.slice(0, 5),
    totalRows: parsed.rows.length,
    mapping,
    validation: validateMapping(mapping, fields),
    skipped: parsed.skipped,
  };
}
