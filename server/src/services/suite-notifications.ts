// The person's notifications for the JSP-IT Business Suite dashboard's bell and notification panel (integration
// contract version 1, "Notifications endpoint"). Only what the person must do or know, from data the app keeps.
import type { SessionUser } from '../auth/sessions.ts';
import { formatDate, type Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, formatInZone, localDate, serverTimeZone, startOfDayInZone } from './dates.ts';
import { suiteAppName } from './suite-apps.ts';
import { clip } from './suite-feed.ts';

/** At most this many notifications in an answer, the newest. */
export const MAX_NOTIFICATIONS = 100;
/** Without `since`: this many days back. */
export const NOTIFICATION_DAYS = 30;
/** An open action item is "due soon" from this many days before its due date. */
export const DUE_SOON_DAYS = 3;

export type NotificationKind = 'action_item_due' | 'action_item_overdue' | 'sent_task_done';

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  severity: 'info' | 'warning' | 'danger';
  title: string;
  detail?: string;
  time: string;
  url: string;
}

const ID_PATTERN = /^[a-z0-9_.:-]{1,80}$/;

const labels: Record<Lang, Record<NotificationKind, string> & Record<'due' | 'overdue' | 'done' | 'meeting', string>> = {
  en: {
    action_item_due: `Your action items due within ${DUE_SOON_DAYS} days`,
    action_item_overdue: 'Your overdue action items',
    sent_task_done: 'Tasks you sent that were done in another app',
    due: 'Action item due {date}: {title}',
    overdue: 'Action item overdue since {date}: {title}',
    done: 'Task done in {app}: {title}',
    meeting: 'Meeting: {title}',
  },
  fi: {
    action_item_due: `Omat toimenpiteet, jotka erääntyvät ${DUE_SOON_DAYS} päivän sisällä`,
    action_item_overdue: 'Omat myöhässä olevat toimenpiteet',
    sent_task_done: 'Lähettämäsi tehtävät, jotka on tehty toisessa sovelluksessa',
    due: 'Toimenpide erääntyy {date}: {title}',
    overdue: 'Toimenpide myöhässä, määräpäivä {date}: {title}',
    done: 'Tehtävä tehty sovelluksessa {app}: {title}',
    meeting: 'Kokous: {title}',
  },
};

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

/**
 * The kinds the app can send to the person: their own action items that are due soon or late (every role can be
 * responsible for one), and, for those who can send action items as tasks (editors and administrators, with the
 * feature on), tasks done in another app.
 */
export function notificationKinds(ctx: AppContext, user: SessionUser, lang: Lang): { id: NotificationKind; label: string }[] {
  const kinds: NotificationKind[] = ['action_item_due', 'action_item_overdue'];
  if (ctx.suiteTasks && user.role !== 'viewer') kinds.push('sent_task_done');
  return kinds.map((id) => ({ id, label: labels[lang][id] }));
}

/**
 * The person's notifications from `since` (epoch milliseconds) to now, newest first, at most MAX_NOTIFICATIONS:
 *
 * - `action_item_due:<id>` (warning): the person's open action item is due within DUE_SOON_DAYS days, from the start
 *   of the day it became due soon (or the day it was made, if later) in the app's time zone;
 * - `action_item_overdue:<id>` (danger): the person's open action item is past its due date, from the start of the
 *   day after the due date;
 * - `sent_task_done:<id>:<app>` (info): a task the person sent from an action item that someone else is responsible
 *   for was done in the other app, at the time that app gave.
 *
 * A changed due date gives the item a later time, so it is new again.
 */
export function suiteNotifications(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, since: number): NotificationItem[] {
  const l = labels[lang];
  const tz = serverTimeZone();
  const now = ctx.now().getTime();
  const today = ctx.today();
  const sinceDay = localDate(new Date(since));
  const kinds = new Set(notificationKinds(ctx, user, lang).map((k) => k.id));
  const { due, sentDone } = ctx.meetings.suiteNotifications(
    user.id,
    // An overdue item's time is the day after its due date, so one day before `since` can still count.
    { dueFrom: addDays(sinceDay, -1), dueTo: addDays(today, DUE_SOON_DAYS), doneFrom: new Date(since).toISOString(), doneTo: new Date(now).toISOString() },
    MAX_NOTIFICATIONS * 2,
  );

  const ranked: { at: number; item: NotificationItem }[] = [];
  const meeting = (title: string) => clip(fill(l.meeting, { title }), 200);
  for (const a of due) {
    const date = a.dueDate!;
    const url = `${publicUrl}/meetings/${a.meetingId}?tab=actions`;
    const values = { date: formatDate(date, lang), title: a.title };
    if (date < today) {
      ranked.push({
        at: startOfDayInZone(addDays(date, 1), tz),
        item: { id: `action_item_overdue:${a.id}`, kind: 'action_item_overdue', severity: 'danger', title: clip(fill(l.overdue, values), 160), detail: meeting(a.meetingTitle), time: '', url },
      });
    } else {
      const made = localDate(new Date(a.createdAt));
      const from = addDays(date, -DUE_SOON_DAYS);
      ranked.push({
        at: startOfDayInZone(made > from ? made : from, tz),
        item: { id: `action_item_due:${a.id}`, kind: 'action_item_due', severity: 'warning', title: clip(fill(l.due, values), 160), detail: meeting(a.meetingTitle), time: '', url },
      });
    }
  }
  if (kinds.has('sent_task_done')) {
    for (const t of sentDone) {
      ranked.push({
        at: Date.parse(t.doneAt),
        item: {
          id: `sent_task_done:${t.id}:${t.app}`,
          kind: 'sent_task_done',
          severity: 'info',
          title: clip(fill(l.done, { app: suiteAppName(t.app, lang, t.appName), title: t.title }), 160),
          detail: meeting(t.meetingTitle),
          time: '',
          url: `${publicUrl}/meetings/${t.meetingId}?tab=actions`,
        },
      });
    }
  }
  return ranked
    .filter((r) => Number.isFinite(r.at) && r.at >= since && r.at <= now && ID_PATTERN.test(r.item.id))
    .sort((a, b) => b.at - a.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0))
    .slice(0, MAX_NOTIFICATIONS)
    .map((r) => ({ ...r.item, time: formatInZone(r.at, tz) }));
}
