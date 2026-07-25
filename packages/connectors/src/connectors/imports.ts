import type {
  ConnectorHealth,
  ConnectorManifest,
  FinancialTransaction,
  MediaActivity,
  MetricSample,
  MetricType,
} from '@lifeos/schemas';
import { mediaToEvent, nowIso } from '@lifeos/core';
import { BaseConnector } from '../sdk/base.js';
import {
  type ConnectInput,
  type ConnectResult,
  type ConnectorContext,
  type PullResult,
} from '../sdk/types.js';
import {
  buildImportPreview,
  parseAmountToMinor,
  parseCsv,
  parseFlexibleDate,
  parseNumber,
  readMapped,
  suggestMapping,
  validateMapping,
  type ColumnMapping,
  type FieldDefinition,
  type ImportPreview,
} from '../import/csv.js';

/**
 * File-import connectors.
 *
 * For services with no free, official, terms-compliant API, the honest answer
 * is: export your data from the service and import it here. These connectors
 * do exactly that — real parsing, real records, no scraping and no
 * credentials for the third party.
 */

export interface ImportOutcome {
  imported: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

export abstract class FileImportConnector extends BaseConnector {
  abstract readonly fields: FieldDefinition[];

  /** Render the mapping UI without touching the store. */
  preview(contents: string, mapping?: ColumnMapping): ImportPreview {
    return buildImportPreview(contents, this.fields, mapping);
  }

  override async connect(context: ConnectorContext, input: ConnectInput): Promise<ConnectResult> {
    if (input.kind === 'manual') {
      const account = await this.createAccount(context, {
        label: this.name,
        settings: { mode: 'import' },
      });
      return { kind: 'connected', account };
    }
    if (input.kind !== 'file-import') {
      return { kind: 'failed', message: `${this.name} unterstützt nur den Dateiimport.` };
    }

    const account = await this.createAccount(context, {
      label: this.name,
      settings: { mode: 'import', lastFile: input.fileName },
    });

    const outcome = await this.importContents(
      { ...context, account },
      input.contents,
      input.mapping ?? undefined,
    );

    await context.audit({
      action: 'connector.import',
      summary: `${this.name}: ${outcome.imported} importiert, ${outcome.updated} aktualisiert, ${outcome.skipped} übersprungen`,
      dataSources: [this.id],
      outcome: 'success',
      metadata: { fileName: input.fileName },
    });

    return { kind: 'connected', account };
  }

  override async getHealth(context: ConnectorContext): Promise<ConnectorHealth> {
    const base = await super.getHealth(context);
    return {
      ...base,
      reachable: true,
      message: context.account
        ? `Import-Modus · zuletzt: ${context.account.settings.lastFile ?? 'noch keine Datei'}`
        : 'Import-Modus — Datei auswählen',
    };
  }

  /** There is nothing to poll: data arrives only when a file is imported. */
  override async pull(_context: ConnectorContext): Promise<PullResult[]> {
    return [
      this.emptyResult(this.entityName, [
        `${this.name} ist ein Import-Connector — es gibt nichts zum automatischen Abrufen.`,
      ]),
    ];
  }

  abstract readonly entityName: string;

  abstract importContents(
    context: ConnectorContext,
    contents: string,
    mapping?: ColumnMapping,
  ): Promise<ImportOutcome>;

