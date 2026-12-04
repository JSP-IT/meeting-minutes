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
