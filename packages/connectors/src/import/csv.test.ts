import { describe, expect, it } from 'vitest';
import {
  buildImportPreview,
  detectDelimiter,
  parseAmountToMinor,
  parseCsv,
  parseFlexibleDate,
  suggestMapping,
  validateMapping,
  type FieldDefinition,
} from './csv.js';
import { parseNetflixTitle } from '../connectors/imports.js';

describe('CSV parsing', () => {
  it('detects comma, semicolon and tab delimiters', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
  });

  it('handles quoted fields, escaped quotes and embedded separators', () => {
    const parsed = parseCsv('name,notiz\n"Müller, Anna","Sagte ""hallo"""');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]!.name).toBe('Müller, Anna');
    expect(parsed.rows[0]!.notiz).toBe('Sagte "hallo"');
  });

  it('handles newlines inside quoted fields', () => {
    const parsed = parseCsv('a,b\n"zeile1\nzeile2",x');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]!.a).toContain('\n');
  });

  it('strips the BOM Excel writes', () => {
    const parsed = parseCsv('﻿datum,betrag\n01.01.2026,10');
    expect(parsed.headers[0]).toBe('datum');
  });

  it('reports malformed rows instead of dropping them silently', () => {
    const parsed = parseCsv('a,b,c,d\n1,2,3,4\n1');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.skipped).toHaveLength(1);
    expect(parsed.skipped[0]!.line).toBe(3);
  });

  it('ignores fully blank lines', () => {
    expect(parseCsv('a,b\n1,2\n\n3,4').rows).toHaveLength(2);
  });
});

describe('amount parsing', () => {
  it('reads German and English number formats', () => {
    expect(parseAmountToMinor('1.234,56')).toBe(123_456);
    expect(parseAmountToMinor('1,234.56')).toBe(123_456);
    expect(parseAmountToMinor('12,50')).toBe(1250);
    expect(parseAmountToMinor('12.50')).toBe(1250);
  });

  it('keeps the sign and strips currency symbols', () => {
    expect(parseAmountToMinor('-45,00 €')).toBe(-4500);
    expect(parseAmountToMinor('€ 45,00')).toBe(4500);
  });

  it('returns null for unparseable input', () => {
    expect(parseAmountToMinor('')).toBeNull();
    expect(parseAmountToMinor('keine Zahl')).toBeNull();
  });
});

describe('date parsing', () => {
  it('prefers day-first, matching German exports', () => {
    const parsed = parseFlexibleDate('03.02.2026');
    expect(new Date(parsed!).getMonth()).toBe(1); // February
    expect(new Date(parsed!).getDate()).toBe(3);
  });

  it('combines a separate time column', () => {
    const parsed = parseFlexibleDate('03.02.2026', '14:30:00');
    expect(new Date(parsed!).getHours()).toBe(14);
  });

  it('accepts ISO input', () => {
    expect(parseFlexibleDate('2026-02-03T10:00:00Z')).toBe('2026-02-03T10:00:00.000Z');
  });

  it('expands two-digit years', () => {
    expect(new Date(parseFlexibleDate('01.01.26')!).getFullYear()).toBe(2026);
  });

  it('returns null when nothing parses', () => {
    expect(parseFlexibleDate('irgendwas')).toBeNull();
    expect(parseFlexibleDate('')).toBeNull();
  });
});

describe('column mapping', () => {
  const fields: FieldDefinition[] = [
    { key: 'date', label: 'Datum', required: true, type: 'date', aliases: ['datum', 'date'] },
    {
      key: 'gross',
      label: 'Brutto',
      required: true,
      type: 'currency',
      aliases: ['brutto', 'amount'],
    },
    { key: 'fee', label: 'Gebühr', required: false, type: 'currency', aliases: ['gebühr', 'fee'] },
  ];

  it('auto-detects columns from aliases, ignoring case and punctuation', () => {
    const mapping = suggestMapping(['Datum', 'Brutto ', 'Gebühr'], fields);
    expect(mapping.date).toBe('Datum');
    expect(mapping.gross).toBe('Brutto ');
    expect(mapping.fee).toBe('Gebühr');
  });

  it('leaves unmatched fields null', () => {
    const mapping = suggestMapping(['Spalte 1'], fields);
    expect(mapping.date).toBeNull();
  });

  it('reports which required fields are missing', () => {
    const validation = validateMapping({ date: 'Datum', gross: null, fee: null }, fields);
    expect(validation.valid).toBe(false);
    expect(validation.missing).toEqual(['Brutto']);
  });

  it('builds a preview with sample rows for the mapping UI', () => {
    const preview = buildImportPreview(
      'Datum;Brutto;Gebühr\n01.02.2026;10,00;0,35\n02.02.2026;-5,00;0,00',
      fields,
    );
    expect(preview.totalRows).toBe(2);
    expect(preview.sampleRows).toHaveLength(2);
    expect(preview.validation.valid).toBe(true);
  });
});

describe('Netflix title parsing', () => {
  it('splits show, season and episode', () => {
    const parsed = parseNetflixTitle('The Expanse: Season 2: The Seventh Man');
    expect(parsed.showTitle).toBe('The Expanse');
    expect(parsed.season).toBe(2);
    expect(parsed.isSeries).toBe(true);
    expect(parsed.episodeTitle).toBe('The Seventh Man');
  });

  it('understands the German export wording', () => {
    const parsed = parseNetflixTitle('Dark: Staffel 1: Folge 4');
    expect(parsed.showTitle).toBe('Dark');
    expect(parsed.season).toBe(1);
    expect(parsed.episode).toBe(4);
  });

  it('treats a plain title as a film', () => {
    const parsed = parseNetflixTitle('Arrival');
    expect(parsed.isSeries).toBe(false);
    expect(parsed.showTitle).toBe('Arrival');
    expect(parsed.season).toBeNull();
  });
});