  protected resolveMapping(headers: string[], override?: ColumnMapping): ColumnMapping {
    return { ...suggestMapping(headers, this.fields), ...(override ?? {}) };
  }
}

/* -------------------------------------------------------------------------- */
/* PayPal                                                                      */
/* -------------------------------------------------------------------------- */

export const PAYPAL_MANIFEST: ConnectorManifest = {
  id: 'paypal',
  name: 'PayPal',
  category: 'finance',
  status: 'import-only',
  authenticationType: 'file-import',
  capabilities: ['import', 'read'],
  description:
    'Importiert deinen PayPal-Aktivitätsbericht (CSV) und zeigt Einnahmen, Ausgaben, Gebühren, Gegenparteien und den monatlichen Saldo.',
  limitations: [
    'Ausschließlich lesend — LifeOS löst niemals Zahlungen oder Überweisungen aus.',
    'Die PayPal-REST-API erfordert eine Business-App-Registrierung; deshalb ist der CSV-Import der Standardweg.',
    'Finanzdaten bleiben als sensibel eingestuft auf diesem Gerät.',
  ],
  reads: [
    {
      label: 'Transaktionen (Betrag, Währung, Gebühr, Gegenpartei, Datum)',
      entity: 'transactions',
      privacyScope: 'sensitive',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [],
  docsUrl: 'https://www.paypal.com/reports/dlog',
  setupUrl: null,
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: null,
  rateLimit: null,
  phase: 3,
};

export class PayPalConnector extends FileImportConnector {
  readonly manifest = PAYPAL_MANIFEST;
  readonly entityName = 'transactions';

  readonly fields: FieldDefinition[] = [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      type: 'date',
      aliases: ['datum', 'date', 'transaction date'],
    },
    {
      key: 'time',
      label: 'Uhrzeit',
      required: false,
      type: 'string',
      aliases: ['uhrzeit', 'time'],
    },
    {
      key: 'name',
      label: 'Gegenpartei',
      required: false,
      type: 'string',
      aliases: ['name', 'empfänger', 'counterparty', 'from/to'],
    },
    {
      key: 'type',
      label: 'Typ',
      required: false,
      type: 'string',
      aliases: ['typ', 'type', 'beschreibung', 'description'],
    },
    {
      key: 'currency',
      label: 'Währung',
      required: true,
      type: 'string',
      aliases: ['währung', 'currency'],
    },
    {
      key: 'gross',
      label: 'Brutto',
      required: true,
      type: 'currency',
      aliases: ['brutto', 'gross', 'amount', 'betrag'],
    },
    {
      key: 'fee',
      label: 'Gebühr',
      required: false,
      type: 'currency',
      aliases: ['gebühr', 'fee', 'entgelt'],
    },
    { key: 'status', label: 'Status', required: false, type: 'string', aliases: ['status'] },
    {
      key: 'transactionId',
      label: 'Transaktionscode',
      required: false,
      type: 'string',
      aliases: ['transaktionscode', 'transaction id', 'transaktions-id'],
    },
  ];

  async importContents(
    context: ConnectorContext,
    contents: string,
    mappingOverride?: ColumnMapping,
  ): Promise<ImportOutcome> {
    const parsed = parseCsv(contents);
    const mapping = this.resolveMapping(parsed.headers, mappingOverride);
    const validation = validateMapping(mapping, this.fields);
    if (!validation.valid) {
      return {
        imported: 0,
        updated: 0,
        skipped: parsed.rows.length,
        warnings: [`Pflichtspalten fehlen: ${validation.missing.join(', ')}`],
      };
    }

    const warnings = parsed.skipped.map((entry) => `Zeile ${entry.line}: ${entry.reason}`);
    let imported = 0;
    let updated = 0;
    let skipped = 0;

    for (const [index, row] of parsed.rows.entries()) {
      const occurredAt = parseFlexibleDate(
        readMapped(row, mapping, 'date'),
        readMapped(row, mapping, 'time'),
      );
      const grossMinor = parseAmountToMinor(readMapped(row, mapping, 'gross'));
      const currency = readMapped(row, mapping, 'currency').toUpperCase().slice(0, 3);

      if (!occurredAt || grossMinor === null || currency.length !== 3) {
        skipped += 1;
        if (warnings.length < 20) {
          warnings.push(`Zeile ${index + 2}: Datum, Betrag oder Währung nicht lesbar`);
        }
        continue;
      }

      const feeMinor = parseAmountToMinor(readMapped(row, mapping, 'fee')) ?? 0;
      const typeLabel = readMapped(row, mapping, 'type');
      const externalId =
        readMapped(row, mapping, 'transactionId') ||
        `${occurredAt}:${grossMinor}:${readMapped(row, mapping, 'name')}`;

      const data: Omit<
        FinancialTransaction,
        | 'id'
        | 'userId'
        | 'createdAt'
        | 'updatedAt'
        | 'source'
        | 'sourceAccountId'
        | 'externalId'
        | 'importedAt'
        | 'lastSyncedAt'
        | 'rawPayloadHash'
      > = {
        amountMinor: Math.abs(grossMinor),
        currency,
        feeMinor: Math.abs(feeMinor),
        direction: grossMinor >= 0 ? 'income' : 'expense',
        counterparty: readMapped(row, mapping, 'name') || null,
        description: typeLabel || null,
        category: categorizeTransaction(typeLabel),
        occurredAt,
        status: normalizeStatus(readMapped(row, mapping, 'status')),
        accountLabel: 'PayPal',
        tags: [],
        privacyScope: 'sensitive',
        metadata: {},
      };

      const result = await context.repository.upsertExternal({
        collection: 'transactions',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId,
        rawPayload: row,
        data,
      });
      if (result.outcome === 'created') imported += 1;
      else if (result.outcome === 'updated') updated += 1;

      const metric: Omit<
        MetricSample,
        | 'id'
        | 'userId'
        | 'createdAt'
        | 'updatedAt'
        | 'source'
        | 'sourceAccountId'
        | 'externalId'
        | 'importedAt'
        | 'lastSyncedAt'
        | 'rawPayloadHash'
      > = {
        metricType: grossMinor >= 0 ? 'income' : 'expense',
        value: Math.abs(grossMinor) / 100,
        unit: currency,
        measuredAt: occurredAt,
        confidence: 'measured',
        privacyScope: 'sensitive',
        metadata: { currency },
      };
      await context.repository.upsertExternal({
        collection: 'metrics',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId: `metric:${externalId}`,
        data: metric,
      });
    }

    return { imported, updated, skipped, warnings };
  }
}

function normalizeStatus(value: string): FinancialTransaction['status'] {
  const normalized = value.toLocaleLowerCase();
  if (normalized.includes('ausstehend') || normalized.includes('pending')) return 'pending';
  if (normalized.includes('storn') || normalized.includes('revers')) return 'reversed';
  if (normalized.includes('fehl') || normalized.includes('failed')) return 'failed';
  return 'completed';
}

function categorizeTransaction(type: string): string | null {
  const normalized = type.toLocaleLowerCase();
  if (!normalized) return null;
  if (normalized.includes('abo') || normalized.includes('subscription')) return 'Abonnement';
  if (normalized.includes('rücker') || normalized.includes('refund')) return 'Erstattung';
  if (normalized.includes('gebühr') || normalized.includes('fee')) return 'Gebühr';
  if (normalized.includes('zahlung') || normalized.includes('payment')) return 'Zahlung';
  return null;
}

/* -------------------------------------------------------------------------- */
/* Netflix                                                                     */
/* -------------------------------------------------------------------------- */

export const NETFLIX_MANIFEST: ConnectorManifest = {
  id: 'netflix',
  name: 'Netflix',
  category: 'media',
  status: 'import-only',
  authenticationType: 'file-import',
  capabilities: ['import', 'read'],
  description:
    'Importiert den Netflix-Betrachtungsverlauf (CSV aus "Konto → Profil → Betrachtungsverlauf → Alle herunterladen") und stellt Serien und Filme dar.',
  limitations: [
    'Netflix bietet keine offene API — der Verlauf kann nur importiert werden.',
    'Kein Scraping, keine inoffizielle Anmeldung, keine Passwort-Automatisierung.',
    'Sehzeiten sind Schätzungen und werden als solche gekennzeichnet.',
  ],
  reads: [
    {
      label: 'Betrachtungsverlauf (Titel, Datum)',
      entity: 'media',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [],
  docsUrl: 'https://www.netflix.com/viewingactivity',
  setupUrl: null,
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: null,
  rateLimit: null,
  phase: 3,
};

/** Rough runtimes used only when the export gives no duration. */
const ESTIMATED_EPISODE_SECONDS = 45 * 60;
const ESTIMATED_MOVIE_SECONDS = 110 * 60;

export class NetflixConnector extends FileImportConnector {
  readonly manifest = NETFLIX_MANIFEST;
  readonly entityName = 'media';

  readonly fields: FieldDefinition[] = [
    { key: 'title', label: 'Titel', required: true, type: 'string', aliases: ['title', 'titel'] },
    { key: 'date', label: 'Datum', required: true, type: 'date', aliases: ['date', 'datum'] },
  ];

  async importContents(
    context: ConnectorContext,
    contents: string,
    mappingOverride?: ColumnMapping,
  ): Promise<ImportOutcome> {
    const parsed = parseCsv(contents);
    const mapping = this.resolveMapping(parsed.headers, mappingOverride);
    const validation = validateMapping(mapping, this.fields);
    if (!validation.valid) {
      return {
        imported: 0,
        updated: 0,
        skipped: parsed.rows.length,
        warnings: [`Pflichtspalten fehlen: ${validation.missing.join(', ')}`],
      };
    }

    const warnings: string[] = [
      'Sehzeiten sind Schätzungen — Netflix exportiert keine tatsächliche Dauer.',
    ];
    let imported = 0;
    let updated = 0;
    let skipped = 0;

    for (const row of parsed.rows) {
      const rawTitle = readMapped(row, mapping, 'title');
      const occurredAt = parseFlexibleDate(readMapped(row, mapping, 'date'));
      if (!rawTitle || !occurredAt) {
        skipped += 1;
        continue;
      }

      const parsedTitle = parseNetflixTitle(rawTitle);
      const data: Omit<
        MediaActivity,
        | 'id'
        | 'userId'
        | 'createdAt'
        | 'updatedAt'
        | 'source'
        | 'sourceAccountId'
        | 'externalId'
        | 'importedAt'
        | 'lastSyncedAt'
        | 'rawPayloadHash'
      > = {
        kind: parsedTitle.isSeries ? 'series' : 'movie',
        title: parsedTitle.episodeTitle ?? parsedTitle.showTitle,
        creator: 'Netflix',
        collection: parsedTitle.isSeries ? parsedTitle.showTitle : null,
        season: parsedTitle.season,
        episode: parsedTitle.episode,
        occurredAt,
        durationSeconds: parsedTitle.isSeries ? ESTIMATED_EPISODE_SECONDS : ESTIMATED_MOVIE_SECONDS,
        durationEstimated: true,
        url: null,
        artworkUrl: null,
        action: 'watched',
        tags: ['netflix'],
        privacyScope: 'local-only',
        metadata: { rawTitle },
      };

      const result = await context.repository.upsertExternal({
        collection: 'media',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId: `${occurredAt}:${rawTitle}`,
        rawPayload: row,
        data,
      });
      if (result.outcome === 'created') imported += 1;
      else if (result.outcome === 'updated') updated += 1;
      if (result.outcome !== 'unchanged') {
        await context.store.put('events', mediaToEvent(result.record));
      }
    }

    return { imported, updated, skipped, warnings };
  }
}

export interface ParsedNetflixTitle {
  showTitle: string;
  episodeTitle: string | null;
  season: number | null;
  episode: number | null;
  isSeries: boolean;
}

/** `Show: Season 2: Episode Name` / `Show: Staffel 2: Folge 4`. */
export function parseNetflixTitle(raw: string): ParsedNetflixTitle {
  const parts = raw
    .split(':')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    return {
      showTitle: raw.trim(),
      episodeTitle: null,
      season: null,
      episode: null,
      isSeries: false,
    };
  }

  const showTitle = parts[0] ?? raw;
  const seasonPart = parts[1] ?? '';
  const seasonMatch = /(?:season|staffel|teil|volume|band|series)\s*(\d+)/i.exec(seasonPart);
  const episodeMatch = /(?:episode|folge)\s*(\d+)/i.exec(parts.slice(1).join(' '));

  return {
    showTitle,
    episodeTitle: parts.length > 2 ? (parts[parts.length - 1] ?? null) : (parts[1] ?? null),
    season: seasonMatch ? Number(seasonMatch[1]) : null,
    episode: episodeMatch ? Number(episodeMatch[1]) : null,
    isSeries: true,
  };
}

/* -------------------------------------------------------------------------- */
/* Yazio                                                                       */
/* -------------------------------------------------------------------------- */

export const YAZIO_MANIFEST: ConnectorManifest = {
  id: 'yazio',
  name: 'Yazio',
  category: 'health',
  status: 'import-only',
  authenticationType: 'file-import',
  capabilities: ['import', 'read'],
  description:
    'Erfasst Kalorien, Protein, Kohlenhydrate, Fett, Gewicht und Aktivitätskalorien — per manueller Eingabe oder per Datei-Import mit frei konfigurierbarem Spalten-Mapping.',
  limitations: [
    'Yazio bietet keine offizielle öffentliche API.',
    'Das Yazio-Passwort wird niemals gespeichert oder verarbeitet.',
    'Ein experimenteller Adapter existiert nur hinter einem Feature-Flag und ist ausdrücklich instabil.',
  ],
  reads: [
    {
      label: 'Tageswerte (Kalorien, Makros, Gewicht, Aktivität)',
      entity: 'metrics',
      privacyScope: 'local-only',
      storage: 'device-only',
      writesToSource: false,
      requiresConfirmation: false,
    },
  ],
  writes: [],
  requiredScopes: [],
  docsUrl: null,
  setupUrl: null,
  desktopOnly: false,
  featureFlag: null,
  pollIntervalMinutes: null,
  rateLimit: null,
  phase: 3,
};

const YAZIO_METRIC_FIELDS: Array<{
  key: string;
  metricType: MetricType;
  unit: string;
  label: string;
  aliases: string[];
}> = [
  {
    key: 'calories',
    metricType: 'calories',
    unit: 'kcal',
    label: 'Kalorien',
    aliases: ['kalorien', 'calories', 'energy', 'energie', 'kcal'],
  },
  {
    key: 'protein',
    metricType: 'protein-grams',
    unit: 'g',
    label: 'Protein',
    aliases: ['protein', 'eiweiß', 'eiweiss'],
  },
  {
    key: 'carbs',
    metricType: 'carbs-grams',
    unit: 'g',
    label: 'Kohlenhydrate',
    aliases: ['kohlenhydrate', 'carbs', 'carbohydrates'],
  },
  { key: 'fat', metricType: 'fat-grams', unit: 'g', label: 'Fett', aliases: ['fett', 'fat'] },
  {
    key: 'weight',
    metricType: 'body-weight-kg',
    unit: 'kg',
    label: 'Gewicht',
    aliases: ['gewicht', 'weight', 'körpergewicht'],
  },
  {
    key: 'activityCalories',
    metricType: 'active-calories',
    unit: 'kcal',
    label: 'Aktivitätskalorien',
    aliases: ['aktivität', 'activity', 'sport', 'burned', 'verbrannt'],
  },
];

export class YazioConnector extends FileImportConnector {
  readonly manifest = YAZIO_MANIFEST;
  readonly entityName = 'metrics';

  readonly fields: FieldDefinition[] = [
    {
      key: 'date',
      label: 'Datum',
      required: true,
      type: 'date',
      aliases: ['datum', 'date', 'tag', 'day'],
    },
    ...YAZIO_METRIC_FIELDS.map((field) => ({
      key: field.key,
      label: field.label,
      required: false,
      type: 'number' as const,
      aliases: field.aliases,
    })),
  ];

  async importContents(
    context: ConnectorContext,
    contents: string,
    mappingOverride?: ColumnMapping,
  ): Promise<ImportOutcome> {
    const parsed = parseCsv(contents);
    const mapping = this.resolveMapping(parsed.headers, mappingOverride);
    const validation = validateMapping(mapping, this.fields);
    if (!validation.valid) {
      return {
        imported: 0,
        updated: 0,
        skipped: parsed.rows.length,
        warnings: [`Pflichtspalten fehlen: ${validation.missing.join(', ')}`],
      };
    }

    const mappedMetrics = YAZIO_METRIC_FIELDS.filter((field) => mapping[field.key]);
    if (mappedMetrics.length === 0) {
      return {
        imported: 0,
        updated: 0,
        skipped: parsed.rows.length,
        warnings: ['Keine Wertespalte zugeordnet — bitte mindestens eine Kennzahl zuordnen.'],
      };
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const warnings: string[] = [];

    for (const row of parsed.rows) {
      const measuredAt = parseFlexibleDate(readMapped(row, mapping, 'date'));
      if (!measuredAt) {
        skipped += 1;
        continue;
      }
      for (const field of mappedMetrics) {
        const value = parseNumber(readMapped(row, mapping, field.key));
        if (value === null) continue;
        const result = await context.repository.upsertExternal({
          collection: 'metrics',
          source: this.id,
          sourceAccountId: context.account?.id ?? null,
          externalId: `${measuredAt.slice(0, 10)}:${field.metricType}`,
          rawPayload: { [field.key]: value },
          data: {
            metricType: field.metricType,
            value,
            unit: field.unit,
            measuredAt,
            confidence: 'reported',
            privacyScope: 'local-only',
            metadata: {},
          },
        });
        if (result.outcome === 'created') imported += 1;
        else if (result.outcome === 'updated') updated += 1;
      }
    }

    if (skipped > 0) warnings.push(`${skipped} Zeile(n) ohne lesbares Datum übersprungen.`);
    return { imported, updated, skipped, warnings };
  }

  /** Manual daily entry — the always-available path, no file needed. */
  async recordManualDay(
    context: ConnectorContext,
    values: Partial<Record<string, number>> & { date: string },
  ): Promise<ImportOutcome> {
    const measuredAt = parseFlexibleDate(values.date) ?? nowIso();
    let imported = 0;
    let updated = 0;

    for (const field of YAZIO_METRIC_FIELDS) {
      const value = values[field.key];
      if (typeof value !== 'number' || Number.isNaN(value)) continue;
      const result = await context.repository.upsertExternal({
        collection: 'metrics',
        source: this.id,
        sourceAccountId: context.account?.id ?? null,
        externalId: `${measuredAt.slice(0, 10)}:${field.metricType}`,
        data: {
          metricType: field.metricType,
          value,
          unit: field.unit,
          measuredAt,
          confidence: 'measured',
          privacyScope: 'local-only',
          metadata: { manual: true },
        },
      });
      if (result.outcome === 'created') imported += 1;
      else if (result.outcome === 'updated') updated += 1;
    }

    await context.audit({
      action: 'health.manual-entry',
      summary: `Tageswerte erfasst für ${measuredAt.slice(0, 10)}`,
      dataSources: ['yazio'],
      outcome: 'success',
    });

    return { imported, updated, skipped: 0, warnings: [] };
  }
}
