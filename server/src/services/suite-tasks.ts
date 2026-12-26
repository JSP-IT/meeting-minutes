// Action items as tasks in other JSP-IT Business Suite apps (SUITE_TASK_URLS), such as Business Checklists and
// Employee Onboarding: their targets (GET /api/suite/tasks/targets) and sending a task (POST /api/suite/tasks).
// Answers from the other apps are untrusted: their shape is checked, text is only ever shown escaped, and only
// http(s) URLs are linked.
import type { Db } from '../db/database.ts';
import { formatDate, type Lang } from '../export/labels.ts';
import type { ActionItem, MeetingService } from './meetings.ts';
import { suiteAppName } from './suite-apps.ts';
import { isHttpUrl, nameForUrl, type CallState, type SuiteCalls } from './suite-calls.ts';
import { APP_ID } from './suite-summary.ts';

/** Ids of apps and of targets, as the contract defines them. */
const APP_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const TARGET_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAX_TARGETS = 100;
const TITLE_MAX = 160;
const DETAIL_MAX = 2000;
const SOURCE_TITLE_MAX = 200;
/** At most this many task ids in one status request, as the contract allows. */
const STATUS_BATCH = 50;
/** Each task is asked about at most once in this time. */
const STATUS_INTERVAL_MS = 60_000;
/** At most this many action items in one status refresh. */
export const MAX_STATUS_ACTIONS = 500;

export interface TaskTarget {
  id: string;
  title: string;
  detail: string;
}

/** One configured app in the "Send as a task" dialog. `app` is null when the app did not tell its id. */
export interface TaskSource {
  app: string | null;
  name: string;
  state: Exclude<CallState, 'sign_in'>;
  targets: TaskTarget[];
}

export interface TargetsAnswer {
  /** The person must sign in again before any app can be asked. */
  signIn: boolean;
  sources: TaskSource[];
}

/** What sending an action item as a task gave. `not_found`: the target is gone in that app. */
export type SendState = CallState | 'not_found' | 'unknown_app';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Plain text of at most `max` characters without control characters other than tab and newline, else null. */
const plainText = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v) ? v.trim() : null;

/** Shortens text to `max` characters (code points), ending with an ellipsis when it was longer. */
export function shorten(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** Reads a targets answer; null when its shape is wrong. Targets of a wrong shape are left out. */
export function parseTargets(body: unknown, lang: Lang): { app: string; name: string; targets: TaskTarget[] } | null {
  if (!isRecord(body) || body.contract !== 1 || typeof body.app !== 'string' || !APP_ID_PATTERN.test(body.app)) return null;
  if (!Array.isArray(body.targets)) return null;
  // A suite app has this app's own name for it in the person's language, whatever name it answers with.
  const name = suiteAppName(body.app, lang, plainText(body.name, 100) ?? '');
  const targets: TaskTarget[] = [];
  const seen = new Set<string>();
  for (const t of body.targets.slice(0, MAX_TARGETS)) {
    if (!isRecord(t) || typeof t.id !== 'string' || !TARGET_ID_PATTERN.test(t.id) || seen.has(t.id)) continue;
    const title = plainText(t.title, 300);
    const detail = t.detail === undefined || t.detail === null ? '' : plainText(t.detail, 500);
    if (!title || detail === null) continue;
    seen.add(t.id);
    targets.push({ id: t.id, title, detail });
  }
  return { app: body.app, name, targets };
}

/** The created task in a task answer; null when its shape is wrong. A URL that is not http(s) is dropped. */
export function parseTask(body: unknown, app: string): { id: string; url: string } | null {
  if (!isRecord(body) || body.contract !== 1 || body.app !== app || !isRecord(body.task)) return null;
  const id = body.task.id;
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).length === 0 || String(id).length > 200) return null;
  return { id: String(id), url: isHttpUrl(body.task.url) ? body.task.url : '' };
}

export type TaskStatus = 'open' | 'done' | 'cancelled';

/** An RFC 3339 time with an offset. */
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Reads a task status answer (`GET /api/suite/tasks?ids=`); null when its shape is wrong. Tasks of a wrong shape are
 * left out. `doneAt` is kept only for a done task, as an ISO time in UTC.
 */
