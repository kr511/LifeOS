import type { CalendarConflict, CalendarEvent, FreeSlot } from '@lifeos/schemas';
import { endOfDay, minutesBetween, startOfDay, toDayKey } from '../util/time.js';

/** Events that occupy a given day, ordered by start time. */
export function eventsOnDay(
  events: CalendarEvent[],
  day: Date | string = new Date(),
): CalendarEvent[] {
  const key = toDayKey(day);
  return events
    .filter((event) => {
      if (event.status === 'cancelled') return false;
      const startKey = toDayKey(event.startsAt);
      const endKey = toDayKey(event.endsAt);
      return startKey <= key && key <= endKey;
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export function eventsInRange(
  events: CalendarEvent[],
  from: Date | string,
  to: Date | string,
): CalendarEvent[] {
  const fromTime = typeof from === 'string' ? Date.parse(from) : from.getTime();
  const toTime = typeof to === 'string' ? Date.parse(to) : to.getTime();
  return events
    .filter((event) => {
      if (event.status === 'cancelled') return false;
      return Date.parse(event.endsAt) >= fromTime && Date.parse(event.startsAt) <= toTime;
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

export interface FreeSlotOptions {
  /** Working window in local hours. Slots outside it are not offered. */
  dayStartHour?: number;
  dayEndHour?: number;
  minimumMinutes?: number;
}

/**
 * Gaps between busy blocks inside the working window.
 *
 * Only events marked `busy` block time — a "free" calendar entry (birthdays,
 * out-of-office markers) should not hide a usable slot.
 */
export function findFreeSlots(
  events: CalendarEvent[],
  day: Date | string = new Date(),
  options: FreeSlotOptions = {},
): FreeSlot[] {
  const dayStartHour = options.dayStartHour ?? 8;
  const dayEndHour = options.dayEndHour ?? 20;
  const minimumMinutes = options.minimumMinutes ?? 30;

  const windowStart = startOfDay(day);
  windowStart.setHours(dayStartHour, 0, 0, 0);
  const windowEnd = startOfDay(day);
  windowEnd.setHours(dayEndHour, 0, 0, 0);
  if (windowEnd <= windowStart) return [];

  const busy = eventsOnDay(events, day)
    .filter((event) => event.busy && !event.allDay)
    .map((event) => ({
      start: Math.max(Date.parse(event.startsAt), windowStart.getTime()),
      end: Math.min(Date.parse(event.endsAt), windowEnd.getTime()),
    }))
    .filter((block) => block.end > block.start)
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const block of busy) {
    const last = merged[merged.length - 1];
    if (last && block.start <= last.end) last.end = Math.max(last.end, block.end);
    else merged.push({ ...block });
  }

  const slots: FreeSlot[] = [];
  let cursor = windowStart.getTime();
  for (const block of merged) {
    if (block.start - cursor >= minimumMinutes * 60_000) {
      slots.push(toSlot(cursor, block.start));
    }
    cursor = Math.max(cursor, block.end);
  }
  if (windowEnd.getTime() - cursor >= minimumMinutes * 60_000) {
    slots.push(toSlot(cursor, windowEnd.getTime()));
  }
  return slots;
}

function toSlot(start: number, end: number): FreeSlot {
  return {
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(end).toISOString(),
    durationMinutes: Math.round((end - start) / 60_000),
  };
}

/** Overlapping busy events — surfaced as a warning, never auto-resolved. */
export function findConflicts(events: CalendarEvent[]): CalendarConflict[] {
  const relevant = events
    .filter((event) => event.busy && event.status !== 'cancelled' && !event.allDay)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  const conflicts: CalendarConflict[] = [];
  for (let i = 0; i < relevant.length; i += 1) {
    const first = relevant[i]!;
    for (let j = i + 1; j < relevant.length; j += 1) {
      const second = relevant[j]!;
      if (Date.parse(second.startsAt) >= Date.parse(first.endsAt)) break;
      const overlapEnd = Math.min(Date.parse(first.endsAt), Date.parse(second.endsAt));
      const overlapMinutes = Math.round((overlapEnd - Date.parse(second.startsAt)) / 60_000);
      if (overlapMinutes > 0) {
        conflicts.push({ first: first.id, second: second.id, overlapMinutes });
      }
    }
  }
  return conflicts;
}

export interface DayAgenda {
  day: string;
  events: CalendarEvent[];
  freeSlots: FreeSlot[];
  conflicts: CalendarConflict[];
  busyMinutes: number;
  nextEvent: CalendarEvent | null;
}

export function buildDayAgenda(
  events: CalendarEvent[],
  day: Date | string = new Date(),
  now: Date = new Date(),
): DayAgenda {
  const dayEvents = eventsOnDay(events, day);
  const busyMinutes = dayEvents
    .filter((event) => event.busy && !event.allDay)
    .reduce((total, event) => total + minutesBetween(event.startsAt, event.endsAt), 0);

  return {
    day: toDayKey(day),
    events: dayEvents,
    freeSlots: findFreeSlots(dayEvents, day),
    conflicts: findConflicts(dayEvents),
    busyMinutes,
    nextEvent: dayEvents.find((event) => Date.parse(event.startsAt) >= now.getTime()) ?? null,
  };
}

/** Week grid: seven agendas starting on the configured first weekday. */
export function buildWeekAgenda(
  events: CalendarEvent[],
  weekStart: Date,
  now: Date = new Date(),
): DayAgenda[] {
  return Array.from({ length: 7 }, (_, offset) => {
    const day = new Date(weekStart);
    day.setDate(day.getDate() + offset);
    return buildDayAgenda(events, day, now);
  });
}

/** A calendar event that looks actionable enough to become a task. */
export function suggestsTask(event: CalendarEvent): boolean {
  if (event.allDay || !event.busy) return false;
  const title = event.title.toLocaleLowerCase();
  return ['todo', 'aufgabe', 'vorbereiten', 'prepare', 'review', 'deadline', 'abgabe'].some(
    (needle) => title.includes(needle),
  );
}

export function dayBounds(day: Date | string): { from: string; to: string } {
  return { from: startOfDay(day).toISOString(), to: endOfDay(day).toISOString() };
}
