// The person's day in this app for the JSP-IT Business Suite dashboard's "Today" feed, and their agenda over a range of
// days (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, formatInZone, instantInZone, serverTimeZone, startOfDayInZone, wallClockInZone } from './dates.ts';
import type { Tone } from './suite-summary.ts';

/** At most this many items in a feed answer. */
export const MAX_FEED_ITEMS = 50;
/** At most this many items in an agenda answer. */
export const MAX_AGENDA_ITEMS = 500;

export interface FeedItem {
  id: string;
  kind: 'agenda' | 'activity';
  time: string;
  allDay: boolean;
  end?: string;
  title: string;
  detail?: string;
  tone: Tone;
  url: string;
  /** The person's own: a meeting they take part in, or an action item they are responsible for. */
  mine: boolean;
}

/** The day of the feed: a calendar date and the IANA time zone that defines it. */
export interface FeedDay {
  date: string;
  tz: string;
}

const labels: Record<Lang, Record<'actionDue' | 'actionOverdue' | 'actionDone' | 'meeting' | 'responsible', string>> = {
  en: {
    actionDue: 'Action item due: {title}',
    actionOverdue: 'Action item overdue: {title}',
    actionDone: 'Action item done: {title}',
    meeting: 'Meeting: {title}',
    responsible: 'Responsible: {name}',
  },
  fi: {
    actionDue: 'Toimenpide erääntyy: {title}',
    actionOverdue: 'Toimenpide myöhässä: {title}',
    actionDone: 'Toimenpide tehty: {title}',
    meeting: 'Kokous: {title}',
    responsible: 'Vastuuhenkilö: {name}',
  },
};

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

/** Plain text of at most `max` characters, cut with an ellipsis. */
export const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** An item with the instant it is sorted by, and its rank among items at the same instant. */
interface Ranked {
  at: number;
  rank: number;
  item: FeedItem;
}

/**
 * The agenda items of the days from `from` to `to` (inclusive) in the zone `tz`, unsorted, shared by the feed and the
 * agenda so that both give the same item the same id:
 *
 * - meetings the person takes part in, neither archived nor cancelled (timed, with the end when known; all day on their
 *   date without a start time), `meeting:<id>`;
 * - the person's own action items that are not done and are due on one of the days (danger when overdue, otherwise
 *   warning, all day), `action:<id>:due`.
 *
 * With `all` also the planned meetings and the action items of others, which every user sees in the app, so that the
 * items agree with the numbers of the summary.
 *
 * Meeting times are wall-clock times in the server's time zone; they are given in `tz`. `limit` caps what is read of
 * each kind.
 */
function agendaEntries(
  ctx: AppContext,
  user: SessionUser,
  lang: Lang,
  publicUrl: string,
  range: { from: string; to: string; tz: string },
  limit: number,
  all: boolean,
): Ranked[] {
  const l = labels[lang];
  const appTz = serverTimeZone();
  const today = wallClockInZone(ctx.now().getTime(), range.tz).date;
  const start = startOfDayInZone(range.from, range.tz);
  const end = startOfDayInZone(addDays(range.to, 1), range.tz);
  const { meetings, due } = ctx.meetings.suiteAgenda(
    user,
    // A meeting's own date can differ from a day's date in another time zone by one day either way.
    { fromDate: addDays(range.from, -1), toDate: addDays(range.to, 1), dueFrom: range.from, dueTo: range.to },
    limit,
    all,
  );

  const ranked: Ranked[] = [];
  for (const m of meetings) {
    const url = `${publicUrl}/meetings/${m.id}`;
    const mine = m.mine === 1;
    const detail = m.location ? { detail: clip(m.location, 200) } : {};
    if (m.startTime === null) {
      if (m.meetingDate < range.from || m.meetingDate > range.to) continue;
      const at = startOfDayInZone(m.meetingDate, range.tz);
      const item: FeedItem = { id: `meeting:${m.id}`, kind: 'agenda', time: formatInZone(at, range.tz), allDay: true, title: clip(m.title, 160), ...detail, tone: 'neutral', url, mine };
      ranked.push({ at, rank: 0, item });
      continue;
    }
    const at = instantInZone(m.meetingDate, m.startTime, appTz);
    if (at < start || at >= end) continue;
    const until = m.endTime ? { end: formatInZone(instantInZone(m.meetingDate, m.endTime, appTz), range.tz) } : {};
    ranked.push({
      at,
      rank: 0,
      item: { id: `meeting:${m.id}`, kind: 'agenda', time: formatInZone(at, range.tz), ...until, allDay: false, title: clip(m.title, 160), ...detail, tone: 'neutral', url, mine },
    });
  }
  for (const a of due) {
    const at = startOfDayInZone(a.dueDate!, range.tz);
    const mine = a.assigneeUserId === user.id;
    const overdue = a.dueDate! < today;
    const who = mine || !a.assigneeName ? '' : `. ${fill(l.responsible, { name: a.assigneeName })}`;
    ranked.push({
      at,
      rank: mine ? 1 : 2,
      item: {
        id: `action:${a.id}:due`,
        kind: 'agenda',
        time: formatInZone(at, range.tz),
        allDay: true,
        // An overdue title only with `all`: calendars keep the title that an event has had.
        title: clip(fill(all && overdue ? l.actionOverdue : l.actionDue, { title: a.title }), 160),
        detail: clip(`${fill(l.meeting, { title: a.meetingTitle })}${who}`, 200),
        tone: overdue ? 'danger' : 'warning',
        url: `${publicUrl}/meetings/${a.meetingId}?tab=actions`,
        mine,
      },
    });
  }
  return ranked;
}