export function parseTaskStatuses(body: unknown, app: string): Map<string, { status: TaskStatus; doneAt: string | null }> | null {
  if (!isRecord(body) || body.contract !== 1 || body.app !== app || !Array.isArray(body.tasks)) return null;
  const tasks = new Map<string, { status: TaskStatus; doneAt: string | null }>();
  for (const t of body.tasks.slice(0, STATUS_BATCH)) {
    if (!isRecord(t) || typeof t.id !== 'string' || !TARGET_ID_PATTERN.test(t.id) || tasks.has(t.id)) continue;
    if (t.status !== 'open' && t.status !== 'done' && t.status !== 'cancelled') continue;
    const doneAt = t.status === 'done' && typeof t.doneAt === 'string' && RFC3339.test(t.doneAt) && !Number.isNaN(Date.parse(t.doneAt));
    tasks.set(t.id, { status: t.status, doneAt: doneAt ? new Date(t.doneAt as string).toISOString() : null });
  }
  return tasks;
}

/** The request body of POST /api/suite/tasks for an action item. */
export function taskRequest(action: ActionItem, assignee: string | null, lang: Lang, publicUrl: string, target: string) {
  const title = action.title.trim();
  const short = shorten(title, TITLE_MAX);
  const detail = [short === title ? '' : title, action.description.trim()].filter(Boolean).join('\n\n');
  return {
    target,
    title: short,
    detail: shorten(detail, DETAIL_MAX),
    due: action.dueDate,
    assignee,
    source: {
      app: APP_ID,
      title: shorten(`${action.meetingTitle} ${formatDate(action.meetingDate, lang)}`, SOURCE_TITLE_MAX),
      url: `${publicUrl}/meetings/${action.meetingId}`,
    },
  };
}

/**
 * How an action item or a meeting is told apart in an Idempotency-Key: `<id>-<random part>`. The number alone is not
 * enough, as SQLite gives the number of a deleted newest row to the next one. One sent before the random parts has none.
 */
export function sendRef(db: Db, table: 'action_items' | 'meetings', id: number): string {
  const row = db.prepare(`SELECT send_key AS sendKey FROM ${table} WHERE id = ?`).get(id) as { sendKey: string } | undefined;
  return row?.sendKey ? `${id}-${row.sendKey}` : String(id);
}

export class SuiteTasks {
  private readonly db: Db;
  private readonly meetings: MeetingService;
  private readonly calls: SuiteCalls;
  private readonly urls: string[];
  private readonly publicUrl: string;
  private readonly now: () => Date;
  /** Which configured URL answered as which app, and the app's name, learned from the targets answers. */
  private readonly appUrls = new Map<string, string>();
  private readonly names = new Map<string, string>();

  constructor(deps: { db: Db; meetings: MeetingService; calls: SuiteCalls; urls: string[]; publicUrl: string; now: () => Date }) {
    this.db = deps.db;
    this.now = deps.now;
    this.meetings = deps.meetings;
    this.calls = deps.calls;
    this.urls = deps.urls;
    this.publicUrl = deps.publicUrl;
  }

  /** Asks every configured app, in parallel, where the person can send a task. One app failing hides nothing else. */
  async targets(accessToken: string, lang: Lang, log?: Parameters<SuiteCalls['call']>[2]): Promise<TargetsAnswer> {
    const answers = await Promise.all(
      this.urls.map(async (base): Promise<TaskSource & { signIn?: true }> => {
        const res = await this.calls.call(`${base}/api/suite/tasks/targets`, { method: 'GET', accessToken, lang }, log);
        const fallback = { app: null, name: nameForUrl(base, lang), targets: [] };
        if (res.state === 'sign_in') return { ...fallback, state: 'unavailable', signIn: true };
        if (res.state !== 'ok') return { ...fallback, state: res.state };
        const parsed = parseTargets(res.body, lang);
        if (!parsed) {
          log?.warn({ url: base }, 'JSP-IT Business Suite app sent targets of the wrong shape');
          return { ...fallback, state: 'unavailable' };
        }
        // The first URL that answers as an app is that app; another URL that claims to be it is left out.
        const known = this.appUrls.get(parsed.app);
        if (known && known !== base) {
          log?.warn({ url: base, app: parsed.app }, 'two SUITE_TASK_URLS answer as the same app');
          return { ...fallback, state: 'unsupported' };
        }
        this.appUrls.set(parsed.app, base);
        this.names.set(parsed.app, parsed.name);
        return { ...parsed, state: 'ok' };
      }),
    );
    return {
      signIn: answers.some((a) => a.signIn),
      sources: answers.filter((a) => !a.signIn).map(({ app, name, state, targets }) => ({ app, name, state, targets })),
    };
  }

