import type { Task, TaskPriority, TaskStatus } from '@lifeos/schemas';
import { bucketTasks, createId, nowIso, rankTasks, taskStats } from '@lifeos/core';
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  Input,
  PrivacyBadge,
  Select,
  Stat,
  cn,
} from '@lifeos/ui';
import { Check, ListTodo, Plus, Trash2, Undo2 } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDate, formatRelative } from '../lib/format.js';
import { useCollection, useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'outline' | 'warning' | 'danger'> = {
  none: 'outline',
  low: 'outline',
  medium: 'neutral',
  high: 'warning',
  critical: 'danger',
};

const BUCKET_LABELS = {
  overdue: 'Überfällig',
  today: 'Heute',
  upcoming: 'Demnächst',
  someday: 'Ohne Datum',
  done: 'Erledigt',
} as const;

export function TasksRoute() {
  const { store, refreshSearch } = useLifeOs();
  const invalidate = useInvalidate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tasks = useCollection('tasks', { limit: 1000 });
  const projects = useCollection('projects', { limit: 100 });

  const [title, setTitle] = React.useState('');
  const [priority, setPriority] = React.useState<TaskPriority>('medium');
  const [projectId, setProjectId] = React.useState('');
  const [dueDate, setDueDate] = React.useState('');
  const [showDone, setShowDone] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (searchParams.get('new') === '1') {
      inputRef.current?.focus();
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const all = React.useMemo(() => tasks.data ?? [], [tasks.data]);
  const buckets = React.useMemo(() => bucketTasks(all), [all]);
  const stats = React.useMemo(() => taskStats(all), [all]);
  const ranked = React.useMemo(() => rankTasks(all), [all]);
  const projectName = React.useMemo(
    () => new Map((projects.data ?? []).map((project) => [project.id, project.name])),
    [projects.data],
  );

  const create = async () => {
    if (!title.trim()) return;
    const timestamp = nowIso();
    const task: Task = {
      id: createId(),
      userId: 'local',
      source: 'lifeos',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      title: title.trim(),
      notes: null,
      status: 'todo',
      priority,
      dueAt: dueDate ? new Date(`${dueDate}T17:00:00`).toISOString() : null,
      scheduledFor: dueDate || null,
      completedAt: null,
      estimateMinutes: null,
      projectId: projectId || null,
      tags: [],
      originEntity: null,
      originEntityId: null,
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await store.put('tasks', task);
    invalidate('tasks');
    await refreshSearch();
    setTitle('');
    setDueDate('');
  };

  const setStatus = async (task: Task, status: TaskStatus) => {
    await store.put('tasks', {
      ...task,
      status,
      completedAt: status === 'done' ? nowIso() : null,
      updatedAt: nowIso(),
    });
    invalidate('tasks');
  };

  const remove = async (task: Task) => {
    await store.delete('tasks', task.id);
    invalidate('tasks');
    await refreshSearch();
  };

  const visibleBuckets = (['overdue', 'today', 'upcoming', 'someday'] as const).filter(
    (bucket) => buckets[bucket].length > 0,
  );

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Aufgaben</h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Lokal gespeichert, offline nutzbar. Synchronisierung nur, wenn du sie aktivierst.
        </p>
      </header>

      <GlassPanel className="grid gap-3 p-4 md:grid-cols-4">
        <Stat label="Offen" value={stats.open} />
        <Stat label="Überfällig" value={stats.overdue} />
        <Stat label="Heute fällig" value={stats.dueToday} />
        <Stat label="Diese Woche erledigt" value={stats.completedThisWeek} />
      </GlassPanel>

      <GlassPanel className="p-4">
        <h2 className="mb-2 text-sm font-semibold">Neue Aufgabe</h2>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Input
              ref={inputRef}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void create();
              }}
              placeholder="Was ist zu tun?"
              aria-label="Aufgabentitel"
            />
          </div>
          <Select
            value={priority}
            onChange={(event) => setPriority(event.target.value as TaskPriority)}
            aria-label="Priorität"
            className="w-32"
          >
            <option value="none">Keine</option>
            <option value="low">Niedrig</option>
            <option value="medium">Mittel</option>
            <option value="high">Hoch</option>
            <option value="critical">Kritisch</option>
          </Select>
          <Select
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
            aria-label="Projekt"
            className="w-40"
          >
            <option value="">Kein Projekt</option>
            {(projects.data ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
          <Input
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            aria-label="Fälligkeitsdatum"
            className="w-40"
          />
          <Button variant="primary" onClick={() => void create()} disabled={!title.trim()}>
            <Plus />
            Hinzufügen
          </Button>
        </div>
      </GlassPanel>

      {ranked[0] ? (
        <GlassPanel className="p-4">
          <h2 className="mb-1 text-sm font-semibold">Wichtigste Priorität</h2>
          <p className="text-base">{ranked[0].task.title}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {ranked[0].reasons.map((reason) => (
              <Badge key={reason} tone="outline">
                {reason}
              </Badge>
            ))}
          </div>
        </GlassPanel>
      ) : null}

      {all.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<ListTodo className="size-5" />}
            title="Keine Aufgaben"
            description="Lege oben deine erste Aufgabe an."
          />
        </GlassPanel>
      ) : null}

      {visibleBuckets.map((bucket) => (
        <section key={bucket}>
          <h2 className="mb-2 text-sm font-semibold">
            {BUCKET_LABELS[bucket]}{' '}
            <span className="text-[var(--color-muted-foreground)]">({buckets[bucket].length})</span>
          </h2>
          <ul className="space-y-1.5">
            {buckets[bucket].map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                projectName={task.projectId ? projectName.get(task.projectId) : undefined}
                onToggle={() => void setStatus(task, task.status === 'done' ? 'todo' : 'done')}
                onDelete={() => void remove(task)}
              />
            ))}
          </ul>
        </section>
      ))}

      {buckets.done.length > 0 ? (
        <section>
          <button
            type="button"
            onClick={() => setShowDone((value) => !value)}
            className="mb-2 text-sm font-semibold text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
          >
            {showDone ? '▾' : '▸'} Erledigt ({buckets.done.length})
          </button>
          {showDone ? (
            <ul className="space-y-1.5">
              {buckets.done.slice(0, 50).map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  projectName={task.projectId ? projectName.get(task.projectId) : undefined}
                  onToggle={() => void setStatus(task, 'todo')}
                  onDelete={() => void remove(task)}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function TaskRow({
  task,
  projectName,
  onToggle,
  onDelete,
}: {
  task: Task;
  projectName?: string | undefined;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const done = task.status === 'done' || task.status === 'cancelled';
  return (
    <li>
      <GlassPanel intensity="subtle" className="flex items-center gap-2.5 p-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-label={done ? 'Als offen markieren' : 'Als erledigt markieren'}
          className={cn(
            'grid size-5 shrink-0 place-items-center rounded-md border transition-colors',
            done
              ? 'border-transparent bg-[var(--color-success)] text-white'
              : 'border-[var(--color-border)] hover:border-[var(--color-primary)]',
          )}
        >
          {done ? <Check className="size-3.5" /> : null}
        </button>

        <div className="min-w-0 flex-1">
          <p
            className={cn(
              'truncate text-sm',
              done && 'text-[var(--color-muted-foreground)] line-through',
            )}
          >
            {task.title}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--color-muted-foreground)]">
            {task.priority !== 'none' ? (
              <Badge tone={PRIORITY_TONE[task.priority]}>{task.priority}</Badge>
            ) : null}
            {projectName ? <span>· {projectName}</span> : null}
            {task.dueAt ? (
              <span>
                · fällig {formatDate(task.dueAt)} ({formatRelative(task.dueAt)})
              </span>
            ) : null}
            {task.originEntity ? <span>· aus {task.originEntity}</span> : null}
          </div>
        </div>

        <PrivacyBadge scope={task.privacyScope} showLabel={false} />

        <Button variant="ghost" size="icon-sm" onClick={onToggle} aria-label="Status umschalten">
          {done ? <Undo2 /> : <Check />}
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onDelete} aria-label="Aufgabe löschen">
          <Trash2 />
        </Button>
      </GlassPanel>
    </li>
  );
}
