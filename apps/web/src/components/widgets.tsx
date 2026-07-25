import type { WidgetConfig, WidgetId } from '@lifeos/schemas';
import {
  METRIC_LABELS,
  WIDGET_MAP,
  buildDayAgenda,
  dailyValue,
  findCorrelations,
  rangeOfDays,
  rankTasks,
  taskStats,
  toDayKey,
  trend,
} from '@lifeos/core';
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  PrivacyBadge,
  Progress,
  Stat,
  StatusDot,
  cn,
} from '@lifeos/ui';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  Plug,
} from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';
import {
  formatMinutes,
  formatNumber,
  formatRelative,
  formatTime,
  sourceLabel,
} from '../lib/format.js';
import { useCollection } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Dashboard widgets.
 *
 * Each widget knows which connectors feed it. When none of them is connected
 * it renders a "nicht verbunden" state with a link to the Integrations page —
 * never a zero, which would read as "you did nothing today".
 */

export interface DashboardData {
  ready: boolean;
  tasks: ReturnType<typeof useCollection<'tasks'>>['data'];
  metrics: ReturnType<typeof useCollection<'metrics'>>['data'];
  calendarEvents: ReturnType<typeof useCollection<'calendarEvents'>>['data'];
  development: ReturnType<typeof useCollection<'development'>>['data'];
  documents: ReturnType<typeof useCollection<'documents'>>['data'];
  media: ReturnType<typeof useCollection<'media'>>['data'];
  games: ReturnType<typeof useCollection<'games'>>['data'];
  transactions: ReturnType<typeof useCollection<'transactions'>>['data'];
  habits: ReturnType<typeof useCollection<'habits'>>['data'];
  habitEntries: ReturnType<typeof useCollection<'habitEntries'>>['data'];
  goals: ReturnType<typeof useCollection<'goals'>>['data'];
  browser: ReturnType<typeof useCollection<'browser'>>['data'];
}

export function useDashboardData(): DashboardData {
  const tasks = useCollection('tasks', { limit: 1000 });
  const metrics = useCollection('metrics', { limit: 4000 });
  const calendarEvents = useCollection('calendarEvents', { limit: 500 });
  const development = useCollection('development', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 100,
  });
  const documents = useCollection('documents', {
    sort: { key: 'modifiedAt', direction: 'desc' },
    limit: 50,
  });
  const media = useCollection('media', {
    sort: { key: 'occurredAt', direction: 'desc' },
    limit: 50,
  });
  const games = useCollection('games', { limit: 50 });
  const transactions = useCollection('transactions', { limit: 500 });
  const habits = useCollection('habits', { limit: 50 });
  const habitEntries = useCollection('habitEntries', { limit: 400 });
  const goals = useCollection('goals', { limit: 50 });
  const browser = useCollection('browser', { limit: 500 });

  return {
    ready: !tasks.isLoading && !metrics.isLoading,
    tasks: tasks.data,
    metrics: metrics.data,
    calendarEvents: calendarEvents.data,
    development: development.data,
    documents: documents.data,
    media: media.data,
    games: games.data,
    transactions: transactions.data,
    habits: habits.data,
    habitEntries: habitEntries.data,
    goals: goals.data,
    browser: browser.data,
  };
}

/* -------------------------------------------------------------------------- */
/* Widget chrome                                                               */
/* -------------------------------------------------------------------------- */

const SIZE_CLASSES: Record<WidgetConfig['size'], string> = {
  sm: 'md:col-span-3',
  md: 'md:col-span-4',
  lg: 'md:col-span-6',
  xl: 'md:col-span-12',
};

export interface WidgetFrameProps {
  config: WidgetConfig;
  editing: boolean;
  connectedSources: string[];
  /** Demo data stands in for every connector, but is labelled as such. */
  demoMode?: boolean;
  onMove: (direction: -1 | 1) => void;
  onToggleVisible: () => void;
  onResize: (size: WidgetConfig['size']) => void;
  onDragStart: () => void;
  onDrop: () => void;
  children: React.ReactNode;
}