  /** The email of the action item's responsible person: the linked user's, or a participant's with the same name. */
  assigneeEmail(action: ActionItem): string | null {
    if (action.assigneeUserId !== null) {
      const u = this.db.prepare('SELECT email FROM users WHERE id = ?').get(action.assigneeUserId) as { email: string } | undefined;
      return u?.email || null;
    }
    const name = action.assigneeName.trim();
    if (!name) return null;
    const p = this.db
      .prepare(
        `SELECT email FROM participants WHERE meeting_id = ? AND email <> '' AND name = ? COLLATE NOCASE ORDER BY position, id LIMIT 1`,
      )
      .get(action.meetingId, name) as { email: string } | undefined;
    return p?.email || null;
  }

  /**
   * Sends the action item `actionId` as a task to the app `app`, target `target`, and records it on the action item.
   * The idempotency key makes sending again to the same app return the task created the first time.
   */
  async send(
    actionId: number,
    app: string,
    target: string,
    user: { id: number },
    accessToken: string,
    lang: Lang,
    log?: Parameters<SuiteCalls['call']>[2],
  ): Promise<{ state: SendState; action?: ActionItem; appName?: string }> {
    const action = this.meetings.getAction(actionId);
    if (!this.appUrls.has(app)) await this.targets(accessToken, lang, log);
    const base = this.appUrls.get(app);
    if (!base) return { state: 'unknown_app' };
    const res = await this.calls.call(
      `${base}/api/suite/tasks`,
      {
        method: 'POST',
        accessToken,
        lang,
        body: taskRequest(action, this.assigneeEmail(action), lang, this.publicUrl, target),
        headers: { 'Idempotency-Key': `${APP_ID}:action:${sendRef(this.db, 'action_items', action.id)}:${app}` },
      },
      log,
    );
    // For a task, 404 means that the target is gone (the targets answer showed that the endpoint is there).
    if (res.status === 404) return { state: 'not_found' };
    if (res.state !== 'ok') return { state: res.state };
    const task = parseTask(res.body, app);
    if (!task) {
      log?.warn({ url: base }, 'JSP-IT Business Suite app sent a task answer of the wrong shape');
      return { state: 'unavailable' };
    }
    // The same task again (a repeated key) keeps the time and person of the first sending; a new task there (the old
    // one was deleted) replaces the record. getAction answers 404 if the action item was deleted meanwhile.
    this.meetings.getAction(action.id);
    this.db
      .prepare(
        `INSERT INTO action_item_tasks (action_item_id, app, app_name, task_id, task_url, sent_at, sent_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (action_item_id, app) DO UPDATE SET app_name = excluded.app_name, task_id = excluded.task_id,
           task_url = excluded.task_url,
           sent_at = CASE WHEN task_id = excluded.task_id THEN sent_at ELSE excluded.sent_at END,
           sent_by = CASE WHEN task_id = excluded.task_id THEN sent_by ELSE excluded.sent_by END,
           task_status = CASE WHEN task_id = excluded.task_id THEN task_status ELSE '' END,
           task_done_at = CASE WHEN task_id = excluded.task_id THEN task_done_at ELSE NULL END,
           status_checked_at = CASE WHEN task_id = excluded.task_id THEN status_checked_at ELSE NULL END,
           done_applied = CASE WHEN task_id = excluded.task_id THEN done_applied ELSE 0 END`,
      )
      .run(action.id, app, suiteAppName(app, 'en', this.names.get(app)), task.id, task.url, this.now().toISOString(), user.id);
    return { state: 'ok', action: this.meetings.getAction(action.id), appName: suiteAppName(app, lang, this.names.get(app)) };
  }

