import { TASK_PRIORITY_WEIGHT, type Task, type TaskStatus } from '@lifeos/schemas';
import { startOfDay, toDayKey } from '../util/time.js';

export const OPEN_TASK_STATUSES: TaskStatus[] = ['inbox', 'todo', 'in-progress', 'blocked'];

export function isOpen(task: Task): boolean {
  return OPEN_TASK_STATUSES.includes(task.status);
}

export function isOverdue(task: Task, now: Date = new Date()): boolean {
  if (!task.dueAt || !isOpen(task)) return false;
  return Date.parse(task.dueAt) < now.getTime();
}

export function isDueToday(task: Task, now: Date = new Date()): boolean {
  const today = toDayKey(now);
  if (task.scheduledFor === today) return true;
  return Boolean(task.dueAt && toDayKey(task.dueAt) === today);
}

/**
 * Ranking used by "Wichtigste Priorität" and by the task list default sort.
 *
 * Overdue beats everything, then priority weight, then how soon it is due.
 * The score is deliberately explainable — the dashboard shows *why* a task is
 * on top, and a black-box ranking would make that impossible.
 */
export interface RankedTask {
  task: Task;
  score: number;
  reasons: string[];
}

export function rankTasks(tasks: Task[], now: Date = new Date()): RankedTask[] {
  const ranked = tasks.filter(isOpen).map((task) => {
    const reasons: string[] = [];
    let score = TASK_PRIORITY_WEIGHT[task.priority] * 10;
    if (task.priority !== 'none') reasons.push(`Priorität ${task.priority}`);

    if (isOverdue(task, now)) {
      const daysLate = Math.floor((now.getTime() - Date.parse(task.dueAt!)) / 86_400_000);
      score += 50 + Math.min(daysLate, 30);
      reasons.push(daysLate > 0 ? `${daysLate} Tage überfällig` : 'überfällig');
    } else if (task.dueAt) {
      const daysLeft = Math.ceil((Date.parse(task.dueAt) - now.getTime()) / 86_400_000);
      score += Math.max(0, 30 - daysLeft);
      if (daysLeft <= 1) reasons.push('heute fällig');
      else if (daysLeft <= 7) reasons.push(`in ${daysLeft} Tagen fällig`);
    }

    if (task.scheduledFor === toDayKey(now)) {
      score += 25;
      reasons.push('für heute geplant');
    }
    if (task.status === 'in-progress') {
      score += 15;
      reasons.push('in Arbeit');
    }
    if (task.status === 'blocked') {
      score -= 20;
      reasons.push('blockiert');
    }
    return { task, score, reasons };
  });

  return ranked.sort((a, b) => b.score - a.score || a.task.title.localeCompare(b.task.title));
}

export function topPriority(tasks: Task[], now: Date = new Date()): RankedTask | null {
  return rankTasks(tasks, now)[0] ?? null;
}

export interface TaskBuckets {
  overdue: Task[];
  today: Task[];
  upcoming: Task[];
  someday: Task[];
  done: Task[];
}

export function bucketTasks(tasks: Task[], now: Date = new Date()): TaskBuckets {
  const buckets: TaskBuckets = { overdue: [], today: [], upcoming: [], someday: [], done: [] };
  for (const task of tasks) {
    if (task.status === 'done' || task.status === 'cancelled') {
      buckets.done.push(task);
    } else if (isOverdue(task, now)) {
      buckets.overdue.push(task);
    } else if (isDueToday(task, now)) {
      buckets.today.push(task);
    } else if (task.dueAt || task.scheduledFor) {
      buckets.upcoming.push(task);
    } else {
      buckets.someday.push(task);
    }
  }
  const byRank = (a: Task, b: Task) =>
    TASK_PRIORITY_WEIGHT[b.priority] - TASK_PRIORITY_WEIGHT[a.priority];
  buckets.overdue.sort(byRank);
  buckets.today.sort(byRank);
  buckets.upcoming.sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
  return buckets;
}

export function completedOn(tasks: Task[], day: Date | string): Task[] {
  const key = toDayKey(day);
  return tasks.filter((task) => task.completedAt && toDayKey(task.completedAt) === key);
}

export interface TaskStats {
  open: number;
  overdue: number;
  dueToday: number;
  completedToday: number;
  completedThisWeek: number;
}

export function taskStats(tasks: Task[], now: Date = new Date()): TaskStats {
  const weekAgo = startOfDay(now).getTime() - 6 * 86_400_000;
  return {
    open: tasks.filter(isOpen).length,
    overdue: tasks.filter((task) => isOverdue(task, now)).length,
    dueToday: tasks.filter((task) => isOpen(task) && isDueToday(task, now)).length,
    completedToday: completedOn(tasks, now).length,
    completedThisWeek: tasks.filter(
      (task) => task.completedAt && Date.parse(task.completedAt) >= weekAgo,
    ).length,
  };
}
