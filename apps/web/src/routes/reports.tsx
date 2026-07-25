import {
  buildPeriodReport,
  findCorrelations,
  METRIC_LABELS,
  renderReportMarkdown,
  series,
  type Correlation,
  type PeriodReport,
  type ReportPeriod,
} from '@lifeos/core';
import { Badge, Button, EmptyState, GlassPanel, PrivacyBadge, Stat } from '@lifeos/ui';
import { ChevronLeft, ChevronRight, Download, FileText, NotebookPen, TrendingUp } from 'lucide-react';
import * as React from 'react';
import { useLifeOs } from '../lib/lifeos.js';
import { useCollection } from '../lib/hooks.js';
import { formatNumber } from '../lib/format.js';

/**
 * Weekly and monthly reports.
 *
 * Everything on this page is computed locally from the store — no AI, no
 * network. The numbers are therefore always available, always reproducible,
 * and identical offline. Correlations are labelled as what they are:
 * descriptive statistics over daily series, not causes.
 */

function shiftReference(period: ReportPeriod, reference: Date, direction: -1 | 1): Date {
  const next = new Date(reference);
  if (period === 'week') next.setDate(next.getDate() + direction * 7);
  else next.setMonth(next.getMonth() + direction);
  return next;
}

export function ReportsRoute() {
  const { push, registry, connectorAccounts, isDesktop } = useLifeOs();
  const [period, setPeriod] = React.useState<ReportPeriod>('week');
  const [offset, setOffset] = React.useState(0);
  const [status, setStatus] = React.useState<string | null>(null);

  const reference = React.useMemo(() => {
    let cursor = new Date();
    for (let step = 0; step < Math.abs(offset); step += 1) {
      cursor = shiftReference(period, cursor, offset < 0 ? -1 : 1);
    }
    return cursor;
  }, [offset, period]);

  const events = useCollection('events', { limit: 5000 });
  const tasks = useCollection('tasks', { limit: 5000 });
  const metrics = useCollection('metrics', { limit: 20000 });
  const calendar = useCollection('calendarEvents', { limit: 5000 });
  const development = useCollection('development', { limit: 5000 });
  const documents = useCollection('documents', { limit: 5000 });
  const media = useCollection('media', { limit: 5000 });
  const games = useCollection('games', { limit: 1000 });
  const transactions = useCollection('transactions', { limit: 5000 });

  const metricSamples = React.useMemo(() => metrics.data ?? [], [metrics.data]);

  const report = React.useMemo<PeriodReport>(
    () =>
      buildPeriodReport({
        period,
        reference,
        events: events.data ?? [],
        tasks: tasks.data ?? [],
        metrics: metricSamples,
        calendarEvents: calendar.data ?? [],
        development: development.data ?? [],
        documents: documents.data ?? [],
        media: media.data ?? [],
        games: games.data ?? [],
        transactions: transactions.data ?? [],
      }),
    [
      calendar.data,
      development.data,
      documents.data,
      events.data,
      games.data,
      media.data,
      metricSamples,
      period,
      reference,
      tasks.data,
      transactions.data,
    ],
  );

  // Correlations need more than one period of data to say anything, so they
  // are computed over the last 90 days rather than the visible range.
  const correlationRange = React.useMemo(() => {
    const to = new Date(report.range.to);
    const from = new Date(to);
    from.setDate(from.getDate() - 89);
    return { from: from.toISOString(), to: to.toISOString() };
  }, [report.range.to]);

  const correlations = React.useMemo(
    () => findCorrelations(metricSamples, correlationRange),
    [correlationRange, metricSamples],
  );

  const obsidianConnected = connectorAccounts.some(
    (account) => account.connectorId === 'obsidian' && account.status === 'connected',
  );
  const canWriteToVault = isDesktop && obsidianConnected && registry.has('obsidian');

  const markdown = React.useMemo(() => renderReportMarkdown(report), [report]);

  const download = React.useCallback(() => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `lifeos-${report.period === 'week' ? 'woche' : 'monat'}-${report.range.from.slice(0, 10)}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [markdown, report.period, report.range.from]);

  const writeToVault = React.useCallback(async () => {
    setStatus(null);
    const name = `${report.range.from.slice(0, 10)}-${report.period === 'week' ? 'woche' : 'monat'}.md`;
    const result = await push('obsidian', {
      type: 'write-note',
      payload: { path: `LifeOS/Reports/${name}`, contents: markdown },
    });
    setStatus(result.message ?? (result.ok ? 'Bericht gespeichert.' : 'Nicht gespeichert.'));
  }, [markdown, push, report.period, report.range.from]);

  const loading = events.isLoading || metrics.isLoading || tasks.isLoading;
  const hasAnything =
    report.totals.events > 0 ||
    report.totals.tasksCompleted > 0 ||
    report.metrics.length > 0 ||
    report.totals.commits > 0;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <FileText className="size-5" />
            Berichte
          </h1>
          <p className="text-sm text-[var(--color-muted-foreground)]">
            Wochen- und Monatsauswertung, vollständig lokal berechnet. Keine KI, keine Netzwerkabfrage.
          </p>
        </div>
        <PrivacyBadge scope="local-only" />
      </header>

      <GlassPanel className="flex flex-wrap items-center gap-2 p-3">
        <div
          className="flex rounded-xl border border-[var(--color-border)] p-0.5"
          role="group"
          aria-label="Zeitraum"
        >
          {(['week', 'month'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={period === option}
              onClick={() => {
                setPeriod(option);
                setOffset(0);
              }}
              className={
                period === option
                  ? 'rounded-[10px] bg-[var(--color-accent)] px-3 py-1 text-xs font-medium text-[var(--color-accent-foreground)]'
                  : 'rounded-[10px] px-3 py-1 text-xs text-[var(--color-muted-foreground)]'
              }
            >
              {option === 'week' ? 'Woche' : 'Monat'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Vorheriger Zeitraum"
            onClick={() => setOffset((value) => value - 1)}
          >
            <ChevronLeft />
          </Button>
          <span className="min-w-36 text-center text-sm font-medium">{report.label}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Nächster Zeitraum"
            disabled={offset >= 0}
            onClick={() => setOffset((value) => Math.min(0, value + 1))}
          >
            <ChevronRight />
          </Button>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={download}>
            <Download />
            Markdown
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!canWriteToVault}
            title={
              canWriteToVault
                ? 'Schreibt nach LifeOS/Reports im Vault (mit Bestätigung)'
                : 'Benötigt die Desktop-App und einen verbundenen Obsidian-Vault'
            }
            onClick={() => void writeToVault()}
          >
            <NotebookPen />
            In Obsidian
          </Button>
        </div>
      </GlassPanel>

      {status ? (
        <GlassPanel className="p-3 text-xs text-[var(--color-muted-foreground)]">{status}</GlassPanel>
      ) : null}

      {loading ? (
        <GlassPanel className="p-4 text-sm text-[var(--color-muted-foreground)]">
          Bericht wird berechnet …
        </GlassPanel>
      ) : !hasAnything ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<FileText className="size-5" />}
            title="Keine Daten in diesem Zeitraum"
            description={report.headline}
          />
        </GlassPanel>
      ) : (
        <>
          <GlassPanel className="space-y-3 p-4">
            <p className="text-sm font-medium">{report.headline}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Aufgaben erledigt" value={report.totals.tasksCompleted} />
              <Stat
                label="Termine"
                value={report.totals.meetings}
                hint={`${Math.round(report.totals.meetingMinutes / 60)} h gebunden`}
              />
              <Stat label="Commits" value={report.totals.commits} />
              <Stat label="Notizen berührt" value={report.totals.notesTouched} />
            </div>
          </GlassPanel>

          <div className="grid gap-3 lg:grid-cols-2">
            {report.sections.map((section) => (
              <GlassPanel key={section.key} className="space-y-2 p-4">
                <h2 className="text-sm font-semibold">{section.title}</h2>
                {section.lines.length === 0 ? (
                  <p className="text-xs text-[var(--color-muted-foreground)]">
                    {section.emptyReason ?? 'Keine Daten.'}
                  </p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {section.lines.map((line) => (
                      <li key={line} className="text-[var(--color-muted-foreground)]">
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </GlassPanel>
            ))}
          </div>

          {report.metrics.length > 0 ? (
            <GlassPanel className="p-4">
              <h2 className="mb-2 text-sm font-semibold">Kennzahlen im Vergleich zur Vorperiode</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-left text-xs">
                  <thead className="text-[11px] text-[var(--color-muted-foreground)]">
                    <tr className="border-b border-[var(--color-border)]">
                      <th className="py-1.5 pr-3 font-medium">Kennzahl</th>
                      <th className="py-1.5 pr-3 font-medium">Zeitraum</th>
                      <th className="py-1.5 pr-3 font-medium">Ø pro Tag mit Daten</th>
                      <th className="py-1.5 pr-3 font-medium">Tage</th>
                      <th className="py-1.5 font-medium">Veränderung</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.metrics.map((metric) => (
                      <tr
                        key={metric.metricType}
                        className="border-b border-[var(--color-border)]/60"
                      >
                        <td className="py-1.5 pr-3">
                          {METRIC_LABELS[metric.metricType] ?? metric.metricType}
                        </td>
                        <td className="py-1.5 pr-3 tabular-nums">
                          {formatNumber(metric.total, metric.total % 1 === 0 ? 0 : 1)} {metric.unit}
                        </td>
                        <td className="py-1.5 pr-3 tabular-nums">
                          {formatNumber(metric.average, metric.average % 1 === 0 ? 0 : 1)}
                        </td>
                        <td className="py-1.5 pr-3 tabular-nums">{metric.daysWithData}</td>
                        <td className="py-1.5">
                          {metric.changePercent === null ? (
                            <span className="text-[var(--color-muted-foreground)]">
                              keine Vorperiode
                            </span>
                          ) : (
                            <span
                              className="tabular-nums"
                              style={{
                                color:
                                  Math.abs(metric.changePercent) < 1
                                    ? 'var(--color-muted-foreground)'
                                    : 'var(--color-foreground)',
                              }}
                            >
                              {metric.changePercent > 0 ? '+' : ''}
                              {metric.changePercent} %
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </GlassPanel>
          ) : null}

          <CorrelationPanel
            correlations={correlations}
            samples={metricSamples}
            range={correlationRange}
          />
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Correlations                                                                */
/* -------------------------------------------------------------------------- */

function CorrelationPanel({
  correlations,
  samples,
  range,
}: {
  correlations: Correlation[];
  samples: Parameters<typeof findCorrelations>[0];
  range: { from: string; to: string };
}) {
  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <TrendingUp className="size-4" />
            Zusammenhänge
          </h2>
          <p className="text-[11px] text-[var(--color-muted-foreground)]">
            Pearson-Korrelation über Tageswerte der letzten 90 Tage. Ein Zusammenhang ist keine
            Ursache — und mit wenigen Tagen ist er nicht aussagekräftig.
          </p>
        </div>
        <PrivacyBadge scope="local-only" showLabel={false} />
      </div>

      {correlations.length === 0 ? (
        <p className="text-xs text-[var(--color-muted-foreground)]">
          Noch keine belastbaren Zusammenhänge. Dafür braucht es mindestens sieben Tage, an denen
          beide Kennzahlen erfasst wurden, und einen Koeffizienten über 0,4.
        </p>
      ) : (
        <ul className="space-y-2">
          {correlations.slice(0, 6).map((correlation) => (
            <li
              key={`${correlation.a}-${correlation.b}`}
              className="rounded-xl border border-[var(--color-border)] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium">
                  {METRIC_LABELS[correlation.a] ?? correlation.a} ×{' '}
                  {METRIC_LABELS[correlation.b] ?? correlation.b}
                </span>
                <Badge tone={correlation.strength === 'stark' ? 'primary' : 'outline'}>
                  {correlation.strength}
                </Badge>
                <Badge tone="outline">{correlation.direction}</Badge>
                <span className="ml-auto font-mono text-[11px] text-[var(--color-muted-foreground)]">
                  r = {correlation.coefficient} · n = {correlation.sampleSize}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--color-muted-foreground)]">
                {correlation.description}
              </p>
              <div className="mt-2 grid gap-1">
                <MiniSeries
                  points={series(samples, correlation.a, range)}
                  label={METRIC_LABELS[correlation.a] ?? correlation.a}
                />
                <MiniSeries
                  points={series(samples, correlation.b, range)}
                  label={METRIC_LABELS[correlation.b] ?? correlation.b}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </GlassPanel>
  );
}

/**
 * Two series drawn on their own scales, stacked.
 *
 * Deliberately not on a shared axis: calories and sleep minutes share no unit,
 * and forcing them onto one would make the shapes look more alike than they are.
 */
function MiniSeries({
  points,
  label,
}: {
  points: Array<{ date: string; value: number | null }>;
  label: string;
}) {
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  if (values.length < 2) return null;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 320;
  const height = 22;

  const path = points
    .map((point, index) => {
      if (point.value === null) return null;
      const x = (index / Math.max(1, points.length - 1)) * width;
      const y = height - ((point.value - min) / span) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((value): value is string => value !== null)
    .join(' ');

  return (
    <div className="flex items-center gap-2">
      <span className="w-28 shrink-0 truncate text-[10px] text-[var(--color-muted-foreground)]">
        {label}
      </span>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-5 flex-1"
        role="img"
        aria-label={`${label}: ${values.length} Tageswerte, Minimum ${min}, Maximum ${max}`}
        preserveAspectRatio="none"
      >
        <polyline
          points={path}
          fill="none"
          stroke="var(--color-primary)"
          strokeWidth="1.25"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