export function WidgetFrame({
  config,
  editing,
  connectedSources,
  demoMode = false,
  onMove,
  onToggleVisible,
  onResize,
  onDragStart,
  onDrop,
  children,
}: WidgetFrameProps) {
  const descriptor = WIDGET_MAP[config.id];
  const sources = descriptor.sources.filter((source) => source !== 'lifeos');
  const unconnected =
    sources.length > 0 && !sources.some((source) => connectedSources.includes(source));
  // In demo mode the data is real data in the store — it just came from the
  // demo seed. Showing "not connected" over populated widgets would be wrong.
  const missing = unconnected && !demoMode;

  return (
    <GlassPanel
      className={cn('col-span-12 flex flex-col p-4', SIZE_CLASSES[config.size])}
      draggable={editing}
      onDragStart={onDragStart}
      onDragOver={(event) => editing && event.preventDefault()}
      onDrop={onDrop}
      aria-label={descriptor.title}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
            {editing ? (
              <GripVertical className="size-3.5 cursor-grab text-[var(--color-muted-foreground)]" />
            ) : null}
            <span className="truncate">{descriptor.title}</span>
          </h3>
          {editing ? (
            <p className="mt-0.5 text-[11px] text-[var(--color-muted-foreground)]">
              {descriptor.description}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {demoMode && unconnected ? <Badge tone="warning">Demo</Badge> : null}
          <PrivacyBadge scope={descriptor.privacyScope} showLabel={false} />
          {editing ? (
            <>
              <select
                aria-label="Größe"
                value={config.size}
                onChange={(event) => onResize(event.target.value as WidgetConfig['size'])}
                className="rounded-lg border border-[var(--color-border)] bg-transparent px-1 py-0.5 text-[10px]"
              >
                <option value="sm">S</option>
                <option value="md">M</option>
                <option value="lg">L</option>
                <option value="xl">XL</option>
              </select>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Nach oben"
                onClick={() => onMove(-1)}
              >
                <ChevronUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Nach unten"
                onClick={() => onMove(1)}
              >
                <ChevronDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={config.visible ? 'Ausblenden' : 'Einblenden'}
                onClick={onToggleVisible}
              >
                {config.visible ? <Eye /> : <EyeOff />}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex-1">
        {missing ? (
          <EmptyState
            icon={<Plug className="size-5" />}
            title="Noch nicht verbunden"
            description={`Benötigt: ${sources.map(sourceLabel).join(', ')}`}
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/integrations">Zu den Integrationen</Link>
              </Button>
            }
          />
        ) : (
          children
        )}
      </div>
    </GlassPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* Widget bodies                                                               */
/* -------------------------------------------------------------------------- */

export function WidgetBody({ id, data }: { id: WidgetId; data: DashboardData }) {
  switch (id) {
    case 'today-agenda':
      return <AgendaWidget data={data} />;
    case 'top-priority':
      return <TopPriorityWidget data={data} />;
    case 'open-tasks':
      return <OpenTasksWidget data={data} />;
    case 'nutrition':
      return <NutritionWidget data={data} />;
    case 'body':
      return <BodyWidget data={data} />;
    case 'activity':
      return <ActivityWidget data={data} />;
    case 'training':
      return <TrainingWidget data={data} />;
    case 'finance':
      return <FinanceWidget data={data} />;
    case 'github-activity':
      return <GitHubWidget data={data} />;
    case 'deployments':
      return <DeploymentsWidget data={data} />;
    case 'learning-time':
      return <MetricWidget data={data} metric="learning-minutes" label="Lernzeit" />;
    case 'browser-time':
      return <BrowserWidget data={data} />;
    case 'media-consumption':
      return <MediaWidget data={data} />;
    case 'gaming-time':
      return <GamingWidget data={data} />;
    case 'recent-notes':
      return <NotesWidget data={data} />;
    case 'habits':
      return <HabitsWidget data={data} />;
    case 'goals':
      return <GoalsWidget data={data} />;
    case 'correlations':
      return <CorrelationsWidget data={data} />;
    case 'connector-errors':
      return <ConnectorErrorsWidget />;
    case 'sync-status':
      return <SyncStatusWidget />;
    case 'ai-daily-summary':
      return <SummaryWidget data={data} />;
  }
}

function AgendaWidget({ data }: { data: DashboardData }) {
  const agenda = React.useMemo(
    () => buildDayAgenda(data.calendarEvents ?? [], new Date(), new Date()),
    [data.calendarEvents],
  );

  if (agenda.events.length === 0) {
    return <p className="text-xs text-[var(--color-muted-foreground)]">Heute keine Termine.</p>;
  }

  return (
    <div className="space-y-2">
      {agenda.conflicts.length > 0 ? (
        <Badge tone="danger" className="gap-1">
          <AlertTriangle className="size-3" />
          {agenda.conflicts.length} Terminkonflikt(e)
        </Badge>
      ) : null}
      <ul className="space-y-1.5">
        {agenda.events.slice(0, 6).map((event) => (
          <li key={event.id} className="flex items-baseline gap-2 text-sm">
            <span className="w-24 shrink-0 font-mono text-xs text-[var(--color-muted-foreground)]">
              {event.allDay
                ? 'ganztägig'
                : `${formatTime(event.startsAt)}–${formatTime(event.endsAt)}`}
            </span>
            <span className="truncate">{event.title}</span>
            {!event.writable ? (
              <span className="text-[10px] text-[var(--color-muted-foreground)]">(nur lesen)</span>
            ) : null}
          </li>
        ))}
      </ul>
      {agenda.freeSlots.length > 0 ? (
        <p className="text-[11px] text-[var(--color-muted-foreground)]">
          Frei:{' '}
          {agenda.freeSlots
            .map((slot) => `${formatTime(slot.startsAt)}–${formatTime(slot.endsAt)}`)
            .join(' · ')}
        </p>
      ) : null}
    </div>
  );
}

function TopPriorityWidget({ data }: { data: DashboardData }) {
  const top = React.useMemo(() => rankTasks(data.tasks ?? [])[0], [data.tasks]);
  if (!top) {
    return <p className="text-xs text-[var(--color-muted-foreground)]">Keine offenen Aufgaben.</p>;
  }
  return (
    <div className="space-y-1.5">
      <p className="text-base font-medium leading-snug">{top.task.title}</p>
      <div className="flex flex-wrap gap-1">
        {top.reasons.map((reason) => (
          <Badge key={reason} tone="outline">
            {reason}
          </Badge>
        ))}
      </div>
      <Button asChild variant="outline" size="sm" className="mt-1">
        <Link to="/tasks">Aufgaben öffnen</Link>
      </Button>
    </div>
  );
}

function OpenTasksWidget({ data }: { data: DashboardData }) {
  const stats = React.useMemo(() => taskStats(data.tasks ?? []), [data.tasks]);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Stat label="Offen" value={stats.open} />
      <Stat label="Überfällig" value={stats.overdue} />
      <Stat label="Heute fällig" value={stats.dueToday} />
      <Stat label="Heute erledigt" value={stats.completedToday} />
    </div>
  );
}

function NutritionWidget({ data }: { data: DashboardData }) {
  const metrics = data.metrics ?? [];
  const calories = dailyValue(metrics, 'calories');
  const protein = dailyValue(metrics, 'protein-grams');
  const carbs = dailyValue(metrics, 'carbs-grams');
  const fat = dailyValue(metrics, 'fat-grams');

  if (calories === null && protein === null) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Heute noch keine Werte erfasst. Über „Hinzufügen“ eintragen oder Yazio-Daten importieren.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Stat
          label="Kalorien"
          value={calories === null ? '—' : formatNumber(calories)}
          unit="kcal"
        />
        <Stat label="Protein" value={protein === null ? '—' : formatNumber(protein)} unit="g" />
        <Stat label="Kohlenhydrate" value={carbs === null ? '—' : formatNumber(carbs)} unit="g" />
        <Stat label="Fett" value={fat === null ? '—' : formatNumber(fat)} unit="g" />
      </div>
      {calories !== null ? <Progress value={calories} max={2500} label="Kalorien heute" /> : null}
    </div>
  );
}

function BodyWidget({ data }: { data: DashboardData }) {
  const metrics = React.useMemo(() => data.metrics ?? [], [data.metrics]);
  const weight = dailyValue(metrics, 'body-weight-kg');
  const sleep = dailyValue(metrics, 'sleep-minutes');
  const weightTrend = React.useMemo(() => trend(metrics, 'body-weight-kg', 7), [metrics]);

  return (
    <div className="grid grid-cols-2 gap-3">
      <Stat
        label="Gewicht"
        value={weight === null ? '—' : weight.toFixed(1)}
        unit="kg"
        trend={
          weightTrend.changePercent === null
            ? null
            : {
                direction: weightTrend.direction === 'up' ? 'down' : 'up',
                label: `${weightTrend.changePercent > 0 ? '+' : ''}${weightTrend.changePercent.toFixed(1)} % / 7 T`,
              }
        }
      />
      <Stat label="Schlaf" value={sleep === null ? '—' : formatMinutes(sleep)} />
    </div>
  );
}

function ActivityWidget({ data }: { data: DashboardData }) {
  const metrics = data.metrics ?? [];
  const steps = dailyValue(metrics, 'steps');
  const active = dailyValue(metrics, 'active-calories');
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Schritte" value={steps === null ? '—' : formatNumber(steps)} />
        <Stat label="Aktiv" value={active === null ? '—' : formatNumber(active)} unit="kcal" />
      </div>
      {steps !== null ? (
        <Progress value={steps} max={10_000} tone="success" label="Schritte heute" />
      ) : null}
    </div>
  );
}

function TrainingWidget({ data }: { data: DashboardData }) {
  const workouts = (data.tasks ?? []).filter((task) => task.tags.includes('training'));
  return (
    <div className="space-y-1.5">
      <Stat
        label="Trainingsaufgaben offen"
        value={workouts.filter((task) => task.status !== 'done').length}
      />
      <p className="text-[11px] text-[var(--color-muted-foreground)]">
        Trainingseinheiten erscheinen in der Timeline als Ereignisse.
      </p>
    </div>
  );
}

function FinanceWidget({ data }: { data: DashboardData }) {
  const transactions = data.transactions ?? [];
  if (transactions.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Keine Transaktionen importiert. PayPal-CSV unter Integrationen importieren.
      </p>
    );
  }
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const inMonth = transactions.filter(
    (entry) => Date.parse(entry.occurredAt) >= monthStart.getTime(),
  );
  const income = inMonth
    .filter((e) => e.direction === 'income')
    .reduce((sum, e) => sum + e.amountMinor, 0);
  const expense = inMonth
    .filter((e) => e.direction === 'expense')
    .reduce((sum, e) => sum + e.amountMinor, 0);

  return (
    <div className="grid grid-cols-3 gap-3">
      <Stat label="Einnahmen" value={(income / 100).toFixed(2)} unit="€" />
      <Stat label="Ausgaben" value={(expense / 100).toFixed(2)} unit="€" />
      <Stat label="Saldo" value={((income - expense) / 100).toFixed(2)} unit="€" />
    </div>
  );
}

function GitHubWidget({ data }: { data: DashboardData }) {
  const activity = (data.development ?? []).filter(
    (item) => item.source === 'github' || item.source === 'demo',
  );
  if (activity.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Keine Aktivität in den letzten 30 Tagen.
      </p>
    );
  }
  const commits = activity.filter((item) => item.kind === 'commit').length;
  const prs = activity.filter((item) => item.kind === 'pull-request').length;
  const reviews = activity.filter((item) => item.kind === 'review-request').length;
  const failing = activity.filter((item) => item.conclusion === 'failure');

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Commits" value={commits} />
        <Stat label="Pull Requests" value={prs} />
        <Stat label="Reviews offen" value={reviews} />
      </div>
      {failing.length > 0 ? (
        <div className="rounded-xl border border-[var(--color-border)] p-2">
          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-[var(--color-danger)]">
            <AlertTriangle className="size-3" />
            {failing.length} fehlgeschlagene(r) Build(s)
          </p>
          <ul className="space-y-0.5 text-[11px] text-[var(--color-muted-foreground)]">
            {failing.slice(0, 3).map((item) => (
              <li key={item.id} className="truncate">
                {item.repository}: {item.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function DeploymentsWidget({ data }: { data: DashboardData }) {
  const deployments = (data.development ?? []).filter(
    (item) => item.kind === 'deployment' || item.kind === 'workflow-run',
  );
  if (deployments.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">Keine Deployments erfasst.</p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {deployments.slice(0, 5).map((item) => (
        <li key={item.id} className="flex items-center gap-2 text-xs">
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
          <span className="truncate">{item.title}</span>
          <span className="ml-auto shrink-0 text-[10px] text-[var(--color-muted-foreground)]">
            {formatRelative(item.occurredAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function MetricWidget({
  data,
  metric,
  label,
}: {
  data: DashboardData;
  metric: Parameters<typeof dailyValue>[1];
  label: string;
}) {
  const value = dailyValue(data.metrics ?? [], metric);
  return <Stat label={label} value={value === null ? '—' : formatMinutes(value)} hint="heute" />;
}

function BrowserWidget({ data }: { data: DashboardData }) {
  const visits = data.browser ?? [];
  if (visits.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Browser-Erweiterung nicht verbunden — es werden keine Verlaufsdaten erfasst.
      </p>
    );
  }
  const today = toDayKey(new Date());
  const todayVisits = visits.filter((visit) => toDayKey(visit.visitedAt) === today);
  const seconds = todayVisits.reduce((sum, visit) => sum + (visit.dwellSeconds ?? 0), 0);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Stat label="Seiten heute" value={todayVisits.length} />
      <Stat label="Browserzeit" value={formatMinutes(seconds / 60)} />
    </div>
  );
}

function MediaWidget({ data }: { data: DashboardData }) {
  const media = data.media ?? [];
  if (media.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">Keine Medienaktivität erfasst.</p>
    );
  }
  return (
    <ul className="space-y-1">
      {media.slice(0, 5).map((item) => (
        <li key={item.id} className="flex items-center gap-2 text-xs">
          <Badge tone="outline">{item.kind}</Badge>
          <span className="truncate">{item.title}</span>
          {item.durationEstimated ? (
            <span className="shrink-0 text-[10px] text-[var(--color-muted-foreground)]">
              geschätzt
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function GamingWidget({ data }: { data: DashboardData }) {
  const games = data.games ?? [];
  if (games.length === 0) {
    return <p className="text-xs text-[var(--color-muted-foreground)]">Steam nicht verbunden.</p>;
  }
  return (
    <ul className="space-y-1">
      {[...games]
        .sort((a, b) => b.playtimeMinutesRecent - a.playtimeMinutesRecent)
        .slice(0, 4)
        .map((game) => (
          <li key={game.id} className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate">{game.gameName}</span>
            <span className="shrink-0 text-[var(--color-muted-foreground)]">
              {formatMinutes(game.playtimeMinutesTotal)}
            </span>
          </li>
        ))}
    </ul>
  );
}

function NotesWidget({ data }: { data: DashboardData }) {
  const documents = data.documents ?? [];
  if (documents.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Noch kein Vault indexiert. In der Desktop-App unter Integrationen einen Ordner wählen.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {documents.slice(0, 5).map((document) => (
        <li key={document.id} className="text-xs">
          <p className="truncate font-medium">{document.title}</p>
          <p className="truncate text-[10px] text-[var(--color-muted-foreground)]">
            {document.path} · {formatRelative(document.modifiedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * Correlations between daily metric series.
 *
 * Only relationships backed by at least seven overlapping days show up, and
 * the copy says "Zusammenhang" rather than implying one metric causes the
 * other — the arithmetic cannot tell the difference and neither can the widget.
 */
function CorrelationsWidget({ data }: { data: DashboardData }) {
  const correlations = React.useMemo(
    () => findCorrelations(data.metrics ?? [], rangeOfDays(90)),
    [data.metrics],
  );

  if (correlations.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Noch keine belastbaren Zusammenhänge. Dafür braucht es mindestens sieben Tage, an denen
        zwei Kennzahlen gleichzeitig erfasst wurden.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {correlations.slice(0, 3).map((correlation) => (
        <li key={`${correlation.a}-${correlation.b}`} className="text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">
              {METRIC_LABELS[correlation.a] ?? correlation.a} ×{' '}
              {METRIC_LABELS[correlation.b] ?? correlation.b}
            </span>
            <Badge tone={correlation.strength === 'stark' ? 'primary' : 'outline'}>
              {correlation.strength}
            </Badge>
            <span className="ml-auto font-mono text-[10px] text-[var(--color-muted-foreground)]">
              r = {correlation.coefficient} · n = {correlation.sampleSize}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-[var(--color-muted-foreground)]">
            {correlation.direction} · Zusammenhang, keine Ursache
          </p>
        </li>
      ))}
      <li>
        <Link to="/reports" className="text-[11px] underline">
          Alle Zusammenhänge im Bericht
        </Link>
      </li>
    </ul>
  );
}

function HabitsWidget({ data }: { data: DashboardData }) {
  const habits = (data.habits ?? []).filter((habit) => habit.active);
  const today = toDayKey(new Date());
  const done = new Set(
    (data.habitEntries ?? []).filter((entry) => entry.date === today).map((e) => e.habitId),
  );

  if (habits.length === 0) {
    return (
      <p className="text-xs text-[var(--color-muted-foreground)]">
        Noch keine Gewohnheiten angelegt.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {habits.slice(0, 5).map((habit) => (
        <li key={habit.id} className="flex items-center gap-2 text-xs">
          <StatusDot tone={done.has(habit.id) ? 'success' : 'neutral'} />
          <span className="truncate">{habit.name}</span>
          <span className="ml-auto text-[10px] text-[var(--color-muted-foreground)]">
            {done.has(habit.id) ? 'erledigt' : 'offen'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function GoalsWidget({ data }: { data: DashboardData }) {
  const goals = (data.goals ?? []).filter((goal) => !goal.achievedAt);
  if (goals.length === 0) {
    return <p className="text-xs text-[var(--color-muted-foreground)]">Keine aktiven Ziele.</p>;
  }
  return (
    <ul className="space-y-2">
      {goals.slice(0, 3).map((goal) => {
        const percent =
          goal.targetValue && goal.currentValue !== null
            ? Math.min(100, Math.round((goal.currentValue / goal.targetValue) * 100))
            : null;
        return (
          <li key={goal.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate">{goal.title}</span>
              {percent !== null ? <span className="shrink-0 tabular-nums">{percent} %</span> : null}
            </div>
            {percent !== null ? (
              <Progress value={percent} tone="primary" label={goal.title} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ConnectorErrorsWidget() {
  const { connectorAccounts } = useLifeOs();
  const failing = connectorAccounts.filter(
    (account) =>
      account.status === 'error' ||
      account.status === 'expired' ||
      account.status === 'rate-limited',
  );
  if (failing.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-[var(--color-muted-foreground)]">
        <StatusDot tone="success" /> Alle Verbindungen in Ordnung.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5">
      {failing.map((account) => (
        <li key={account.id} className="text-xs">
          <p className="flex items-center gap-1.5 font-medium">
            <StatusDot tone="danger" />
            {sourceLabel(account.connectorId)}
          </p>
          <p className="truncate pl-3.5 text-[10px] text-[var(--color-muted-foreground)]">
            {account.lastErrorMessage ?? account.status}
          </p>
        </li>
      ))}
    </ul>
  );
}

function SyncStatusWidget() {
  const { cloudAvailable, settings, store, isDesktop } = useLifeOs();
  const outbox = useCollection('outbox', { limit: 200 });
  const conflicts = useCollection('conflicts', { limit: 100 });

  const pending = (outbox.data ?? []).filter((entry) => entry.status !== 'sent').length;
  const unresolved = (conflicts.data ?? []).filter(
    (entry) => entry.resolution === 'unresolved',
  ).length;

  return (
    <div className="space-y-2 text-xs">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Ausstehend" value={pending} />
        <Stat label="Konflikte" value={unresolved} />
      </div>
      <p className="text-[11px] text-[var(--color-muted-foreground)]">
        {cloudAvailable
          ? settings.privacy.cloudSyncEnabled
            ? 'Cloud-Sync aktiv.'
            : 'Cloud konfiguriert, Sync deaktiviert.'
          : 'Kein Cloud-Projekt konfiguriert — alles bleibt lokal.'}
      </p>
      <p className="text-[11px] text-[var(--color-muted-foreground)]">
        Speicher: {store.kind} · {isDesktop ? 'Desktop' : 'Web'}
      </p>
    </div>
  );
}

function SummaryWidget({ data }: { data: DashboardData }) {
  const stats = taskStats(data.tasks ?? []);
  const agenda = buildDayAgenda(data.calendarEvents ?? [], new Date(), new Date());
  const calories = dailyValue(data.metrics ?? [], 'calories');

  const lines = [
    `${agenda.events.length} Termin(e), davon ${agenda.conflicts.length} Konflikt(e).`,
    `${stats.open} offene Aufgaben, ${stats.overdue} überfällig, ${stats.completedToday} heute erledigt.`,
    calories === null
      ? 'Noch keine Ernährungswerte erfasst.'
      : `${formatNumber(calories)} kcal erfasst.`,
  ];

  return (
    <div className="space-y-2">
      <ul className="space-y-1 text-sm">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="text-[11px] text-[var(--color-muted-foreground)]">
        Regelbasiert erzeugt — ohne KI und ohne Netzwerkzugriff. Eine KI-Zusammenfassung startest du
        im Bereich Agenten selbst.
      </p>
    </div>
  );
}
