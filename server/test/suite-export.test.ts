// The Business Suite export and import endpoints (/api/suite/export, /api/suite/import).
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { hashPassword, hasPassword } from '../src/auth/password.ts';

const CLIENT_ID = 'meeting-minutes';
const TODAY = '2026-06-10';
const FORMAT = 'meeting-minutes-suite-export';
const DRAFT = JSON.parse(readFileSync(new URL('../../docs/examples/ai-workflow-toolkit-minutes-draft.json', import.meta.url), 'utf8')) as unknown;
const EXPORT_ID = '5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e11';

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(): Partial<Config> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL: 'https://meetings.example.test' });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin };
}

const sso = () => makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig());
const tokenOf = (sub: string, email: string, role: string) => provider.sign(person(sub, email, CLIENT_ID, role));
const adminToken = () => tokenOf('sub-admin', ADMIN.email, 'admin');

type Doc = {
  contract: number;
  app: string;
  format: string;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  users: { ref: string; email: string; name: string; active: boolean; prefs: Record<string, unknown> }[];
  data: { settings: { organizationName: string } } & Record<string, Record<string, unknown>[]>;
  counts: Record<string, number>;
};

const call = (t: TestApp, method: 'GET' | 'POST', url: string, token?: string, body?: unknown) =>
  t.app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body !== undefined ? { payload: body as object } : {}),
  });
const exportOf = async (t: TestApp) => {
  const res = await call(t, 'GET', '/api/suite/export', await adminToken());
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  expect(res.headers['cache-control']).toBe('no-store');
  return res.json() as Doc;
};
const importInto = async (t: TestApp, document: unknown, extra: Record<string, unknown> = {}) =>
  call(t, 'POST', '/api/suite/import', await adminToken(), { contract: 1, exportId: EXPORT_ID, document, ...extra });
