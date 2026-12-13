// The JSP-IT Business Suite notifications endpoint: the person's own action items that are due soon or late, and tasks
// they sent that were done in another app. Signed bearer tokens from a fake provider; no network access.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, makeApp, setupAdmin, userClient, type Client, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(extra: Record<string, string> = {}): Partial<Config> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL, ...extra });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin, suiteUrl: c.suiteUrl, suiteTaskUrls: c.suiteTaskUrls };
}

type Item = { id: string; kind: string; severity: string; title: string; detail?: string; time: string; url: string };
type Answer = { contract: number; app: string; kinds: { id: string; label: string }[]; items: Item[] };

const notifications = (t: TestApp, token?: string, query = '', lang?: string) =>
  t.app.inject({
    method: 'GET',
    url: `/api/suite/notifications${query}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
  });

const editorToken = () => provider.sign(person('sub-e', 'editor@example.com', CLIENT_ID, 'editor'));

/** Creates an action item at the clock's time; returns its id. */
async function action(t: TestApp, c: Client, meetingId: number, at: string, body: Record<string, unknown>): Promise<number> {
  t.clock.now = new Date(at);
  const res = await c.post(`/api/meetings/${meetingId}/actions`, { title: 'Action', ...body });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: number }).id;
}

/** Records that the action item was sent as a task to `app` by `sentBy`, and that it is done there at `doneAt`. */
function sentTask(t: TestApp, actionId: number, sentBy: number, doneAt: string | null, app = 'business-checklists') {
  t.db
    .prepare(
      `INSERT INTO action_item_tasks (action_item_id, app, app_name, task_id, task_url, sent_at, sent_by, task_status, task_done_at)
       VALUES (?, ?, ?, ?, '', '2026-06-01T08:00:00.000Z', ?, ?, ?)`,
    )
    .run(actionId, app, 'Business Checklists', `checklist-${actionId}`, sentBy, doneAt ? 'done' : 'open', doneAt);
}

describe('suite notifications', () => {
  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await notifications(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and since', async () => {
    const t = await makeApp(new Date('2026-06-10T09:00:00'), ssoConfig());
    const admin = await setupAdmin(t.app);
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');

    const noToken = await notifications(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');
    const invalid = await notifications(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')));
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token"/);
    expect((await notifications(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);
    const viewerToken = await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer'));
    expect((await notifications(t, viewerToken)).statusCode).toBe(200);
    await admin.patch(`/api/users/${viewer.userId}`, { disabled: true });
    expect((await notifications(t, viewerToken)).statusCode).toBe(403);

    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    for (const since of ['yesterday', '2026-06-01', '2026-06-01T08:00:00', '2026-02-30T08:00:00Z', '2026-06-01T25:00:00Z', '2026-06-01T08:00:00+0200', '']) {
      const res = await notifications(t, token, `?since=${encodeURIComponent(since)}`);
      expect(res.statusCode, since).toBe(400);
      expect(res.json().error, since).toBe('validation');
    }
    for (const since of ['2026-06-01T08:00:00Z', '2026-06-01t08:00:00.123z', '2026-06-01T08:00:00+02:00', '2026-06-01T08:00:00-05:30']) {
      expect((await notifications(t, token, `?since=${encodeURIComponent(since)}`)).statusCode, since).toBe(200);
    }
    // A "+" that was not percent-encoded arrives as a space.
    expect((await notifications(t, token, '?since=2026-06-01T08:00:00+02:00')).statusCode).toBe(200);
    const ok = await notifications(t, token);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toEqual({
      contract: 1,
      app: 'meeting-minutes',
      kinds: [
        { id: 'action_item_due', label: 'Your action items due within 3 days' },
        { id: 'action_item_overdue', label: 'Your overdue action items' },
      ],
      items: [],
    });
  });

  it('lists only the person’s own notifications, newest first, with stable ids, in both languages', async () => {
    // The clock moves over days: the test's sessions last long enough.
    const made = '2026-06-05T10:00:00';
    const long = { sessionIdleMinutes: 43_200, sessionMaxHours: 2_160 };
    const t = await makeApp(new Date(made), { ...ssoConfig({ SUITE_TASK_URLS: 'http://business-checklists.invalid' }), ...long });
    const admin = await setupAdmin(t.app);
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const m = (await admin.post('/api/meetings', { title: 'Weekly team meeting', meetingDate: '2026-06-01' })).json() as { id: number };

    const soon = await action(t, admin, m.id, made, { title: 'Send the offer', assigneeUserId: editor.userId, dueDate: '2026-06-12' });
    await action(t, admin, m.id, made, { title: 'Later', assigneeUserId: editor.userId, dueDate: '2026-06-20' });
    const late = await action(t, admin, m.id, made, { title: 'Call the bank', assigneeUserId: editor.userId, dueDate: '2026-06-05' });
    await action(t, admin, m.id, made, { title: 'Someone else’s', assigneeUserId: viewer.userId, dueDate: '2026-06-11' });
    await action(t, admin, m.id, made, { title: 'Done already', assigneeUserId: editor.userId, dueDate: '2026-06-08', status: 'done' });
    await action(t, admin, m.id, made, { title: 'Long ago', assigneeUserId: editor.userId, dueDate: '2026-04-01' });
    await action(t, admin, m.id, made, { title: 'No due date', assigneeUserId: editor.userId });
    // Made today and due today: due soon from today, not from before it was made.
    const today = await action(t, admin, m.id, '2026-06-10T08:00:00', { title: 'Book the room', assigneeUserId: editor.userId, dueDate: '2026-06-10' });
    // Tasks the editor sent: done in the other app for someone else's action item (shown), for their own (the editor
    // did it), sent by someone else, not done, and stamped in the future.
    const forViewer = await action(t, admin, m.id, made, { title: 'Order the inventory list', assigneeUserId: viewer.userId });
    const forSelf = await action(t, admin, m.id, made, { title: 'Own task', assigneeUserId: editor.userId });
    const byAdmin = await action(t, admin, m.id, made, { title: 'Admin’s task', assigneeUserId: viewer.userId });
    const open = await action(t, admin, m.id, made, { title: 'Still open', assigneeName: 'Guest' });
    const future = await action(t, admin, m.id, made, { title: 'Future', assigneeName: 'Guest' });
    const adminId = (t.db.prepare("SELECT id FROM users WHERE email = 'admin@example.com'").get() as { id: number }).id;
    sentTask(t, forViewer, editor.userId, '2026-06-09T12:00:00.000Z');
    sentTask(t, forSelf, editor.userId, '2026-06-09T13:00:00.000Z');
    sentTask(t, byAdmin, adminId, '2026-06-09T14:00:00.000Z');
    sentTask(t, open, editor.userId, null);
    sentTask(t, future, editor.userId, '2026-06-11T12:00:00.000Z');
    t.clock.now = new Date('2026-06-10T09:00:00');

    const token = await editorToken();
    const res = await notifications(t, token, '', 'en');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Answer;
    expect(body.kinds).toEqual([
      { id: 'action_item_due', label: 'Your action items due within 3 days' },
      { id: 'action_item_overdue', label: 'Your overdue action items' },
      { id: 'sent_task_done', label: 'Tasks you sent that were done in another app' },
    ]);
    const url = `${PUBLIC_URL}/meetings/${m.id}?tab=actions`;
    expect(body.items).toEqual([
      { id: `action_item_due:${today}`, kind: 'action_item_due', severity: 'warning', title: 'Action item due 10 Jun 2026: Book the room', detail: 'Meeting: Weekly team meeting', time: '2026-06-10T00:00:00+03:00', url },
      {
        id: `sent_task_done:${forViewer}:business-checklists`,
        kind: 'sent_task_done',
        severity: 'info',
        title: 'Task done in Business Checklists: Order the inventory list',
        detail: 'Meeting: Weekly team meeting',
        time: '2026-06-09T15:00:00+03:00',
        url,
      },
      { id: `action_item_due:${soon}`, kind: 'action_item_due', severity: 'warning', title: 'Action item due 12 Jun 2026: Send the offer', detail: 'Meeting: Weekly team meeting', time: '2026-06-09T00:00:00+03:00', url },
      { id: `action_item_overdue:${late}`, kind: 'action_item_overdue', severity: 'danger', title: 'Action item overdue since 5 Jun 2026: Call the bank', detail: 'Meeting: Weekly team meeting', time: '2026-06-06T00:00:00+03:00', url },
    ]);
    // Every kind of the items is listed, and nothing is before since or in the future.
    const kinds = new Set(body.kinds.map((k) => k.id));
    const now = t.clock.now.getTime();
    for (const i of body.items) {
      expect(kinds.has(i.kind)).toBe(true);
      expect(i.id).toMatch(/^[a-z0-9_.:-]{1,80}$/);
      expect(Date.parse(i.time)).toBeLessThanOrEqual(now);
      expect(Date.parse(i.time)).toBeGreaterThanOrEqual(now - 30 * 86_400_000);
    }

    // Finnish.
    const fi = (await notifications(t, token, '', 'fi')).json() as Answer;
    expect(fi.kinds.map((k) => k.label)).toEqual([
      'Omat toimenpiteet, jotka erääntyvät 3 päivän sisällä',
      'Omat myöhässä olevat toimenpiteet',
      'Lähettämäsi tehtävät, jotka on tehty toisessa sovelluksessa',
    ]);
    expect(fi.items.map((i) => [i.id, i.title, i.detail])).toEqual([
      [`action_item_due:${today}`, 'Toimenpide erääntyy 10.6.2026: Book the room', 'Kokous: Weekly team meeting'],
      [`sent_task_done:${forViewer}:business-checklists`, 'Tehtävä tehty sovelluksessa Business Checklists: Order the inventory list', 'Kokous: Weekly team meeting'],
      [`action_item_due:${soon}`, 'Toimenpide erääntyy 12.6.2026: Send the offer', 'Kokous: Weekly team meeting'],
      [`action_item_overdue:${late}`, 'Toimenpide myöhässä, määräpäivä 5.6.2026: Call the bank', 'Kokous: Weekly team meeting'],
    ]);

    // since leaves out what arose before it.
    const recent = (await notifications(t, token, `?since=${encodeURIComponent('2026-06-09T12:00:00+03:00')}`)).json() as Answer;
    expect(recent.items.map((i) => i.id)).toEqual([`action_item_due:${today}`, `sent_task_done:${forViewer}:business-checklists`]);
    expect(((await notifications(t, token, '?since=2026-07-01T00:00:00Z')).json() as Answer).items).toEqual([]);

    // The same answer again: the same ids and times.
    expect(((await notifications(t, token, '', 'en')).json() as Answer).items).toEqual(body.items);

    // Postponing gives the same notification a later time, so it is new again in the dashboard.
    expect((await admin.patch(`/api/actions/${soon}`, { dueDate: '2026-06-13' })).statusCode).toBe(200);
    const postponed = ((await notifications(t, token)).json() as Answer).items.find((i) => i.id === `action_item_due:${soon}`)!;
    expect(postponed.time).toBe('2026-06-10T00:00:00+03:00');
    // Once it is late, it is another notification with its own id and time.
    t.clock.now = new Date('2026-06-14T09:00:00');
    const later = ((await notifications(t, token)).json() as Answer).items;
    expect(later.some((i) => i.id === `action_item_due:${soon}`)).toBe(false);
    expect(later.find((i) => i.id === `action_item_overdue:${soon}`)).toMatchObject({ severity: 'danger', time: '2026-06-14T00:00:00+03:00' });
    // Done: gone.
    expect((await admin.patch(`/api/actions/${soon}`, { status: 'done' })).statusCode).toBe(200);
    expect(((await notifications(t, token)).json() as Answer).items.some((i) => i.id.endsWith(`:${soon}`))).toBe(false);

    // A viewer cannot send tasks, so has no such kind; the viewer's own action item is the viewer's notification.
    t.clock.now = new Date('2026-06-10T09:00:00');
    const v = (await notifications(t, await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer')))).json() as Answer;
    expect(v.kinds.map((k) => k.id)).toEqual(['action_item_due', 'action_item_overdue']);
    expect(v.items.map((i) => i.title)).toEqual(['Action item due 11 Jun 2026: Someone else’s']);
  });

  it('lists no sent tasks without the task feature, and at most 100 items', async () => {
    const t = await makeApp(new Date('2026-06-10T09:00:00'), ssoConfig());
    const admin = await setupAdmin(t.app);
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    const m = (await admin.post('/api/meetings', { title: 'Weekly team meeting', meetingDate: '2026-06-01' })).json() as { id: number };
    const other = await action(t, admin, m.id, '2026-06-01T10:00:00', { title: 'x'.repeat(300), assigneeName: 'Guest' });
    sentTask(t, other, editor.userId, '2026-06-09T12:00:00.000Z');
    for (let i = 0; i < 105; i += 1) {
      await action(t, admin, m.id, '2026-06-01T10:00:00', { title: i === 0 ? 'y'.repeat(300) : `Late ${i}`, assigneeUserId: editor.userId, dueDate: `2026-06-0${1 + (i % 9)}` });
    }
    t.clock.now = new Date('2026-06-10T09:00:00');
    const body = (await notifications(t, await editorToken())).json() as Answer;
    expect(body.kinds.map((k) => k.id)).toEqual(['action_item_due', 'action_item_overdue']);
    expect(body.items).toHaveLength(100);
    expect(body.items.some((i) => i.kind === 'sent_task_done')).toBe(false);
    const times = body.items.map((i) => Date.parse(i.time));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    for (const i of body.items) expect(i.title.length).toBeLessThanOrEqual(160);
  });
});
