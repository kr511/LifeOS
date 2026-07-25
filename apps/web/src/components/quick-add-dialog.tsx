import type { Task } from '@lifeos/schemas';
import { createId, nowIso, toDayKey } from '@lifeos/core';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@lifeos/ui';
import * as React from 'react';
import { useInvalidate } from '../lib/hooks.js';
import { useLifeOs } from '../lib/lifeos.js';

/**
 * Quick capture.
 *
 * Three things you want to record in seconds without leaving the current
 * screen: a task, a note for the Inbox, and today's health numbers. Everything
 * lands in the local store immediately — no network round trip, works offline.
 */
export function QuickAddDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { store, repository, isDesktop, connectorAccounts, push, refreshSearch } = useLifeOs();
  const invalidate = useInvalidate();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  const [taskTitle, setTaskTitle] = React.useState('');
  const [taskPriority, setTaskPriority] = React.useState<Task['priority']>('medium');
  const [taskDue, setTaskDue] = React.useState('');

  const [noteTitle, setNoteTitle] = React.useState('');
  const [noteBody, setNoteBody] = React.useState('');

  const [calories, setCalories] = React.useState('');
  const [protein, setProtein] = React.useState('');
  const [weight, setWeight] = React.useState('');

  const obsidianConnected = connectorAccounts.some(
    (account) => account.connectorId === 'obsidian' && account.status === 'connected',
  );

  const reset = () => {
    setTaskTitle('');
    setTaskDue('');
    setNoteTitle('');
    setNoteBody('');
    setCalories('');
    setProtein('');
    setWeight('');
    setMessage(null);
  };

  const saveTask = async () => {
    if (!taskTitle.trim()) return;
    setBusy(true);
    try {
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
        title: taskTitle.trim(),
        notes: null,
        status: 'todo',
        priority: taskPriority,
        dueAt: taskDue ? new Date(`${taskDue}T17:00:00`).toISOString() : null,
        scheduledFor: taskDue || toDayKey(new Date()),
        completedAt: null,
        estimateMinutes: null,
        projectId: null,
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
      setMessage('Aufgabe gespeichert.');
      setTaskTitle('');
      setTaskDue('');
    } finally {
      setBusy(false);
    }
  };

  const saveNote = async () => {
    if (!noteBody.trim() && !noteTitle.trim()) return;
    setBusy(true);
    try {
      const title = noteTitle.trim() || noteBody.trim().split('\n')[0]?.slice(0, 60) || 'Notiz';
      const contents = `# ${title}\n\n${noteBody.trim()}\n`;

      if (obsidianConnected && isDesktop) {
        const result = await push('obsidian', {
          type: 'write-note',
          payload: {
            path: `LifeOS/Inbox/${toDayKey(new Date())}-${slug(title)}.md`,
            contents,
          },
        });
        setMessage(result.message);
      } else {
        // No vault connected: keep it locally so nothing is lost, and say so.
        await repository.create('memories', {
          title,
          content: noteBody.trim(),
          kind: 'note',
          vaultPath: null,
          createdByAgent: null,
          confirmedByUser: true,
          confirmedAt: nowIso(),
          lastUsedAt: null,
          useCount: 0,
          expiresAt: null,
          tags: ['inbox'],
          privacyScope: 'local-only',
          metadata: {},
        });
        invalidate('memories');
        setMessage(
          isDesktop
            ? 'Kein Obsidian-Vault verbunden — lokal in LifeOS gespeichert.'
            : 'In der Web-App lokal gespeichert. Für den Vault-Export die Desktop-App nutzen.',
        );
      }
      await refreshSearch();
      setNoteTitle('');
      setNoteBody('');
    } finally {
      setBusy(false);
    }
  };

  const saveHealth = async () => {
    const entries: Array<{
      metricType: 'calories' | 'protein-grams' | 'body-weight-kg';
      unit: string;
      value: number;
    }> = [];
    const push_ = (
      raw: string,
      metricType: (typeof entries)[number]['metricType'],
      unit: string,
    ) => {
      const value = Number.parseFloat(raw.replace(',', '.'));
      if (Number.isFinite(value)) entries.push({ metricType, unit, value });
    };
    push_(calories, 'calories', 'kcal');
    push_(protein, 'protein-grams', 'g');
    push_(weight, 'body-weight-kg', 'kg');
    if (entries.length === 0) return;

    setBusy(true);
    try {
      const measuredAt = nowIso();
      for (const entry of entries) {
        await repository.upsertExternal({
          collection: 'metrics',
          source: 'lifeos',
          externalId: `${measuredAt.slice(0, 10)}:${entry.metricType}`,
          data: {
            metricType: entry.metricType,
            value: entry.value,
            unit: entry.unit,
            measuredAt,
            confidence: 'measured',
            privacyScope: 'local-only',
            metadata: { manual: true },
          },
        });
      }
      invalidate('metrics');
      setMessage(`${entries.length} Wert(e) gespeichert.`);
      setCalories('');
      setProtein('');
      setWeight('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schnell hinzufügen</DialogTitle>
          <DialogDescription>
            Wird sofort lokal gespeichert — auch ohne Internetverbindung.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="task">
          <TabsList className="w-full">
            <TabsTrigger value="task" className="flex-1">
              Aufgabe
            </TabsTrigger>
            <TabsTrigger value="note" className="flex-1">
              Notiz
            </TabsTrigger>
            <TabsTrigger value="health" className="flex-1">
              Gesundheit
            </TabsTrigger>
          </TabsList>

          <TabsContent value="task" className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="quick-task-title">Titel</Label>
              <Input
                id="quick-task-title"
                value={taskTitle}
                autoFocus
                onChange={(event) => setTaskTitle(event.target.value)}
                placeholder="Was ist zu tun?"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void saveTask();
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="quick-task-priority">Priorität</Label>
                <Select
                  id="quick-task-priority"
                  value={taskPriority}
                  onChange={(event) => setTaskPriority(event.target.value as Task['priority'])}
                >
                  <option value="none">Keine</option>
                  <option value="low">Niedrig</option>
                  <option value="medium">Mittel</option>
                  <option value="high">Hoch</option>
                  <option value="critical">Kritisch</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="quick-task-due">Fällig am</Label>
                <Input
                  id="quick-task-due"
                  type="date"
                  value={taskDue}
                  onChange={(event) => setTaskDue(event.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="primary"
                disabled={busy || !taskTitle.trim()}
                onClick={() => void saveTask()}
              >
                Aufgabe speichern
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="note" className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="quick-note-title">Titel (optional)</Label>
              <Input
                id="quick-note-title"
                value={noteTitle}
                onChange={(event) => setNoteTitle(event.target.value)}
                placeholder="Überschrift"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="quick-note-body">Inhalt</Label>
              <Textarea
                id="quick-note-body"
                value={noteBody}
                onChange={(event) => setNoteBody(event.target.value)}
                placeholder="Gedanke, Link, Idee …"
                className="min-h-28"
              />
            </div>
            <p className="text-[11px] text-[var(--color-muted-foreground)]">
              {obsidianConnected && isDesktop
                ? 'Wird als neue Datei in LifeOS/Inbox angelegt.'
                : 'Kein Vault verbunden — die Notiz bleibt lokal in LifeOS.'}
            </p>
            <DialogFooter>
              <Button variant="primary" disabled={busy} onClick={() => void saveNote()}>
                Notiz speichern
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="health" className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label htmlFor="quick-calories">Kalorien</Label>
                <Input
                  id="quick-calories"
                  inputMode="decimal"
                  value={calories}
                  onChange={(event) => setCalories(event.target.value)}
                  placeholder="kcal"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quick-protein">Protein</Label>
                <Input
                  id="quick-protein"
                  inputMode="decimal"
                  value={protein}
                  onChange={(event) => setProtein(event.target.value)}
                  placeholder="g"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="quick-weight">Gewicht</Label>
                <Input
                  id="quick-weight"
                  inputMode="decimal"
                  value={weight}
                  onChange={(event) => setWeight(event.target.value)}
                  placeholder="kg"
                />
              </div>
            </div>
            <p className="text-[11px] text-[var(--color-muted-foreground)]">
              Gesundheitswerte bleiben ausschließlich auf diesem Gerät.
            </p>
            <DialogFooter>
              <Button variant="primary" disabled={busy} onClick={() => void saveHealth()}>
                Werte speichern
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>

        {message ? (
          <p className="mt-2 rounded-lg bg-[var(--color-muted)] px-3 py-2 text-xs" role="status">
            {message}
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function slug(value: string): string {
  return (
    value
      .toLocaleLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'notiz'
  );
}