/**
 * The meetings and action items on the day:
 *
 * - agenda: as in the agenda with `all` (see agendaEntries) for the one day;
 * - activity: action items marked done during the day, up to now, that are the person's own or come from a meeting
 *   the person takes part in (good).
 */
export function suiteFeedItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, day: FeedDay): FeedItem[] {
  const l = labels[lang];
  const start = startOfDayInZone(day.date, day.tz);
  const dayEnd = startOfDayInZone(addDays(day.date, 1), day.tz);
  const until = Math.max(start, Math.min(dayEnd, ctx.now().getTime() + 1));
  const ranked = agendaEntries(ctx, user, lang, publicUrl, { from: day.date, to: day.date, tz: day.tz }, MAX_AGENDA_ITEMS, true);
  const done = ctx.meetings.suiteDone(user, { from: new Date(start).toISOString(), to: new Date(until).toISOString() }, MAX_FEED_ITEMS * 3);
  for (const a of done) {
    const at = Date.parse(a.completedAt!);
    ranked.push({
      at,
      rank: 3,
      item: {
        id: `action:${a.id}:done`,
        kind: 'activity',
        time: formatInZone(at, day.tz),
        allDay: false,
        title: clip(fill(l.actionDone, { title: a.title }), 160),
        detail: clip(fill(l.meeting, { title: a.meetingTitle }), 200),
        tone: 'good',
        url: `${publicUrl}/meetings/${a.meetingId}?tab=actions`,
        mine: a.assigneeUserId === user.id,
      },
    });
  }
  return ranked
    .sort((a, b) => a.at - b.at || a.rank - b.rank)
    .slice(0, MAX_FEED_ITEMS)
    .map((r) => r.item);
}

/** The days of the agenda: from `from` to `to` (inclusive), calendar dates in the IANA time zone `tz`. */
export interface AgendaRange {
  from: string;
  to: string;
  tz: string;
}

/**
 * The person's agenda items on the days of the range, as in the feed (the same items and ids for each day), at most
 * MAX_AGENDA_ITEMS, sorted by time and then id. Meetings happen once, so there is nothing recurring to expand. Without
 * `all` only what concerns the person, the first ones; with `all` what the app's numbers count, the nearest to now.
 */
export function suiteAgendaItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, range: AgendaRange, all: boolean): FeedItem[] {
  const byTime = (a: Ranked, b: Ranked) => a.at - b.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0);
  const now = ctx.now().getTime();
  return agendaEntries(ctx, user, lang, publicUrl, range, MAX_AGENDA_ITEMS * 10, all)
    .sort((a, b) => (all ? Math.abs(a.at - now) - Math.abs(b.at - now) : 0) || byTime(a, b))
    .slice(0, MAX_AGENDA_ITEMS)
    .sort(byTime)
    .map((r) => r.item);
}
