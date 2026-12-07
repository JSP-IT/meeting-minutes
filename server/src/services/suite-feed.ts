// The person's day in this app for the JSP Business Suite dashboard's "Today" feed (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, formatInZone, instantInZone, serverTimeZone, startOfDayInZone } from './dates.ts';
import type { Tone } from './suite-summary.ts';

/** At most this many items in an answer. */
export const MAX_FEED_ITEMS = 50;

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
}

/** The day of the feed: a calendar date and the IANA time zone that defines it. */
export interface FeedDay {
  date: string;
  tz: string;
}

const labels: Record<Lang, Record<'actionDue' | 'actionDone' | 'meeting', string>> = {
  en: {
    actionDue: 'Action item due: {title}',
    actionDone: 'Action item done: {title}',
    meeting: 'Meeting: {title}',
  },
  fi: {
    actionDue: 'Toimenpide erääntyy: {title}',
    actionDone: 'Toimenpide tehty: {title}',
    meeting: 'Kokous: {title}',
  },
};

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

/** Plain text of at most `max` characters, cut with an ellipsis. */
export const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * The person's meetings and action items on the day. Every user can open every meeting and action item in the app;
 * the feed keeps to what concerns the person:
 *
 * - agenda: meetings the person takes part in (timed, with the end when known; all day without a start time), and
 *   the person's own action items that are due on the date and not done (warning, all day);
 * - activity: action items marked done during the day, up to now, that are the person's own or come from a meeting
 *   the person takes part in (good).
 *
 * Meeting times are wall-clock times in the server's time zone; they are shown in the feed's time zone.
 */
export function suiteFeedItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, day: FeedDay): FeedItem[] {
  const l = labels[lang];
  const appTz = serverTimeZone();
  const start = startOfDayInZone(day.date, day.tz);
  const dayEnd = startOfDayInZone(addDays(day.date, 1), day.tz);
  const until = Math.max(start, Math.min(dayEnd, ctx.now().getTime() + 1));
  const { meetings, due, done } = ctx.meetings.feed(
    user,
    {
      date: day.date,
      // A meeting's own date can differ from the day's date in another time zone by one day either way.
      fromDate: addDays(day.date, -1),
      toDate: addDays(day.date, 1),
      from: new Date(start).toISOString(),
      to: new Date(until).toISOString(),
    },
    MAX_FEED_ITEMS * 3,
  );

  const ranked: { at: number; rank: number; item: FeedItem }[] = [];
  const allDay = formatInZone(start, day.tz);
  for (const m of meetings) {
    const url = `${publicUrl}/meetings/${m.id}`;
    const detail = m.location ? { detail: clip(m.location, 200) } : {};
    if (m.startTime === null) {
      if (m.meetingDate !== day.date) continue;
      ranked.push({ at: start, rank: 0, item: { id: `meeting:${m.id}`, kind: 'agenda', time: allDay, allDay: true, title: clip(m.title, 160), ...detail, tone: 'neutral', url } });
      continue;
    }
    const at = instantInZone(m.meetingDate, m.startTime, appTz);
    if (at < start || at >= dayEnd) continue;
    const end = m.endTime ? { end: formatInZone(instantInZone(m.meetingDate, m.endTime, appTz), day.tz) } : {};
    ranked.push({
      at,
      rank: 0,
      item: { id: `meeting:${m.id}`, kind: 'agenda', time: formatInZone(at, day.tz), ...end, allDay: false, title: clip(m.title, 160), ...detail, tone: 'neutral', url },
    });
  }
  for (const a of due) {
    ranked.push({
      at: start,
      rank: 1,
      item: {
        id: `action:${a.id}:due`,
        kind: 'agenda',
        time: allDay,
        allDay: true,
        title: clip(fill(l.actionDue, { title: a.title }), 160),
        detail: clip(fill(l.meeting, { title: a.meetingTitle }), 200),
        tone: 'warning',
        url: `${publicUrl}/meetings/${a.meetingId}?tab=actions`,
      },
    });
  }
  for (const a of done) {
    const at = Date.parse(a.completedAt!);
    ranked.push({
      at,
      rank: 2,
      item: {
        id: `action:${a.id}:done`,
        kind: 'activity',
        time: formatInZone(at, day.tz),
        allDay: false,
        title: clip(fill(l.actionDone, { title: a.title }), 160),
        detail: clip(fill(l.meeting, { title: a.meetingTitle }), 200),
        tone: 'good',
        url: `${publicUrl}/meetings/${a.meetingId}?tab=actions`,
      },
    });
  }
  return ranked
    .sort((a, b) => a.at - b.at || a.rank - b.rank)
    .slice(0, MAX_FEED_ITEMS)
    .map((r) => r.item);
}
