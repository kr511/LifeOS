/**
 * Time helpers.
 *
 * All day bucketing happens in *local* time — "how many calories did I eat
 * today" is a wall-clock question, not a UTC one. Storage stays ISO/UTC.
 */

export type DayKey = string; // YYYY-MM-DD

export function toDayKey(value: string | Date): DayKey {
  const date = typeof value === 'string' ? new Date(value) : value;
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function startOfDay(value: string | Date = new Date()): Date {
  const date = typeof value === 'string' ? new Date(value) : new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function endOfDay(value: string | Date = new Date()): Date {
  const date = startOfDay(value);
  date.setDate(date.getDate() + 1);
  date.setMilliseconds(-1);
  return date;
}

export function addDays(value: string | Date, days: number): Date {
  const date = typeof value === 'string' ? new Date(value) : new Date(value);
  date.setDate(date.getDate() + days);
  return date;
}

/** Monday-first by default, matching the German locale the app ships with. */
export function startOfWeek(value: string | Date = new Date(), weekStartsOn = 1): Date {
  const date = startOfDay(value);
  const diff = (date.getDay() - weekStartsOn + 7) % 7;
  date.setDate(date.getDate() - diff);
  return date;
}

export function startOfMonth(value: string | Date = new Date()): Date {
  const date = startOfDay(value);
  date.setDate(1);
  return date;
}

export interface DateRange {
  from: string;
  to: string;
}

export function dayRange(value: string | Date = new Date()): DateRange {
  return { from: startOfDay(value).toISOString(), to: endOfDay(value).toISOString() };
}

export function rangeOfDays(days: number, endingAt: string | Date = new Date()): DateRange {
  const end = endOfDay(endingAt);
  const start = startOfDay(addDays(end, -(days - 1)));
  return { from: start.toISOString(), to: end.toISOString() };
}

export function weekRange(value: string | Date = new Date(), weekStartsOn = 1): DateRange {
  const start = startOfWeek(value, weekStartsOn);
  return { from: start.toISOString(), to: endOfDay(addDays(start, 6)).toISOString() };
}

export function monthRange(value: string | Date = new Date()): DateRange {
  const start = startOfMonth(value);
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  end.setMilliseconds(-1);
  return { from: start.toISOString(), to: end.toISOString() };
}

export function isWithin(value: string, range: Partial<DateRange>): boolean {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return false;
  if (range.from && time < Date.parse(range.from)) return false;
  if (range.to && time > Date.parse(range.to)) return false;
  return true;
}

export function minutesBetween(a: string | Date, b: string | Date): number {
  const start = typeof a === 'string' ? Date.parse(a) : a.getTime();
  const end = typeof b === 'string' ? Date.parse(b) : b.getTime();
  return Math.round((end - start) / 60_000);
}

/** Enumerate day keys across a range, inclusive, for gap-free charts. */
export function eachDayKey(range: DateRange): DayKey[] {
  const keys: DayKey[] = [];
  let cursor = startOfDay(range.from);
  const end = startOfDay(range.to);
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 3660) {
    keys.push(toDayKey(cursor));
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return keys;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
