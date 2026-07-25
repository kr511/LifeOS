import type { MetricType } from '@lifeos/schemas';
import { aggregateDaily, dailyValue, rangeOfDays, series, trend } from '@lifeos/core';
import { Badge, Button, EmptyState, GlassPanel, PrivacyBadge, Stat, StatusDot } from '@lifeos/ui';
import { CircleDollarSign, Gamepad2, HeartPulse, Play, Terminal } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  formatCurrencyMinor,
  formatMinutes,
  formatNumber,
  formatRelative,
  sourceLabel,
} from '../lib/format.js';
import { useCollection } from '../lib/hooks.js';

/**
 * Domain views: Gesundheit, Finanzen, Entwicklung, Medien, Gaming.
 *
 * They share one visual grammar — headline stats, a sparkline, a table — and
 * one honesty rule: when a domain has no data, the page names the connector
 * that would provide it instead of rendering zeros.
 */

/* -------------------------------------------------------------------------- */
/* Sparkline                                                                   */
/* -------------------------------------------------------------------------- */

function Sparkline({
  points,
  label,
}: {
  points: Array<{ date: string; value: number | null }>;
  label: string;
}) {
  const values = points
    .map((point) => point.value)
    .filter((value): value is number => value !== null);
  if (values.length < 2) {
    return (
      <p className="text-[11px] text-[var(--color-muted-foreground)]">Zu wenige Datenpunkte.</p>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 240;
  const height = 48;

  const path = points
    .map((point, index) => {
      if (point.value === null) return null;
      const x = (index / Math.max(1, points.length - 1)) * width;
      const y = height - ((point.value - min) / span) * (height - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((value): value is string => value !== null)
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-12 w-full"
      role="img"
      aria-label={`${label}: Verlauf der letzten ${points.length} Tage, Minimum ${min}, Maximum ${max}`}
      preserveAspectRatio="none"
    >
      <polyline
        points={path}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MetricCard({
  metrics,
  metricType,
  label,
  unit,
  formatter = (value: number) => formatNumber(value),
}: {
  metrics: Parameters<typeof dailyValue>[0];
  metricType: MetricType;
  label: string;
  unit?: string;
  formatter?: (value: number) => string;
}) {
  const today = dailyValue(metrics, metricType);
  const weekTrend = trend(metrics, metricType, 7);
  const points = React.useMemo(
    () => series(metrics, metricType, rangeOfDays(30)),
    [metrics, metricType],
  );

  return (
    <GlassPanel className="space-y-2 p-4">
      <div className="flex items-start justify-between">
        <Stat
          label={label}
          value={today === null ? '—' : formatter(today)}
          {...(unit ? { unit } : {})}
          trend={
            weekTrend.changePercent === null
              ? null
              : {
                  direction: weekTrend.direction,
                  label: `${weekTrend.changePercent > 0 ? '+' : ''}${weekTrend.changePercent.toFixed(1)} % / 7 T`,
                }
          }
        />
        <PrivacyBadge scope="local-only" showLabel={false} />
      </div>
      <Sparkline points={points} label={label} />
    </GlassPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* Gesundheit                                                                  */
/* -------------------------------------------------------------------------- */

export function HealthRoute() {
  const metricsQuery = useCollection('metrics', { limit: 5000 });
  // Memoised: `?? []` creates a new array each render, which would defeat
  // every downstream useMemo that depends on it.
  const metrics = React.useMemo(() => metricsQuery.data ?? [], [metricsQuery.data]);
  const hasData = metrics.length > 0;

  const daily = React.useMemo(() => aggregateDaily(metrics), [metrics]);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <HeartPulse className="size-5" />
          Gesundheit
        </h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Ernährung, Körper und Aktivität. Diese Daten bleiben ausschließlich auf diesem Gerät.
        </p>
      </header>

      {!hasData ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<HeartPulse className="size-5" />}
            title="Noch keine Gesundheitsdaten"
            description="Werte über „Hinzufügen“ manuell erfassen oder eine Yazio-Exportdatei importieren."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">Yazio-Import öffnen</Link>
              </Button>
            }
          />
        </GlassPanel>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <MetricCard metrics={metrics} metricType="calories" label="Kalorien" unit="kcal" />
            <MetricCard metrics={metrics} metricType="protein-grams" label="Protein" unit="g" />
            <MetricCard metrics={metrics} metricType="carbs-grams" label="Kohlenhydrate" unit="g" />
            <MetricCard metrics={metrics} metricType="fat-grams" label="Fett" unit="g" />
            <MetricCard
              metrics={metrics}
              metricType="body-weight-kg"
              label="Körpergewicht"
              unit="kg"
              formatter={(value) => value.toFixed(1)}
            />
            <MetricCard metrics={metrics} metricType="steps" label="Schritte" />
            <MetricCard
              metrics={metrics}
              metricType="sleep-minutes"
              label="Schlaf"
              formatter={formatMinutes}
            />
            <MetricCard
              metrics={metrics}
              metricType="active-calories"
              label="Aktivitätskalorien"
              unit="kcal"
            />
          </div>

          <GlassPanel className="p-4">
            <h2 className="mb-2 text-sm font-semibold">Letzte Tage</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-xs">
                <thead className="text-[11px] text-[var(--color-muted-foreground)]">
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="py-1.5 pr-3 font-medium">Datum</th>
                    <th className="py-1.5 pr-3 font-medium">Kennzahl</th>
                    <th className="py-1.5 pr-3 font-medium">Wert</th>
                    <th className="py-1.5 font-medium">Messungen</th>
                  </tr>
                </thead>
                <tbody>
                  {daily
                    .slice(-30)
                    .reverse()
                    .slice(0, 25)
                    .map((point) => (
                      <tr
                        key={`${point.date}-${point.metricType}`}
                        className="border-b border-[var(--color-border)]/60"
                      >
                        <td className="py-1.5 pr-3 font-mono">{point.date}</td>
                        <td className="py-1.5 pr-3">{point.metricType}</td>
                        <td className="py-1.5 pr-3 tabular-nums">
                          {formatNumber(point.total, point.total % 1 === 0 ? 0 : 1)} {point.unit}
                        </td>
                        <td className="py-1.5 tabular-nums">{point.count}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </GlassPanel>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Finanzen                                                                    */
/* -------------------------------------------------------------------------- */

export function FinanceRoute() {
  const transactionsQuery = useCollection('transactions', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 2000,
  });
  const transactions = React.useMemo(() => transactionsQuery.data ?? [], [transactionsQuery.data]);

  const monthly = React.useMemo(() => {
    const buckets = new Map<
      string,
      { income: number; expense: number; fees: number; currency: string }
    >();
    for (const transaction of transactions) {
      const key = transaction.occurredAt.slice(0, 7);
      const bucket = buckets.get(key) ?? {
        income: 0,
        expense: 0,
        fees: 0,
        currency: transaction.currency,
      };
      if (transaction.direction === 'income') bucket.income += transaction.amountMinor;
      else if (transaction.direction === 'expense') bucket.expense += transaction.amountMinor;
      bucket.fees += transaction.feeMinor;
      buckets.set(key, bucket);
    }
    return [...buckets.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [transactions]);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <CircleDollarSign className="size-5" />
          Finanzen
        </h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Ausschließlich lesend. LifeOS löst niemals Zahlungen aus.
        </p>
      </header>

      {transactions.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<CircleDollarSign className="size-5" />}
            title="Keine Transaktionen"
            description="PayPal-Aktivitätsbericht als CSV exportieren und unter Integrationen importieren."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">PayPal-Import</Link>
              </Button>
            }
          />
        </GlassPanel>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            {monthly.slice(0, 3).map(([month, bucket]) => (
              <GlassPanel key={month} className="space-y-2 p-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">{month}</h2>
                  <PrivacyBadge scope="sensitive" showLabel={false} />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Stat label="Ein" value={formatCurrencyMinor(bucket.income, bucket.currency)} />
                  <Stat label="Aus" value={formatCurrencyMinor(bucket.expense, bucket.currency)} />
                  <Stat
                    label="Saldo"
                    value={formatCurrencyMinor(bucket.income - bucket.expense, bucket.currency)}
                  />
                </div>
                <p className="text-[11px] text-[var(--color-muted-foreground)]">
                  Gebühren: {formatCurrencyMinor(bucket.fees, bucket.currency)}
                </p>
              </GlassPanel>
            ))}
          </div>

          <GlassPanel className="p-4">
            <h2 className="mb-2 text-sm font-semibold">Transaktionen</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-xs">
                <thead className="text-[11px] text-[var(--color-muted-foreground)]">
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="py-1.5 pr-3 font-medium">Datum</th>
                    <th className="py-1.5 pr-3 font-medium">Gegenpartei</th>
                    <th className="py-1.5 pr-3 font-medium">Kategorie</th>
                    <th className="py-1.5 pr-3 font-medium">Betrag</th>
                    <th className="py-1.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.slice(0, 100).map((transaction) => (
                    <tr key={transaction.id} className="border-b border-[var(--color-border)]/60">
                      <td className="py-1.5 pr-3 font-mono">
                        {transaction.occurredAt.slice(0, 10)}
                      </td>
                      <td className="py-1.5 pr-3">{transaction.counterparty ?? '—'}</td>
                      <td className="py-1.5 pr-3">{transaction.category ?? '—'}</td>
                      <td
                        className="py-1.5 pr-3 tabular-nums"
                        style={{
                          color:
                            transaction.direction === 'income'
                              ? 'var(--color-success)'
                              : 'var(--color-foreground)',
                        }}
                      >
                        {transaction.direction === 'expense' ? '−' : '+'}
                        {formatCurrencyMinor(transaction.amountMinor, transaction.currency)}
                      </td>
                      <td className="py-1.5">{transaction.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassPanel>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Entwicklung                                                                 */
/* -------------------------------------------------------------------------- */

export function DevelopmentRoute() {
  const activityQuery = useCollection('development', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 500,
  });
  const activity = React.useMemo(() => activityQuery.data ?? [], [activityQuery.data]);

  const byRepo = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of activity)
      counts.set(item.repository, (counts.get(item.repository) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [activity]);

  const failing = activity.filter((item) => item.conclusion === 'failure');
  const reviews = activity.filter((item) => item.kind === 'review-request');

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Terminal className="size-5" />
          Entwicklung
        </h1>
      </header>

      {activity.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<Terminal className="size-5" />}
            title="Keine Entwicklungsaktivität"
            description="GitHub mit einem Personal Access Token verbinden."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">GitHub verbinden</Link>
              </Button>
            }
          />
        </GlassPanel>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-4">
            <GlassPanel className="p-4">
              <Stat
                label="Commits"
                value={activity.filter((item) => item.kind === 'commit').length}
              />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat
                label="Pull Requests"
                value={activity.filter((item) => item.kind === 'pull-request').length}
              />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat label="Offene Reviews" value={reviews.length} />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat label="Fehlgeschlagene Builds" value={failing.length} />
            </GlassPanel>
          </div>

          {byRepo.length > 0 ? (
            <GlassPanel className="p-4">
              <h2 className="mb-2 text-sm font-semibold">Repositories</h2>
              <ul className="flex flex-wrap gap-1.5">
                {byRepo.map(([repository, count]) => (
                  <li key={repository}>
                    <Badge tone="outline">
                      {repository} <span className="opacity-60">{count}</span>
                    </Badge>
                  </li>
                ))}
              </ul>
            </GlassPanel>
          ) : null}

          <GlassPanel className="p-4">
            <h2 className="mb-2 text-sm font-semibold">Aktivität</h2>
            <ul className="space-y-1.5">
              {activity.slice(0, 50).map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <StatusDot
                    tone={
                      item.conclusion === 'success'
                        ? 'success'
                        : item.conclusion === 'failure'
                          ? 'danger'
                          : item.conclusion === 'pending'
                            ? 'warning'
                            : 'neutral'
                    }
                  />
                  <Badge tone="outline">{item.kind}</Badge>
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="text-[var(--color-muted-foreground)]">{item.repository}</span>
                  <span className="ml-auto text-[10px] text-[var(--color-muted-foreground)]">
                    {formatRelative(item.occurredAt)} · {sourceLabel(item.source)}
                  </span>
                </li>
              ))}
            </ul>
          </GlassPanel>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Medien                                                                      */
/* -------------------------------------------------------------------------- */

export function MediaRoute() {
  const mediaQuery = useCollection('media', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 500,
  });
  const media = mediaQuery.data ?? [];

  const estimated = media.filter((item) => item.durationEstimated).length;
  const totalSeconds = media.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Play className="size-5" />
          Medien
        </h1>
      </header>

      {media.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<Play className="size-5" />}
            title="Keine Medienaktivität"
            description="Spotify und YouTube liefern offizielle Daten; Netflix ausschließlich per Import des eigenen Verlaufs."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">Quellen verbinden</Link>
              </Button>
            }
          />
        </GlassPanel>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <GlassPanel className="p-4">
              <Stat label="Einträge" value={media.length} />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat label="Gesamtdauer" value={formatMinutes(totalSeconds / 60)} />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat
                label="Davon geschätzt"
                value={estimated}
                hint="Netflix liefert keine echten Dauern"
              />
            </GlassPanel>
          </div>

          <GlassPanel className="p-4">
            <ul className="space-y-1.5">
              {media.slice(0, 80).map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone="outline">{item.kind}</Badge>
                  <span className="truncate font-medium">{item.title}</span>
                  {item.creator ? (
                    <span className="text-[var(--color-muted-foreground)]">{item.creator}</span>
                  ) : null}
                  {item.durationEstimated ? <Badge tone="warning">geschätzt</Badge> : null}
                  <span className="ml-auto text-[10px] text-[var(--color-muted-foreground)]">
                    {formatRelative(item.occurredAt)} · {sourceLabel(item.source)}
                  </span>
                </li>
              ))}
            </ul>
          </GlassPanel>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Gaming                                                                      */
/* -------------------------------------------------------------------------- */

export function GamingRoute() {
  const gamesQuery = useCollection('games', { limit: 500 });
  const games = gamesQuery.data ?? [];
  const totalMinutes = games.reduce((sum, game) => sum + game.playtimeMinutesTotal, 0);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Gamepad2 className="size-5" />
          Gaming
        </h1>
      </header>

      {games.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<Gamepad2 className="size-5" />}
            title="Keine Spieldaten"
            description="Steam benötigt einen kostenlosen Web-API-Key und ein öffentliches Profil. Bei privatem Profil liefert die API keine Daten — LifeOS zeigt das dann ausdrücklich an."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">Steam verbinden</Link>
              </Button>
            }
          />
        </GlassPanel>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <GlassPanel className="p-4">
              <Stat label="Spiele" value={games.length} />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat label="Gesamtspielzeit" value={formatMinutes(totalMinutes)} />
            </GlassPanel>
            <GlassPanel className="p-4">
              <Stat
                label="Zuletzt gespielt"
                value={
                  games
                    .map((game) => game.lastPlayedAt)
                    .filter((value): value is string => Boolean(value))
                    .sort()
                    .reverse()[0]
                    ? formatRelative(
                        games
                          .map((game) => game.lastPlayedAt)
                          .filter((value): value is string => Boolean(value))
                          .sort()
                          .reverse()[0] as string,
                      )
                    : '—'
                }
              />
            </GlassPanel>
          </div>

          <GlassPanel className="p-4">
            <ul className="space-y-1.5">
              {[...games]
                .sort((a, b) => b.playtimeMinutesTotal - a.playtimeMinutesTotal)
                .map((game) => (
                  <li key={game.id} className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="truncate font-medium">{game.gameName}</span>
                    <Badge tone="outline">{game.platform}</Badge>
                    {game.achievementsTotal ? (
                      <span className="text-[var(--color-muted-foreground)]">
                        {game.achievementsUnlocked ?? 0}/{game.achievementsTotal} Achievements
                      </span>
                    ) : null}
                    <span className="ml-auto tabular-nums text-[var(--color-muted-foreground)]">
                      {formatMinutes(game.playtimeMinutesTotal)}
                    </span>
                  </li>
                ))}
            </ul>
          </GlassPanel>
        </>
      )}
    </div>
  );
}
