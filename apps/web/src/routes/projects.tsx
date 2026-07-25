import type { Goal, Project, ProjectStatus } from '@lifeos/schemas';
import { createId, nowIso } from '@lifeos/core';
import {
  Badge,
  Button,
  EmptyState,
  GlassPanel,
  Input,
  PrivacyBadge,
  Progress,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@lifeos/ui';
import { FolderKanban, Plus, Target, Trash2 } from 'lucide-react';
import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDate } from '../lib/format.js';
import { useCollection, useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

const STATUS_LABELS: Record<ProjectStatus, string> = {
  idea: 'Idee',
  active: 'Aktiv',
  paused: 'Pausiert',
  done: 'Abgeschlossen',
  archived: 'Archiviert',
};

export function ProjectsRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'goals' ? 'goals' : 'projects';

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Projekte & Ziele</h1>
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Projekte bündeln Aufgaben, Notizen und Repositories. Ziele messen den Fortschritt.
        </p>
      </header>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = new URLSearchParams(searchParams);
          next.set('tab', value);
          setSearchParams(next, { replace: true });
        }}
      >
        <TabsList>
          <TabsTrigger value="projects">Projekte</TabsTrigger>
          <TabsTrigger value="goals">Ziele</TabsTrigger>
        </TabsList>
        <TabsContent value="projects">
          <ProjectsTab />
        </TabsContent>
        <TabsContent value="goals">
          <GoalsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ProjectsTab() {
  const { store, refreshSearch } = useLifeOs();
  const invalidate = useInvalidate();
  const projects = useCollection('projects', { limit: 200 });
  const tasks = useCollection('tasks', { limit: 1000 });

  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [status, setStatus] = React.useState<ProjectStatus>('active');

  const taskCounts = React.useMemo(() => {
    const counts = new Map<string, { open: number; done: number }>();
    for (const task of tasks.data ?? []) {
      if (!task.projectId) continue;
      const entry = counts.get(task.projectId) ?? { open: 0, done: 0 };
      if (task.status === 'done') entry.done += 1;
      else entry.open += 1;
      counts.set(task.projectId, entry);
    }
    return counts;
  }, [tasks.data]);

  const create = async () => {
    if (!name.trim()) return;
    const timestamp = nowIso();
    const project: Project = {
      id: createId(),
      userId: 'local',
      source: 'lifeos',
      sourceAccountId: null,
      externalId: null,
      importedAt: null,
      lastSyncedAt: null,
      rawPayloadHash: null,
      name: name.trim(),
      description: description.trim() || null,
      status,
      color: null,
      startedAt: timestamp,
      targetDate: null,
      completedAt: null,
      tags: [],
      repositoryUrl: null,
      vaultFolder: null,
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await store.put('projects', project);
    invalidate('projects');
    await refreshSearch();
    setName('');
    setDescription('');
  };

  const list = projects.data ?? [];

  return (
    <div className="space-y-4">
      <GlassPanel className="space-y-3 p-4">
        <h2 className="text-sm font-semibold">Neues Projekt</h2>
        <div className="flex flex-wrap gap-2">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Projektname"
            aria-label="Projektname"
            className="min-w-48 flex-1"
          />
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as ProjectStatus)}
            aria-label="Status"
            className="w-40"
          >
            {(Object.keys(STATUS_LABELS) as ProjectStatus[]).map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </Select>
          <Button variant="primary" onClick={() => void create()} disabled={!name.trim()}>
            <Plus />
            Anlegen
          </Button>
        </div>
        <Textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Kurzbeschreibung (optional)"
          aria-label="Projektbeschreibung"
          className="min-h-16"
        />
      </GlassPanel>

      {list.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<FolderKanban className="size-5" />}
            title="Keine Projekte"
            description="Lege dein erstes Projekt an, um Aufgaben und Notizen zu bündeln."
          />
        </GlassPanel>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((project) => {
            const counts = taskCounts.get(project.id) ?? { open: 0, done: 0 };
            const total = counts.open + counts.done;
            return (
              <GlassPanel key={project.id} className="flex flex-col gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold">{project.name}</h3>
                  <PrivacyBadge scope={project.privacyScope} showLabel={false} />
                </div>
                <Badge tone={project.status === 'active' ? 'primary' : 'outline'}>
                  {STATUS_LABELS[project.status]}
                </Badge>
                {project.description ? (
                  <p className="text-xs text-[var(--color-muted-foreground)]">
                    {project.description}
                  </p>
                ) : null}
                {total > 0 ? (
                  <>
                    <Progress
                      value={counts.done}
                      max={total}
                      tone="success"
                      label={`${project.name} Fortschritt`}
                    />
                    <p className="text-[11px] text-[var(--color-muted-foreground)]">
                      {counts.done} von {total} Aufgaben erledigt
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-[var(--color-muted-foreground)]">
                    Noch keine Aufgaben zugeordnet.
                  </p>
                )}
                {project.repositoryUrl ? (
                  <p className="truncate text-[11px] text-[var(--color-muted-foreground)]">
                    {project.repositoryUrl}
                  </p>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-auto self-start"
                  onClick={async () => {
                    await store.delete('projects', project.id);
                    invalidate('projects');
                  }}
                >
                  <Trash2 />
                  Löschen
                </Button>
              </GlassPanel>
            );
          })}
        </div>
      )}
    </div>
  );
}