  /**
   * Asks the apps how the tasks of the action items `actionIds` are doing (`GET /api/suite/tasks?ids=`), with the
   * person's token, and records it. Only tasks that are not yet done or cancelled and were not asked about in the
   * last minute are asked about, in batches of 50 per app, the apps in parallel. A task that is done marks its action
   * item done, once (with the time it was done there): a person who opens the action item again keeps it open.
   * A task the app no longer shows keeps what was known. Never throws for the other apps. `changed` counts the
   * action items whose task status or own status changed; `signIn` tells that an app did not accept the token.
   */
  async refreshStatus(
    actionIds: number[],
    accessToken: string,
    lang: Lang,
    log?: Parameters<SuiteCalls['call']>[2],
  ): Promise<{ signIn: boolean; changed: number }> {
    const now = this.now();
    const due = this.db
      .prepare(
        `SELECT action_item_id AS actionId, app, task_id AS taskId, task_status AS status, task_done_at AS doneAt
           FROM action_item_tasks
          WHERE action_item_id IN (SELECT value FROM json_each(?))
            AND task_status NOT IN ('done', 'cancelled')
            AND (status_checked_at IS NULL OR status_checked_at <= ?)
          ORDER BY action_item_id, app`,
      )
      .all(JSON.stringify(actionIds.slice(0, MAX_STATUS_ACTIONS)), new Date(now.getTime() - STATUS_INTERVAL_MS).toISOString()) as unknown as {
      actionId: number;
      app: string;
      taskId: string;
      status: TaskStatus | '';
      doneAt: string | null;
    }[];
    const rows = due.filter((r) => TARGET_ID_PATTERN.test(r.taskId));
    if (rows.length === 0) return { signIn: false, changed: 0 };
    // The apps' addresses are learned from their targets answers (as when sending).
    if (rows.some((r) => !this.appUrls.has(r.app))) await this.targets(accessToken, lang, log);

    const byApp = new Map<string, typeof rows>();
    for (const r of rows) byApp.set(r.app, [...(byApp.get(r.app) ?? []), r]);
    const checked = this.db.prepare('UPDATE action_item_tasks SET status_checked_at = ? WHERE action_item_id = ? AND app = ?');
    const record = this.db.prepare(
      'UPDATE action_item_tasks SET task_status = ?, task_done_at = ? WHERE action_item_id = ? AND app = ? AND task_id = ?',
    );
    let signIn = false;
    const changed = new Set<number>();
    await Promise.all(
      [...byApp].map(async ([app, list]) => {
        const base = this.appUrls.get(app);
        if (!base) return;
        for (let i = 0; i < list.length; i += STATUS_BATCH) {
          const batch = list.slice(i, i + STATUS_BATCH);
          const ids = [...new Set(batch.map((r) => r.taskId))];
          const res = await this.calls.call(`${base}/api/suite/tasks?${new URLSearchParams({ ids: ids.join(',') }).toString()}`, { method: 'GET', accessToken, lang }, log);
          if (res.state === 'sign_in') signIn = true;
          // Whatever the answer, each task waits a minute before it is asked about again.
          const at = this.now().toISOString();
          for (const r of batch) checked.run(at, r.actionId, app);
          if (res.state !== 'ok') continue;
          const tasks = parseTaskStatuses(res.body, app);
          if (!tasks) {
            log?.warn({ url: base }, 'JSP-IT Business Suite app sent a task status answer of the wrong shape');
            continue;
          }
          for (const r of batch) {
            const task = tasks.get(r.taskId);
            if (!task) continue;
            if (task.status !== r.status || task.doneAt !== r.doneAt) {
              record.run(task.status, task.doneAt, r.actionId, app, r.taskId);
              changed.add(r.actionId);
            }
            if (task.status === 'done' && this.applyDone(r.actionId, app, task.doneAt)) changed.add(r.actionId);
          }
        }
      }),
    );
    return { signIn, changed: changed.size };
  }

  /** A done task marks its action item done, once. Returns whether the action item changed. */
  private applyDone(actionId: number, app: string, doneAt: string | null): boolean {
    const first = this.db
      .prepare('UPDATE action_item_tasks SET done_applied = 1 WHERE action_item_id = ? AND app = ? AND done_applied = 0')
      .run(actionId, app);
    if (first.changes === 0) return false;
    const now = this.now().toISOString();
    const completedAt = doneAt && doneAt < now ? doneAt : now;
    return this.meetings.completeFromTask(actionId, completedAt);
  }
}
