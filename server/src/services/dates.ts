/** Local calendar date (server time zone, set with TZ) as YYYY-MM-DD. */
export function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Adds days to a YYYY-MM-DD date, calendar-correct across month and year ends. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type ActionState = 'open' | 'in_progress' | 'done' | 'overdue';

/**
 * Effective state of an action item. An unfinished item whose due date is before today is overdue;
 * an item due today is not yet overdue.
 */
export function actionState(status: 'open' | 'in_progress' | 'done', dueDate: string | null, today: string): ActionState {
  if (status === 'done') return 'done';
  if (dueDate !== null && dueDate < today) return 'overdue';
  return status;
}

// Instants in a time zone, for the JSP-IT Business Suite feed. The rest of the app works with calendar dates in the
// server time zone (TZ), and meeting times are wall-clock times in it; the feed's caller names the zone that
// defines its day.

/** The server's own time zone (TZ), which decides what "today" is in the app. */
export function serverTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Whether the runtime knows the IANA time zone, e.g. Europe/Helsinki or UTC. Offsets such as +02:00 are not names. */
export function isTimeZone(tz: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** Calendar date and wall-clock time of an instant in a time zone. */
function zoned(ms: number, tz: string) {
  let f = zoneFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    // Names differ in case and aliases; keep the cache small whatever callers send.
    if (zoneFormats.size >= 100) zoneFormats.clear();
    zoneFormats.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return { year: p.year!, month: p.month!, day: p.day!, hour: p.hour!, minute: p.minute!, second: p.second! };
}

/** The calendar date (YYYY-MM-DD) and wall-clock time (HH:MM) of an instant in a time zone. */
export function wallClockInZone(ms: number, tz: string): { date: string; time: string } {
  const z = zoned(ms, tz);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${String(z.year).padStart(4, '0')}-${pad(z.month)}-${pad(z.day)}`, time: `${pad(z.hour)}:${pad(z.minute)}` };
}

/** Days from one YYYY-MM-DD date to another (negative when `to` is before `from`). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The zone's offset from UTC at an instant, in whole minutes. */
function offsetMinutes(ms: number, tz: string): number {
  const z = zoned(ms, tz);
  const wall = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / 60_000);
}

/**
 * The instant of a wall-clock time (HH:MM) on a date in a time zone. A time the clocks skip is moved forward by the
 * gap (so a day whose midnight is skipped starts at the first moment after it); a time that occurs twice is the later.
 */
export function instantInZone(date: string, time: string, tz: string): number {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - offsetMinutes(wall, tz) * 60_000;
  const second = wall - offsetMinutes(first, tz) * 60_000;
  const wallOf = (ms: number) => ms + offsetMinutes(ms, tz) * 60_000;
  if (wallOf(second) === wall) return second;
  if (wallOf(first) === wall) return first;
  return Math.max(first, second);
}

/** The instant a day starts in a time zone. */
export function startOfDayInZone(date: string, tz: string): number {
  return instantInZone(date, '00:00', tz);
}

/** An instant as RFC 3339 with the zone's offset, to the second, e.g. 2026-12-07T10:00:00+02:00. */
export function formatInZone(ms: number, tz: string): string {
  const z = zoned(ms, tz);
  const off = offsetMinutes(ms, tz);
  const abs = Math.abs(off);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${String(z.year).padStart(4, '0')}-${pad(z.month)}-${pad(z.day)}T${pad(z.hour)}:${pad(z.minute)}:${pad(z.second)}` +
    `${off < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}
