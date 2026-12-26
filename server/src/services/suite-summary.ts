// The numbers this app shows on the JSP-IT Business Suite dashboard (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays } from './dates.ts';
import { SUITE_APP_NAMES } from './suite-apps.ts';

/** The app's id in the summary: its repository name. */
export const APP_ID = 'meeting-minutes';
/** The app's own name in each language. */
export const APP_NAMES = SUITE_APP_NAMES[APP_ID]!;

/** Upcoming meetings are counted this many days ahead. */
const UPCOMING_DAYS = 7;

export type Tone = 'neutral' | 'good' | 'warning' | 'danger';

export interface SummaryItem {
  id: string;
  label: string;
  value: number;
  tone: Tone;
  url: string;
}

const labels: Record<Lang, Record<'upcoming_meetings' | 'my_open_actions' | 'my_overdue_actions' | 'overdue_actions', string>> = {
  en: {
    upcoming_meetings: 'Meetings in the next 7 days',
    my_open_actions: 'My open action items',
    my_overdue_actions: 'My overdue action items',
    overdue_actions: 'Overdue action items',
  },
  fi: {
    upcoming_meetings: 'Kokoukset seuraavan 7 päivän aikana',
    my_open_actions: 'Omat avoimet toimenpiteet',
    my_overdue_actions: 'Omat myöhässä olevat toimenpiteet',
    overdue_actions: 'Myöhässä olevat toimenpiteet',
  },
};

/** Warning and danger only for a value that is not zero. */
const tone = (value: number, nonZero: Tone): Tone => (value === 0 ? 'neutral' : nonZero);

/**
 * Up to four counts with the same visibility as the app's own pages (every signed-in user sees all meetings and
 * action items). Each links to the meeting or action item list with the matching filter.
 */
export function suiteSummaryItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string): SummaryItem[] {
  const today = ctx.today();
  const c = ctx.meetings.suiteCounts(user.id, UPCOMING_DAYS);
  const l = labels[lang];
  const meetings = `${publicUrl}/meetings?status=planned&from=${today}&to=${addDays(today, UPCOMING_DAYS)}`;
  return [
    { id: 'upcoming_meetings', label: l.upcoming_meetings, value: c.upcoming, tone: 'neutral', url: meetings },
    { id: 'my_open_actions', label: l.my_open_actions, value: c.mine, tone: 'neutral', url: `${publicUrl}/actions?mine=1` },
    {
      id: 'my_overdue_actions',
      label: l.my_overdue_actions,
      value: c.mineOverdue,
      tone: tone(c.mineOverdue, 'warning'),
      url: `${publicUrl}/actions?status=overdue&mine=1`,
    },
    { id: 'overdue_actions', label: l.overdue_actions, value: c.overdue, tone: tone(c.overdue, 'danger'), url: `${publicUrl}/actions?status=overdue` },
  ];
}