const statusOf = async (t: TestApp) => (await call(t, 'GET', '/api/suite/import', await adminToken())).json() as Record<string, unknown>;
const n = (t: TestApp, sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
const withoutTime = (d: Doc) => ({ ...d, exportedAt: undefined });
const sendTask = (t: TestApp, actionId: number, app: string, url: string, by: number) =>
  t.db
    .prepare(
      `INSERT INTO action_item_tasks (action_item_id, app, app_name, task_id, task_url, sent_at, sent_by, task_status, task_done_at, status_checked_at, done_applied)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      actionId,
      app,
      app === 'business-checklists' ? 'Business Checklists' : 'Employee Onboarding',
      `${app}-${actionId}`,
      url,
      '2026-06-10T06:30:00.000Z',
      by,
      // The checklist is done there; the onboarding task's status is not known yet.
      app === 'business-checklists' ? 'done' : '',
      app === 'business-checklists' ? '2026-06-10T07:00:00.000Z' : null,
      app === 'business-checklists' ? '2026-06-10T07:05:00.000Z' : null,
      app === 'business-checklists' ? 1 : 0,
    );

/** An app with varied own data of every kind, demo data, and real data that refers to demo data. */
async function filledApp() {
  const t = await sso();
  const admin = await setupAdmin(t.app);
  // The administrator works through the suite too: the token's name becomes the user's name.
  await call(t, 'GET', '/api/suite/demo', await adminToken());
  const adminId = (t.db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN.email) as { id: number }).id;
  const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
  expect((await editor.request('PATCH', '/api/me', { locale: 'fi', name: 'Eeva Editori' })).statusCode).toBe(200);
  const leaver = await userClient(t.app, admin, 'viewer', 'leaver@example.com');
  expect((await admin.patch(`/api/users/${leaver.userId}`, { disabled: true })).statusCode).toBe(200);

  const tpl = (await admin.post('/api/templates', {
    name: 'Weekly',
    description: 'Team status',
    defaultTitle: 'Weekly meeting',
    defaultLocation: 'Room 1',
    durationMinutes: 45,
    agenda: [{ title: 'Previous actions', durationMinutes: 5 }, { title: 'Other business' }],
  })).json() as { id: number };
  const weekly = (await editor.post('/api/meetings', { title: 'Weekly meeting', meetingDate: '2026-06-08', startTime: '09:00', endTime: '10:00', location: 'Room 1', status: 'held', templateId: tpl.id })).json() as {
    id: number;
    agenda: { id: number }[];
  };
  const withNotes = await editor.put(`/api/meetings/${weekly.id}`, {
    title: 'Weekly meeting',
    meetingDate: '2026-06-08',
    startTime: '09:00',
    endTime: '10:00',
    location: 'Room 1',
    description: 'See https://meetings.old.example/meetings/1',
    notes: 'Line one\nLine two\ttabbed',
    status: 'held',
  });
  expect(withNotes.statusCode, withNotes.body).toBe(200);
  const agenda = (await editor.put(`/api/meetings/${weekly.id}/agenda`, {
    items: [...weekly.agenda.map((a, i) => ({ id: a.id, title: i === 0 ? 'Previous actions' : 'Other business', notes: 'Discussed', presenter: 'Eeva' })), { title: 'Budget', durationMinutes: 15 }],
  })).json() as { agenda: { id: number }[] };
  expect((await editor.put(`/api/meetings/${weekly.id}/participants`, {
    items: [
      { name: 'Eeva Editori', email: 'editor@example.com', role: 'Chair', attendance: 'present', userId: editor.userId },
      { name: 'Leaver', email: 'leaver@example.com', attendance: 'absent', userId: leaver.userId },
      { name: 'Guest', email: '', role: 'Customer', attendance: 'excused' },
    ],
  })).statusCode).toBe(200);
  expect((await editor.put(`/api/meetings/${weekly.id}/decisions`, { items: [{ text: 'Buy a new printer', agendaItemId: agenda.agenda[2]!.id }, { text: 'Next meeting on Monday' }] })).statusCode).toBe(200);
  const action = (await editor.post(`/api/meetings/${weekly.id}/actions`, { title: 'Order the printer', assigneeUserId: editor.userId, assigneeName: 'Eeva Editori', dueDate: '2026-06-15', agendaItemId: agenda.agenda[2]!.id })).json() as { id: number };
  const done = (await editor.post(`/api/meetings/${weekly.id}/actions`, { title: 'Book the room', assigneeName: 'Office manager' })).json() as { id: number };
  expect((await editor.patch(`/api/actions/${done.id}`, { status: 'done' })).statusCode).toBe(200);
  // Sent as tasks to two other apps of the suite.
  sendTask(t, action.id, 'business-checklists', 'https://checklists.old.example/checklists/981', adminId);
  sendTask(t, action.id, 'employee-onboarding', 'https://onboarding.old.example/plans/4', editor.userId);
  const planned = (await admin.post('/api/meetings', { title: 'Board meeting', meetingDate: '2026-06-20' })).json() as { id: number };
  expect((await admin.post(`/api/meetings/${planned.id}/archive`)).statusCode).toBe(200);

  // A meeting made from a file of draft minutes.
  const imported = await editor.post('/api/minutes-draft/import', {
    file: DRAFT,
    meeting: { title: 'Production meeting', meetingDate: '2026-06-05', summary: '', participants: [], topics: [{ title: 'New packing line', notes: '' }], decisions: [], actions: [] },
  });
  expect(imported.statusCode, imported.body).toBe(201);

  // Demo data, and real records that refer to it.
  expect((await call(t, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
  const maija = (t.db.prepare("SELECT id FROM users WHERE demo = 1 AND name = 'Maija Virtanen'").get() as { id: number }).id;
  const demoTemplate = (t.db.prepare('SELECT id FROM templates WHERE demo = 1 ORDER BY id LIMIT 1').get() as { id: number }).id;
  const demoMeeting = (t.db.prepare('SELECT id FROM meetings WHERE demo = 1 ORDER BY id LIMIT 1').get() as { id: number }).id;
  const ofDemo = (await admin.post('/api/meetings', { title: 'From the demo template', meetingDate: '2026-06-22', templateId: demoTemplate })).json() as { id: number };
  const demoAssigned = (await admin.post(`/api/meetings/${ofDemo.id}/actions`, { title: 'For Maija', assigneeUserId: maija, assigneeName: 'Maija Virtanen' })).json() as { id: number };
  const inDemoMeeting = (await admin.post(`/api/meetings/${demoMeeting}/actions`, { title: 'Real action in a demo meeting' })).json() as { id: number };
  return { t, admin, ofDemo: ofDemo.id, demoAssigned: demoAssigned.id, inDemoMeeting: inDemoMeeting.id };
}

describe('suite export and import', () => {
  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await call(plain, 'GET', '/api/suite/export', 'x')).statusCode).toBe(404);
    expect((await call(plain, 'GET', '/api/suite/import', 'x')).statusCode).toBe(404);
    expect((await call(plain, 'POST', '/api/suite/import', 'x', {})).statusCode).toBe(404);
  });

  it('needs a valid token and the admin role', async () => {
    const t = await sso();
    for (const [method, url] of [['GET', '/api/suite/export'], ['GET', '/api/suite/import'], ['POST', '/api/suite/import']] as const) {
      const anon = await call(t, method, url, undefined, method === 'POST' ? {} : undefined);
      expect(anon.statusCode, url).toBe(401);
      expect(anon.headers['www-authenticate']).toMatch(/^Bearer/);
      for (const role of ['viewer', 'editor']) {
        const res = await call(t, method, url, await tokenOf(`sub-${role}`, `${role}@example.com`, role), method === 'POST' ? {} : undefined);
        expect(res.statusCode, `${role} ${method} ${url}`).toBe(403);
        expect(res.headers['cache-control']).toBe('no-store');
      }
    }
    // A non-administrator's body is never read: even an oversized one gets 403, not 413.
    const big = await t.app.inject({
      method: 'POST',
      url: '/api/suite/import',
      headers: { authorization: `Bearer ${await tokenOf('sub-editor', 'editor@example.com', 'editor')}`, 'content-type': 'application/json' },
      payload: `{"x":"${'a'.repeat(2 * 1024 * 1024)}"}`,
    });
    expect(big.statusCode).toBe(403);
  });

  it('exports own data without demo data and imports it into an empty app, giving the same document again', async () => {
    const { t: source, ofDemo, demoAssigned, inDemoMeeting } = await filledApp();
    const doc = await exportOf(source);

    expect(doc).toMatchObject({ contract: 1, app: CLIENT_ID, format: FORMAT, formatVersion: 1, appVersion: '0.13.1' });
    expect(Date.parse(doc.exportedAt)).toBe(source.clock.now.getTime());
    expect(doc.counts).toEqual({ templates: 1, meetings: 4, decisions: 2, actionItems: 3 });
    expect(doc.data.settings).toEqual({ organizationName: ADMIN.organizationName });
    // Every non-demo user, by email address, with their own settings; never a password or a subject.
    expect(doc.users.map((u) => u.email)).toEqual(['admin@example.com', 'editor@example.com', 'leaver@example.com']);
    expect(doc.users[1]).toEqual({ ref: 'u2', email: 'editor@example.com', name: 'Eeva Editori', active: true, prefs: { locale: 'fi' } });
    expect(doc.users[2]).toMatchObject({ ref: 'u3', active: false });
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/demo\.invalid|scrypt|"sub-admin"|password|provider|Real action in a demo meeting/);
    // References to demo data are left out; the name copies stay.
    const meetings = doc.data.meetings as { id: number; templateId: number | null; createdBy: string | null; archivedAt: string | null; sourceApp: string }[];
    expect(meetings.find((m) => m.id === ofDemo)).toMatchObject({ templateId: null, createdBy: 'u1' });
    const actions = doc.data.actionItems as { id: number; assignee: string | null; assigneeName: string }[];
    expect(actions.find((a) => a.id === demoAssigned)).toMatchObject({ assignee: null, assigneeName: 'Maija Virtanen' });
    expect(actions.some((a) => a.id === inDemoMeeting)).toBe(false);
    expect(doc.data.actionItemTasks).toEqual([
      { actionItemId: actions[0]!.id, app: 'business-checklists', appName: 'Business Checklists', taskId: `business-checklists-${actions[0]!.id}`, taskUrl: 'https://checklists.old.example/checklists/981', sentAt: '2026-06-10T06:30:00.000Z', sentBy: 'u1', taskStatus: 'done', taskDoneAt: '2026-06-10T07:00:00.000Z' },
      { actionItemId: actions[0]!.id, app: 'employee-onboarding', appName: 'Employee Onboarding', taskId: `employee-onboarding-${actions[0]!.id}`, taskUrl: 'https://onboarding.old.example/plans/4', sentAt: '2026-06-10T06:30:00.000Z', sentBy: 'u2', taskStatus: '', taskDoneAt: null },
    ]);
    expect((doc.data.participants as { user: string | null }[]).map((p) => p.user)).toEqual(['u2', 'u3', null]);
    expect(meetings.filter((m) => m.archivedAt !== null)).toHaveLength(1);
    for (const key of Object.keys(doc.data).filter((k) => k !== 'settings' && k !== 'actionItemTasks')) {
      const ids = doc.data[key]!.map((r) => r.id as number);
      expect(ids, key).toEqual([...ids].sort((a, b) => a - b));
    }
    source.clock.now = new Date(`${TODAY}T10:00:00`);
    expect(withoutTime(await exportOf(source))).toEqual(withoutTime(doc));
    // Exporting changes nothing: the demo data is still there.
    expect(n(source, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1')).toBeGreaterThan(0);
    expect(n(source, `SELECT COUNT(*) AS n FROM action_items WHERE id = ${inDemoMeeting}`)).toBe(1);

    // A fresh installation with demo data; its administrator signs in through the suite.
    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    expect(await statusOf(target)).toEqual({
      contract: 1,
      app: CLIENT_ID,
      empty: true,
      blocking: {},
      demo: true,
      accepts: [{ format: FORMAT, formatVersions: [1] }],
      importedFrom: null,
    });
    const res = await importInto(target, doc);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ contract: 1, app: CLIENT_ID, imported: doc.counts, users: { matched: 1, created: 2 } });
    expect(n(target, 'SELECT COUNT(*) AS n FROM users WHERE demo = 1') + n(target, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1')).toBe(0);
    expect(target.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The round trip: the same document.
    expect(withoutTime(await exportOf(target))).toEqual(withoutTime(doc));

    // The created users: no password or subject, the lowest role, active as exported.
    const created = target.db.prepare("SELECT email, role, locale, disabled, password_hash, oidc_subject FROM users WHERE email <> 'admin@example.com' ORDER BY email").all() as {
      email: string;
      role: string;
      locale: string;
      disabled: number;
      password_hash: string;
      oidc_subject: string | null;
    }[];
    expect(created.map((u) => [u.email, u.role, u.locale, u.disabled])).toEqual([
      ['editor@example.com', 'viewer', 'fi', 0],
      ['leaver@example.com', 'viewer', 'en', 1],
    ]);
    for (const u of created) {
      expect(hasPassword(u.password_hash)).toBe(false);
      expect(u.oidc_subject).toBeNull();
    }
    // They are linked at their first single sign-on and get their role from it; a deactivated one stays out.
    expect((await call(target, 'GET', '/api/suite/summary', await tokenOf('sub-editor', 'Editor@Example.com', 'editor'))).statusCode).toBe(200);
    expect(target.db.prepare("SELECT role, oidc_subject FROM users WHERE email = 'editor@example.com'").get()).toEqual({ role: 'editor', oidc_subject: 'sub-editor' });
    expect((await call(target, 'GET', '/api/suite/summary', await tokenOf('sub-leaver', 'leaver@example.com', 'viewer'))).statusCode).toBe(403);

    // The status tells what was imported; a second import is refused.
    expect(await statusOf(target)).toMatchObject({ empty: false, blocking: doc.counts, demo: false, importedFrom: EXPORT_ID });
    const twice = await importInto(target, doc);
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toEqual({ error: 'not_empty', blocking: doc.counts });

    // New records get ids after the imported ones, and the imported meeting opens with its sent tasks.
    const admin = await adminSession(target);
    const maxId = Math.max(...meetings.map((m) => m.id));
    const added = (await admin.post('/api/meetings', { title: 'After the move', meetingDate: '2026-06-30' })).json() as { id: number };
    expect(added.id).toBeGreaterThan(maxId);
    // The draft that one of them was made from is recognised after the move.
    const draft = meetings.find((m) => m.sourceApp !== '')!;
    expect(draft).toMatchObject({ title: 'Production meeting', sourceApp: 'ai-workflow-toolkit', sourceId: '01a2d2ae-24a3-7e3a-a608-aedf9b08b2d4' });
    expect((await admin.post('/api/minutes-draft/preview', { file: DRAFT })).json()).toMatchObject({ imported: { id: draft.id, title: 'Production meeting' } });
    const action = (await admin.post(`/api/meetings/${added.id}/actions`, { title: 'New action' })).json() as { id: number };
    expect(action.id).toBeGreaterThan(Math.max(...actions.map((a) => a.id)));
    const weekly = (await admin.get(`/api/meetings/${meetings[0]!.id}`)).json() as { actions: { sentTasks?: unknown[] }[] };
    expect(weekly.actions.some((a) => (a.sentTasks ?? []).length === 2)).toBe(true);
  });

  it('refuses an app with own records, with the counts that block it, and changes nothing', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    const admin = await setupAdmin(target.app);
    expect((await admin.post('/api/meetings', { title: 'Mine', meetingDate: '2026-06-11' })).statusCode).toBe(201);
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const demoRows = n(target, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1');
    expect(await statusOf(target)).toMatchObject({ empty: false, blocking: { meetings: 1 }, demo: true });
    const res = await importInto(target, doc);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'not_empty', blocking: { meetings: 1 } });
    // The demo data, which the import would have removed first, is still there.
    expect(n(target, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1')).toBe(demoRows);
    expect(n(target, 'SELECT COUNT(*) AS n FROM users WHERE demo = 0')).toBe(1);
  });

  it('refuses unknown formats and invalid documents before writing anything', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const state = () => ({
      users: target.db.prepare('SELECT * FROM users ORDER BY id').all(),
      meetings: n(target, 'SELECT COUNT(*) AS n FROM meetings'),
      settings: target.db.prepare('SELECT * FROM settings ORDER BY key').all(),
    });
    const before = state();
    const copy = () => JSON.parse(JSON.stringify(doc)) as Doc;

    for (const document of [{ ...doc, formatVersion: 2 }, { ...doc, format: 'business-checklists-suite-export' }, { ...doc, formatVersion: undefined }]) {
      const res = await importInto(target, document);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'unsupported_format' });
    }
    const broken: [string, (d: Doc) => void, RegExp][] = [
      ['a missing meeting', (d) => ((d.data.decisions![0] as { meetingId: number }).meetingId = 999), /decisions\.0\.meetingId: No meetings with id 999/],
      ['an unknown user', (d) => ((d.data.actionItemTasks![0] as { sentBy: string }).sentBy = 'u99'), /actionItemTasks\.0\.sentBy: Unknown user u99/],
      ['a duplicate id', (d) => d.data.templates!.push({ ...d.data.templates![0]! }), /templates\.1: Duplicate id/],
      ['a duplicate task', (d) => d.data.actionItemTasks!.push({ ...d.data.actionItemTasks![0]! }), /actionItemTasks\.2: Duplicate record/],
      ['a duplicate email', (d) => d.users.push({ ...d.users[0]!, ref: 'u9', email: 'ADMIN@example.com' }), /users\.3\.email: Duplicate email/],
      ['a wrong type', (d) => ((d.data.meetings![0] as { meetingDate: unknown }).meetingDate = 20260601), /meetings\.0\.meetingDate/],
      ['an invalid status', (d) => ((d.data.actionItems![0] as { status: string }).status = 'lost'), /actionItems\.0\.status/],
      ['a too long title', (d) => ((d.data.meetings![0] as { title: string }).title = 'x'.repeat(201)), /meetings\.0\.title/],
      ['times in the wrong order', (d) => ((d.data.meetings![0] as { endTime: string }).endTime = '08:00'), /meetings\.0\.endTime/],
      ['an agenda item of another meeting', (d) => ((d.data.decisions![1] as { agendaItemId: number }).agendaItemId = (d.data.agendaItems![0] as { id: number }).id + 1000), /decisions\.1\.agendaItemId/],
      ['a task address that is not http', (d) => ((d.data.actionItemTasks![0] as { taskUrl: string }).taskUrl = 'javascript:alert(1)'), /actionItemTasks\.0\.taskUrl/],
      ['an unknown task status', (d) => ((d.data.actionItemTasks![0] as { taskStatus: string }).taskStatus = 'lost'), /actionItemTasks\.0\.taskStatus/],
      ['a draft without its id', (d) => ((d.data.meetings![0] as { sourceApp: string }).sourceApp = 'ai-workflow-toolkit'), /meetings\.0\.sourceId: A source needs both/],
      ['a draft that is a meeting twice', (d) => d.data.meetings!.forEach((m) => Object.assign(m, { sourceApp: 'ai-workflow-toolkit', sourceId: 'x' })), /meetings\.1\.sourceId: The draft is a meeting twice/],
      ['a missing table', (d) => delete (d.data as Record<string, unknown>).actionItemTasks, /data\.actionItemTasks/],
    ];
    for (const [what, change, detail] of broken) {
      const d = copy();
      change(d);
      const res = await importInto(target, d);
      expect(res.statusCode, what).toBe(400);
      expect(res.json(), what).toMatchObject({ error: 'invalid_document', detail: expect.stringMatching(detail) });
    }
    // An agenda item that exists, but in another meeting.
    const other = copy();
    const weeklyAgenda = (other.data.agendaItems as { id: number; meetingId: number }[])[0]!;
    (other.data.decisions as { meetingId: number; agendaItemId: number | null }[]).push({
      ...(other.data.decisions![0] as { meetingId: number; agendaItemId: number | null }),
      id: 900,
      meetingId: (other.data.meetings as { id: number }[]).find((m) => m.id !== weeklyAgenda.meetingId)!.id,
      agendaItemId: weeklyAgenda.id,
    } as never);
    expect((await importInto(target, other)).json()).toMatchObject({ error: 'invalid_document', detail: expect.stringMatching(/another meeting/) });
    for (const extra of [{ exportId: '' }, { contract: 2 }, { urlRewrites: [{ from: 'ftp://x', to: 'https://y' }] }]) {
      const res = await importInto(target, doc, extra);
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
      expect(res.json().error).toBe('invalid_document');
    }
    expect(state()).toEqual(before);
    expect(await statusOf(target)).toMatchObject({ empty: true, demo: true, importedFrom: null });
  });

  it('matches users by email address without regard to case and rewrites suite addresses', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    // Someone who has signed in already, with the address in another case.
    expect((await call(target, 'GET', '/api/suite/demo', await tokenOf('sub-e', 'editor@example.com', 'editor'))).statusCode).toBe(200);
    const editorId = (target.db.prepare("SELECT id FROM users WHERE email = 'editor@example.com'").get() as { id: number }).id;
    target.db.prepare("UPDATE users SET email = 'Editor@EXAMPLE.com' WHERE id = ?").run(editorId);
    doc.users.find((u) => u.email === 'leaver@example.com')!.email = 'LEAVER@example.COM';
    const res = await importInto(target, doc, {
      urlRewrites: [
        { from: 'https://checklists.old.example', to: 'https://wrong.example' },
        { from: 'https://checklists.old.example/checklists/', to: 'https://checklists.new.example/c/' },
        { from: 'https://meetings.old.example', to: 'https://meetings.new.example' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().users).toEqual({ matched: 2, created: 1 });
    expect((target.db.prepare('SELECT email FROM users ORDER BY email').all() as { email: string }[]).map((u) => u.email)).toEqual([
      'admin@example.com',
      'Editor@EXAMPLE.com',
      'leaver@example.com',
    ]);
    // The editor's records point to the existing user; only the stored task addresses are rewritten.
    expect(target.db.prepare('SELECT task_url, sent_by FROM action_item_tasks ORDER BY app').all()).toEqual([
      { task_url: 'https://checklists.new.example/c/981', sent_by: expect.any(Number) },
      { task_url: 'https://onboarding.old.example/plans/4', sent_by: editorId },
    ]);
    expect(n(target, `SELECT COUNT(*) AS n FROM participants WHERE user_id = ${editorId}`)).toBe(1);
    expect(target.db.prepare("SELECT description FROM meetings WHERE title = 'Weekly meeting'").get()).toEqual({ description: 'See https://meetings.old.example/meetings/1' });
  });

  it('leaves out an organization name that the demo filled in, and replaces it on import', async () => {
    const t = await sso();
    expect((await call(t, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    expect(n(t, "SELECT COUNT(*) AS n FROM settings WHERE key = 'organizationName' AND demo = 1")).toBe(1);
    const doc = await exportOf(t);
    expect(doc.data.settings).toEqual({ organizationName: '' });
    expect(doc.counts).toEqual({ templates: 0, meetings: 0, decisions: 0, actionItems: 0 });
    expect(doc.users.map((u) => u.email)).toEqual([ADMIN.email]);

    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const d = { ...doc, data: { ...doc.data, settings: { organizationName: 'Moved Oy' } } };
    expect((await importInto(target, d)).statusCode).toBe(200);
    expect(target.db.prepare("SELECT value, demo FROM settings WHERE key = 'organizationName'").get()).toEqual({ value: 'Moved Oy', demo: 0 });
  });
});

/** A session for the target's administrator, who came in through the suite and has no password: give them one. */
async function adminSession(t: TestApp) {
  t.db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(await hashPassword(ADMIN.password), ADMIN.email);
  const c = new Client(t.app);
  const res = await c.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
  expect(res.statusCode, res.body).toBe(200);
  return c;
}