function GoalsTab() {
  const { store } = useLifeOs();
  const invalidate = useInvalidate();
  const goals = useCollection('goals', { limit: 200 });

  const [title, setTitle] = React.useState('');
  const [target, setTarget] = React.useState('');
  const [unit, setUnit] = React.useState('');

  const create = async () => {
    if (!title.trim()) return;
    const timestamp = nowIso();
    const goal: Goal = {
      id: createId(),
      userId: 'local',
      title: title.trim(),
      description: null,
      horizon: 'quarter',
      targetValue: target ? Number.parseFloat(target.replace(',', '.')) : null,
      currentValue: 0,
      unit: unit.trim() || null,
      linkedMetricType: null,
      projectId: null,
      dueDate: null,
      achievedAt: null,
      vaultPath: null,
      tags: [],
      privacyScope: 'cloud-synced',
      metadata: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await store.put('goals', goal);
    invalidate('goals');
    setTitle('');
    setTarget('');
    setUnit('');
  };

  const list = goals.data ?? [];

  return (
    <div className="space-y-4">
      <GlassPanel className="flex flex-wrap gap-2 p-4">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Ziel"
          aria-label="Zieltitel"
          className="min-w-48 flex-1"
        />
        <Input
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          placeholder="Zielwert"
          aria-label="Zielwert"
          className="w-32"
          inputMode="decimal"
        />
        <Input
          value={unit}
          onChange={(event) => setUnit(event.target.value)}
          placeholder="Einheit"
          aria-label="Einheit"
          className="w-28"
        />
        <Button variant="primary" onClick={() => void create()} disabled={!title.trim()}>
          <Plus />
          Ziel anlegen
        </Button>
      </GlassPanel>

      {list.length === 0 ? (
        <GlassPanel className="p-4">
          <EmptyState
            icon={<Target className="size-5" />}
            title="Keine Ziele"
            description="Definiere ein messbares Ziel."
          />
        </GlassPanel>
      ) : (
        <ul className="space-y-2">
          {list.map((goal) => {
            const percent =
              goal.targetValue && goal.currentValue !== null
                ? Math.min(100, Math.round((goal.currentValue / goal.targetValue) * 100))
                : null;
            return (
              <li key={goal.id}>
                <GlassPanel className="space-y-1.5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium">{goal.title}</h3>
                    <div className="flex items-center gap-2">
                      {goal.dueDate ? (
                        <span className="text-[11px] text-[var(--color-muted-foreground)]">
                          bis {formatDate(goal.dueDate)}
                        </span>
                      ) : null}
                      <PrivacyBadge scope={goal.privacyScope} showLabel={false} />
                    </div>
                  </div>
                  {percent !== null ? (
                    <>
                      <Progress value={percent} label={goal.title} />
                      <p className="text-[11px] text-[var(--color-muted-foreground)]">
                        {goal.currentValue} von {goal.targetValue} {goal.unit ?? ''} ({percent} %)
                      </p>
                    </>
                  ) : (
                    <p className="text-[11px] text-[var(--color-muted-foreground)]">
                      Kein Zielwert gesetzt.
                    </p>
                  )}
                  {goal.vaultPath ? (
                    <p className="text-[11px] text-[var(--color-muted-foreground)]">
                      Notiz: {goal.vaultPath}
                    </p>
                  ) : null}
                </GlassPanel>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
