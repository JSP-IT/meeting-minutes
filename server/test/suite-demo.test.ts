// The JSP-IT Business Suite demo data (/api/suite/demo) and agenda (/api/suite/agenda) endpoints.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { linkIdentity } from '../src/auth/link.ts';
import { hasPassword } from '../src/auth/password.ts';
import { addDays } from '../src/services/dates.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';
const TODAY = '2026-06-10';
const DEMO_TABLES = ['users', 'settings', 'templates', 'template_agenda_items', 'meetings', 'participants', 'agenda_items', 'decisions', 'action_items'];

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(): Partial<Config> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin };
}

type Item = { id: string; kind: string; time: string; allDay: boolean; end?: string; title: string; detail?: string; tone: string; url: string };
type Demo = { contract: number; app: string; demo: { present: boolean; items: number } };

/** A suite request with a bearer token, as the dashboard sends it: no session cookie and no CSRF header. */
const suite = (t: TestApp, method: 'GET' | 'POST' | 'DELETE', url: string, token?: string, lang?: string) =>
  t.app.inject({
    method,
    url,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
  });

const adminToken = () => provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
const count = (t: TestApp, sql: string, ...params: (string | number)[]) => (t.db.prepare(sql).get(...params) as { n: number }).n;
const demoRows = (t: TestApp) => DEMO_TABLES.reduce((n, table) => n + count(t, `SELECT COUNT(*) AS n FROM ${table} WHERE demo = 1`), 0);
/** Every real (not demo) row of every table, to see that the demo leaves them alone. */
const realRows = (t: TestApp) => Object.fromEntries(DEMO_TABLES.map((table) => [table, t.db.prepare(`SELECT * FROM ${table} WHERE demo = 0 ORDER BY rowid`).all()]));

async function adminApp(now = new Date(`${TODAY}T09:00:00`)) {
  const t = await makeApp(now, ssoConfig());
  const admin = await setupAdmin(t.app);
  const token = await adminToken();
  // Linked like at sign-in on the first request.
  expect((await suite(t, 'GET', '/api/suite/demo', token)).json()).toEqual({ contract: 1, app: 'meeting-minutes', demo: { present: false, items: 0 } });
  const callerId = (t.db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN.email) as { id: number }).id;
  return { t, admin, token, callerId };
}

describe('suite demo data', () => {
  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    for (const method of ['GET', 'POST', 'DELETE'] as const) expect((await suite(plain, method, '/api/suite/demo', 'x')).statusCode).toBe(404);
  });

  it('takes links from the suite to its example topics only', async () => {
    const { t, admin, token } = await adminApp();
    const put = (body: unknown, bearer: string | undefined = token) =>
      t.app.inject({
        method: 'PUT',
        url: '/api/suite/demo/links',
        headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        payload: JSON.stringify(body),
      });
    const contract = 'https://contracts.example.test/contracts/12';
    const links = { 'contract-maintenance': contract, 'handover-evening': 'https://handovers.example.test/handovers/3', constructor: 'https://x.example.test/' };
    const topics = () => t.db.prepare("SELECT demo, title, source_url AS url FROM agenda_items WHERE source_app = 'contract-reminder' ORDER BY demo").all();

    // Without example data nothing happens.
    expect((await put({ links })).json()).toEqual({ contract: 1, app: 'meeting-minutes', demo: { present: false, items: 0 } });
    // A real topic from the same item, for example in a copy of the example meeting, is never changed.
    const real = (await admin.post('/api/meetings', { title: 'Real', meetingDate: '2026-06-12' })).json() as { id: number };
    t.db.prepare("INSERT INTO agenda_items (meeting_id, position, title, source_app, source_app_name, source_item_id) VALUES (?, 0, 'Real topic', 'contract-reminder', 'Contract Reminder', 'deadline:demo-maintenance:expiry')").run(real.id);
    const title = 'Contract ends: Property maintenance agreement';
    const added = (await suite(t, 'POST', '/api/suite/demo', token, 'en')).json() as Demo;
    for (let i = 0; i < 2; i++) {
      const res = await put({ links });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual(added);
      expect(topics()).toEqual([{ demo: 0, title: 'Real topic', url: '' }, { demo: 1, title, url: contract }]);
    }
    const meetingId = (t.db.prepare("SELECT meeting_id AS id FROM agenda_items WHERE demo = 1 AND source_app <> ''").get() as { id: number }).id;
    expect((await admin.get(`/api/meetings/${meetingId}`)).json().agenda).toContainEqual(expect.objectContaining({ title, source: expect.objectContaining({ app: 'contract-reminder', url: contract }) }));

    // Anything else than the agreed body changes nothing.
    const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`key-${i}`, contract]));
    const bad = [null, [], {}, { links: [] }, { links: 'x' }, { links: { 'contract-maintenance': 1 } }, { links: many }];
    for (const url of ['', '/contracts/12', 'javascript:alert(1)', 'ftp://x.example.test/', 'https://', 'https://x.example.test/a b', `https://x.example.test/${'a'.repeat(2000)}`]) bad.push({ links: { 'contract-maintenance': url } } as never);
    for (const body of bad) expect((await put(body)).statusCode, JSON.stringify(body)?.slice(0, 80)).toBe(400);
    expect((await put({ links }, '')).statusCode).toBe(401);
    const editor = await provider.sign(person('sub-editor', 'editor@example.com', CLIENT_ID, 'editor'));
    expect((await put({ links: { 'contract-maintenance': 'https://other.example.test/' } }, editor)).statusCode).toBe(403);
    expect(topics()).toContainEqual({ demo: 1, title, url: contract });

    // A fresh set starts without links, and removing the set removes them.
    await suite(t, 'POST', '/api/suite/demo', token, 'fi');
    expect(topics()).toContainEqual({ demo: 1, title: 'Sopimus päättyy: Kiinteistön huoltosopimus', url: '' });
    await put({ links });
    await suite(t, 'DELETE', '/api/suite/demo', token);
    expect(topics()).toEqual([{ demo: 0, title: 'Real topic', url: '' }]);

    const plain = await makeApp();
    expect((await plain.app.inject({ method: 'PUT', url: '/api/suite/demo/links', payload: { links } })).statusCode).toBe(404);
  });

  it('lets every role look and only administrators add or remove', async () => {
    const { t, admin, token } = await adminApp();
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      const res = await suite(t, method, '/api/suite/demo');
      expect(res.statusCode, method).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect((await suite(t, method, '/api/suite/demo', await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')))).statusCode).toBe(401);
      expect((await suite(t, method, '/api/suite/demo', await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode, method).toBe(403);
    }
    for (const role of ['viewer', 'editor'] as const) {
      const token = await provider.sign(person(`sub-${role}`, `${role}@example.com`, CLIENT_ID, role));
      const look = await suite(t, 'GET', '/api/suite/demo', token);
      expect(look.statusCode).toBe(200);
      expect(look.headers['cache-control']).toBe('no-store');
      expect((await suite(t, 'POST', '/api/suite/demo', token)).statusCode, role).toBe(403);
      expect((await suite(t, 'DELETE', '/api/suite/demo', token)).statusCode, role).toBe(403);
    }
    expect(demoRows(t)).toBe(0);
    // A deactivated administrator may do nothing.
    const other = await userClient(t.app, admin, 'admin', 'other.admin@example.com');
    await admin.patch(`/api/users/${other.userId}`, { disabled: true });
    const disabled = await provider.sign(person('sub-other', 'other.admin@example.com', CLIENT_ID, 'admin'));
    expect((await suite(t, 'POST', '/api/suite/demo', disabled)).statusCode).toBe(403);
    // The viewer of the app is an administrator in the token: the token decides.
    expect((await suite(t, 'POST', '/api/suite/demo', await provider.sign(person('sub-viewer', 'viewer@example.com', CLIENT_ID, 'admin')))).statusCode).toBe(200);
    expect((t.db.prepare('SELECT role FROM users WHERE id = ?').get(viewer.userId) as { role: string }).role).toBe('admin');
    // An invalid time zone.
    for (const tz of ['Mars/Olympus_Mons', '%2B02:00', '']) {
      const res = await suite(t, 'POST', `/api/suite/demo?tz=${tz}`, token);
      expect(res.statusCode, tz).toBe(400);
      expect(res.json().error).toBe('validation');
    }
  });

  it('adds one marked set, leaves real data alone, and fills the summary and today’s feed', async () => {
    const { t, admin, token, callerId } = await adminApp();
    // Some real data before the demo.
    const real = (await admin.post('/api/meetings', { title: 'Real meeting', meetingDate: TODAY, startTime: '15:00' })).json() as { id: number };
    await admin.post(`/api/meetings/${real.id}/actions`, { title: 'Real action', dueDate: TODAY, assigneeUserId: callerId });
    const before = realRows(t);

    const started = performance.now();
    const res = await suite(t, 'POST', '/api/suite/demo?tz=Europe/Helsinki', token, 'en');
    expect(performance.now() - started).toBeLessThan(2000);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json() as Demo;
    expect(body).toEqual({ contract: 1, app: 'meeting-minutes', demo: { present: true, items: demoRows(t) } });
    expect(body.demo.items).toBeGreaterThan(100);
    expect(realRows(t)).toEqual(before);

    // What was added: demo users who cannot sign in, templates, meetings with their minutes, action items.
    expect(count(t, 'SELECT COUNT(*) AS n FROM users WHERE demo = 1')).toBe(5);
    expect(count(t, 'SELECT COUNT(*) AS n FROM templates WHERE demo = 1')).toBe(3);
    expect(count(t, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1')).toBe(16);
    expect(count(t, 'SELECT COUNT(*) AS n FROM action_items WHERE demo = 1')).toBe(21);
    expect(count(t, 'SELECT COUNT(*) AS n FROM decisions WHERE demo = 1')).toBeGreaterThan(5);
    // One topic was added from Contract Reminder's deadlines; it has no link, so it works without that app.
    expect(t.db.prepare("SELECT source_app_name AS app, source_url AS url FROM agenda_items WHERE demo = 1 AND source_app <> ''").all()).toEqual([
      { app: 'Contract Reminder', url: '' },
    ]);
    // Everything in a demo meeting is marked.
    for (const table of ['participants', 'agenda_items', 'decisions', 'action_items']) {
      expect(count(t, `SELECT COUNT(*) AS n FROM ${table} x JOIN meetings m ON m.id = x.meeting_id WHERE m.demo <> x.demo`), table).toBe(0);
    }
    expect(count(t, 'SELECT COUNT(*) AS n FROM template_agenda_items x JOIN templates m ON m.id = x.template_id WHERE m.demo <> x.demo')).toBe(0);
    const demoUsers = t.db.prepare('SELECT name, email, password_hash, oidc_subject, disabled FROM users WHERE demo = 1').all() as {
      name: string;
      email: string;
      password_hash: string;
      oidc_subject: string | null;
      disabled: number;
    }[];
    for (const u of demoUsers) {
      expect(u.email).toMatch(/^[a-z]+\.[a-z]+@demo\.invalid$/);
      expect(u).toMatchObject({ oidc_subject: null, disabled: 1 });
      expect(hasPassword(u.password_hash)).toBe(false);
    }
    expect(demoUsers.map((u) => u.name)).toContain('Maija Virtanen');
    // The organization name was set, so it stays.
    expect(((await admin.get('/api/settings')).json() as { organizationName: string }).organizationName).toBe('Test Oy');
    // Nothing is stamped in the future.
    const nowIso = t.clock.now.toISOString();
    for (const [table, column] of [['meetings', 'created_at'], ['meetings', 'updated_at'], ['action_items', 'created_at'], ['action_items', 'completed_at'], ['decisions', 'created_at']]) {
      expect(count(t, `SELECT COUNT(*) AS n FROM ${table} WHERE demo = 1 AND ${column} > ?`, nowIso), `${table}.${column}`).toBe(0);
    }

    // The app's own pages work with it.
    expect((await admin.get('/api/dashboard')).statusCode).toBe(200);
    expect(((await admin.get('/api/meetings?pageSize=100')).json() as { total: number }).total).toBe(1 + 15); // one demo meeting is archived

    // The summary: every number is there, with warning and danger.
    const summary = (await suite(t, 'GET', '/api/suite/summary', token, 'en')).json() as { items: { id: string; value: number; tone: string }[] };
    const byId = Object.fromEntries(summary.items.map((i) => [i.id, i]));
    expect(byId.upcoming_meetings!.value).toBe(1 + 4);
    expect(byId.my_open_actions!.value).toBe(1 + 5);
    expect(byId.my_overdue_actions).toMatchObject({ value: 2, tone: 'warning' });
    expect(byId.overdue_actions).toMatchObject({ value: 4, tone: 'danger' });

    // Today's feed: the caller's meeting and action item due today, and what was done earlier today.
    const feed = (await suite(t, 'GET', `/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`, token, 'en')).json() as { items: Item[] };
    const demoFeed = feed.items.filter((i) => i.title !== 'Real meeting' && !i.title.endsWith('Real action'));
    expect(demoFeed.map((i) => [i.kind, i.time, i.title])).toEqual([
      ['agenda', '2026-06-10T00:00:00+03:00', 'Action item due: Prepare the year-end inventory list'],
      ['activity', '2026-06-10T07:25:00+03:00', 'Action item done: Call the customer back about the complaint'],
      ['activity', '2026-06-10T08:20:00+03:00', 'Action item done: Close last month’s accounts'],
      ['agenda', '2026-06-10T13:00:00+03:00', 'Weekly team meeting'],
    ]);
    expect(demoFeed[3]).toMatchObject({ end: '2026-06-10T13:45:00+03:00', detail: 'Meeting room Saimaa / Teams' });

    // Again: one fresh set, the same size.
    const again = (await suite(t, 'POST', '/api/suite/demo', token, 'en')).json() as Demo;
    expect(again.demo).toEqual(body.demo);
    expect(count(t, 'SELECT COUNT(*) AS n FROM meetings WHERE demo = 1')).toBe(16);
    expect(count(t, 'SELECT COUNT(*) AS n FROM users WHERE demo = 1')).toBe(5);
    expect(realRows(t)).toEqual(before);
    expect((await suite(t, 'GET', '/api/suite/demo', await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer')))).json()).toEqual(again);
  });

  it('speaks the language of the request', async () => {
    const { t, token, admin } = await adminApp();
    await admin.put('/api/settings', { organizationName: '' });
    expect((await suite(t, 'POST', '/api/suite/demo', token, 'fi-FI,fi;q=0.9')).statusCode).toBe(200);
    const titles = (t.db.prepare('SELECT title FROM meetings WHERE demo = 1').all() as { title: string }[]).map((m) => m.title);
    expect(titles).toContain('Viikkopalaveri');
    expect(titles).toContain('Johtoryhmän kokous');
    expect(titles).not.toContain('Weekly team meeting');
    expect(((await admin.get('/api/settings')).json() as { organizationName: string }).organizationName).toBe('Esimerkki Oy');
    const feed = (await suite(t, 'GET', `/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`, token, 'fi')).json() as { items: Item[] };
    expect(feed.items.map((i) => i.title)).toEqual([
      'Toimenpide erääntyy: Laadi vuodenvaihteen inventaariolista',
      'Toimenpide tehty: Soita asiakkaalle reklamaatiosta',
      'Toimenpide tehty: Päätä edellisen kuukauden kirjanpito',
      'Viikkopalaveri',
    ]);

    // English replaces it; the organization name the demo filled in follows.
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    expect(t.db.prepare("SELECT title FROM meetings WHERE demo = 1 AND title = 'Viikkopalaveri'").all()).toEqual([]);
    expect(((await admin.get('/api/settings')).json() as { organizationName: string }).organizationName).toBe('Example Ltd');
    // Removing the demo empties it again.
    await suite(t, 'DELETE', '/api/suite/demo', token);
    expect(((await admin.get('/api/settings')).json() as { organizationName: string }).organizationName).toBe('');
    // A name someone sets while the demo is there is real and stays.
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    await admin.put('/api/settings', { organizationName: 'Oma Yritys Oy' });
    await suite(t, 'DELETE', '/api/suite/demo', token);
    expect(((await admin.get('/api/settings')).json() as { organizationName: string }).organizationName).toBe('Oma Yritys Oy');
  });

  it('uses the time zone of the request for today and the meeting times', async () => {
    const { t, token } = await adminApp(new Date('2026-06-10T03:00:00Z')); // 06:00 in Helsinki, 23:00 the day before in New York
    expect((await suite(t, 'POST', '/api/suite/demo?tz=America/New_York', token, 'en')).statusCode).toBe(200);
    const feed = (await suite(t, 'GET', '/api/suite/feed?date=2026-06-09&tz=America/New_York', token, 'en')).json() as { items: Item[] };
    expect(feed.items.map((i) => [i.kind, i.time])).toEqual([
      ['agenda', '2026-06-09T00:00:00-04:00'],
      ['activity', '2026-06-09T21:25:00-04:00'],
      ['activity', '2026-06-09T22:20:00-04:00'],
      ['agenda', '2026-06-09T13:00:00-04:00'],
    ].sort((a, b) => Date.parse(a[1]!) - Date.parse(b[1]!)));
    // Meeting times are stored in the server's time zone.
    expect(t.db.prepare("SELECT meeting_date AS d, start_time AS s, end_time AS e FROM meetings WHERE demo = 1 AND meeting_date = '2026-06-09' AND start_time = '20:00'").get()).toEqual({
      d: '2026-06-09',
      s: '20:00',
      e: '20:45',
    });
  });

  it('keeps activity of today within today, also just after midnight', async () => {
    const { t, token } = await adminApp(new Date(`${TODAY}T00:10:00`));
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    const feed = (await suite(t, 'GET', `/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`, token)).json() as { items: Item[] };
    const activity = feed.items.filter((i) => i.kind === 'activity');
    expect(activity.map((i) => i.time)).toEqual(['2026-06-10T00:00:00+03:00', '2026-06-10T00:00:00+03:00']);
  });

  it('removes only demo rows and keeps real ones that referred to them', async () => {
    const { t, admin, token, callerId } = await adminApp();
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    const maija = (t.db.prepare("SELECT id FROM users WHERE email = 'maija.virtanen@demo.invalid'").get() as { id: number }).id;
    const template = (t.db.prepare('SELECT id FROM templates WHERE demo = 1 ORDER BY id').get() as { id: number }).id;
    // Real data that refers to demo data: a meeting made from a demo template, with a demo user as a participant and an
    // action item assigned to her.
    const res = await admin.post('/api/meetings', { title: 'Real weekly', meetingDate: addDays(TODAY, 1), templateId: template });
    expect(res.statusCode, res.body).toBe(201);
    const real = res.json() as { id: number; agenda: unknown[] };
    expect(real.agenda).toHaveLength(4);
    expect(
      (await admin.put(`/api/meetings/${real.id}/participants`, { items: [{ name: 'Maija Virtanen', email: 'maija.virtanen@demo.invalid', userId: maija }, { name: 'Me', userId: callerId }] })).statusCode,
    ).toBe(200);
    const action = (await admin.post(`/api/meetings/${real.id}/actions`, { title: 'Real action', assigneeName: 'Maija Virtanen', assigneeUserId: maija, dueDate: TODAY })).json() as { id: number };
    // A real user the demo does not know about.
    await userClient(t.app, admin, 'editor', 'editor@example.com');
    const realBefore = realRows(t);

    const del = await suite(t, 'DELETE', '/api/suite/demo', token);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ contract: 1, app: 'meeting-minutes', demo: { present: false, items: 0 } });
    expect(demoRows(t)).toBe(0);
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The real rows are all still there; only the references to demo rows are let go of.
    const after = realRows(t);
    expect(after.users).toEqual(realBefore.users);
    expect(after.action_items).toEqual(
      (realBefore.action_items as { id: number }[]).map((a) => (a.id === action.id ? { ...a, assignee_user_id: null } : a)),
    );
    expect(after.participants).toEqual(
      (realBefore.participants as { user_id: number | null }[]).map((p) => (p.user_id === maija ? { ...p, user_id: null } : p)),
    );
    expect(after.meetings).toEqual((realBefore.meetings as { id: number }[]).map((m) => (m.id === real.id ? { ...m, template_id: null } : m)));
    expect(after.agenda_items).toEqual(realBefore.agenda_items);
    const meeting = (await admin.get(`/api/meetings/${real.id}`)).json() as { templateId: number | null; participants: { name: string; userId: number | null }[]; actions: { assigneeName: string; assigneeUserId: number | null }[] };
    expect(meeting.templateId).toBeNull();
    expect(meeting.participants.map((p) => [p.name, p.userId])).toEqual([['Maija Virtanen', null], ['Me', callerId]]);
    expect(meeting.actions[0]).toMatchObject({ assigneeName: 'Maija Virtanen', assigneeUserId: null });

    // The app works as if the demo had never been there.
    expect(((await admin.get('/api/meetings?archived=include')).json() as { total: number }).total).toBe(1);
    expect((await admin.get('/api/templates')).json()).toEqual([]);
    expect(((await admin.get('/api/users')).json() as { email: string }[]).map((u) => u.email).sort()).toEqual([ADMIN.email, 'editor@example.com']);
    const summary = (await suite(t, 'GET', '/api/suite/summary', token)).json() as { items: { id: string; value: number }[] };
    expect(summary.items.map((i) => [i.id, i.value])).toEqual([['upcoming_meetings', 1], ['my_open_actions', 0], ['my_overdue_actions', 0], ['overdue_actions', 0]]);
    expect((await admin.get('/api/dashboard')).statusCode).toBe(200);
    // Removing again changes nothing.
    expect((await suite(t, 'DELETE', '/api/suite/demo', token)).json()).toEqual(del.json());
  });

  it('never lets a demo user sign in or be linked by single sign-on', async () => {
    const { t, admin, token } = await adminApp();
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    const maija = t.db.prepare("SELECT id FROM users WHERE email = 'maija.virtanen@demo.invalid'").get() as { id: number };
    // Not even after an administrator enables the user and gives a password.
    expect((await admin.patch(`/api/users/${maija.id}`, { disabled: false, password: 'a new secret phrase' })).statusCode).toBe(200);
    const login = await new Client(t.app).post('/api/auth/login', { email: 'maija.virtanen@demo.invalid', password: 'a new secret phrase' });
    expect(login.statusCode).toBe(401);
    // A token that claims the address, even verified, is refused and links nobody.
    const claims = person('sub-maija', 'maija.virtanen@demo.invalid', CLIENT_ID, 'editor');
    expect((await suite(t, 'GET', '/api/suite/summary', await provider.sign(claims))).statusCode).toBe(403);
    const identity = { subject: 'sub-maija', email: 'Maija.Virtanen@demo.invalid', emailVerified: true, name: 'Maija', roles: [] };
    expect(linkIdentity(t.db, identity, 'editor', 'en', t.clock.now)).toEqual({ ok: false, reason: 'email_conflict' });
    expect(t.db.prepare('SELECT oidc_subject FROM users WHERE id = ?').get(maija.id)).toEqual({ oidc_subject: null });
  });
});

describe('suite agenda', () => {
  type Agenda = { contract: number; app: string; from: string; to: string; items: Item[] };
  const agenda = (t: TestApp, token: string | undefined, query: string, lang?: string) => suite(t, 'GET', `/api/suite/agenda${query}`, token, lang);

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await agenda(plain, 'x', `?from=${TODAY}&to=${TODAY}`)).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and the query', async () => {
    const { t, admin, token } = await adminApp();
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const q = `?from=${TODAY}&to=${TODAY}`;
    const none = await agenda(t, undefined, q);
    expect(none.statusCode).toBe(401);
    expect(none.headers['www-authenticate']).toMatch(/^Bearer/);
    expect((await agenda(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')), q)).statusCode).toBe(401);
    expect((await agenda(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)), q)).statusCode).toBe(403);
    const viewerToken = await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer'));
    expect((await agenda(t, viewerToken, q)).statusCode).toBe(200);
    await admin.patch(`/api/users/${viewer.userId}`, { disabled: true });
    expect((await agenda(t, viewerToken, q)).statusCode).toBe(403);

    for (const bad of [
      '',
      `?from=${TODAY}`,
      `?to=${TODAY}`,
      `?from=2026-02-30&to=2026-03-01`,
      `?from=${TODAY}&to=tomorrow`,
      `?from=2026-6-1&to=${TODAY}`,
      `?from=${TODAY}&to=${TODAY}&tz=Mars/Olympus_Mons`,
      `?from=${TODAY}&to=${TODAY}&tz=`,
      `?from=${TODAY}&to=${TODAY}&tz=%2B02:00`,
      `?from=${TODAY}&to=2026-06-09`,
      '?from=2026-06-01&to=2026-09-01',
    ]) {
      const res = await agenda(t, token, bad);
      expect(res.statusCode, bad).toBe(400);
      expect(res.json().error, bad).toBe('validation');
    }
    const longest = await agenda(t, token, '?from=2026-06-01&to=2026-08-31&tz=Europe/Helsinki');
    expect(longest.statusCode, longest.body).toBe(200);
    expect(longest.headers['cache-control']).toBe('no-store');
    expect(longest.json()).toEqual({ contract: 1, app: 'meeting-minutes', from: '2026-06-01', to: '2026-08-31', items: [] });
  });

  it('gives the feed’s agenda items of every day in the range, sorted, with the feed’s ids', async () => {
    const { t, admin } = await adminApp();
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const me = { name: 'Editor', userId: editor.userId };
    const meeting = async (body: Record<string, unknown>, participants: Record<string, unknown>[]) => {
      const res = await admin.post('/api/meetings', { title: 'Meeting', meetingDate: TODAY, ...body });
      expect(res.statusCode, res.body).toBe(201);
      const id = (res.json() as { id: number }).id;
      await admin.put(`/api/meetings/${id}/participants`, { items: participants });
      return id;
    };
    const first = await meeting({ title: 'First day', meetingDate: '2026-06-08', startTime: '09:00', endTime: '10:00' }, [me]);
    const before = await meeting({ title: 'Before the range', meetingDate: '2026-06-07', startTime: '23:30' }, [me]);
    const guest = await meeting({ title: 'As a guest', startTime: '08:00' }, [{ name: 'Guest', email: 'EDITOR@example.com' }]);
    const allDay = await meeting({ title: 'Strategy day', meetingDate: '2026-06-11' }, [me]);
    const late = await meeting({ title: 'Late call', meetingDate: '2026-06-12', startTime: '23:30', endTime: '23:45' }, [me]);
    await meeting({ title: 'After the range', meetingDate: '2026-06-13', startTime: '10:00' }, [me]);
    const others = await meeting({ title: 'Other team', startTime: '12:00' }, [{ name: 'Viewer', userId: viewer.userId }]);
    await meeting({ title: 'Called off', startTime: '13:00', status: 'cancelled' }, [me]);
    const archived = await meeting({ title: 'Archived', startTime: '14:00' }, [me]);
    await admin.post(`/api/meetings/${archived}/archive`);
    const action = async (body: Record<string, unknown>) => ((await admin.post(`/api/meetings/${others}/actions`, { title: 'Action', ...body })).json() as { id: number }).id;
    const dueFirst = await action({ title: 'Due on the first day', assigneeUserId: editor.userId, dueDate: '2026-06-08' });
    const dueLast = await action({ title: 'Due on the last day', assigneeUserId: editor.userId, dueDate: '2026-06-12' });
    await action({ title: 'Due after', assigneeUserId: editor.userId, dueDate: '2026-06-13' });
    await action({ title: 'Not mine', assigneeUserId: viewer.userId, dueDate: TODAY });
    await action({ title: 'Done', assigneeUserId: editor.userId, dueDate: TODAY, status: 'done' });

    const token = await provider.sign(person('sub-e', 'editor@example.com', CLIENT_ID, 'editor'));
    const res = await agenda(t, token, '?from=2026-06-08&to=2026-06-12&tz=Europe/Helsinki', 'en');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Agenda;
    expect(body).toMatchObject({ contract: 1, app: 'meeting-minutes', from: '2026-06-08', to: '2026-06-12' });
    expect(body.items.map((i) => [i.id, i.time])).toEqual([
      [`action:${dueFirst}:due`, '2026-06-08T00:00:00+03:00'],
      [`meeting:${first}`, '2026-06-08T09:00:00+03:00'],
      [`meeting:${guest}`, '2026-06-10T08:00:00+03:00'],
      [`meeting:${allDay}`, '2026-06-11T00:00:00+03:00'],
      [`action:${dueLast}:due`, '2026-06-12T00:00:00+03:00'],
      [`meeting:${late}`, '2026-06-12T23:30:00+03:00'],
    ]);
    expect(body.items.every((i) => i.kind === 'agenda')).toBe(true);
    expect(body.items[1]).toEqual({
      id: `meeting:${first}`,
      kind: 'agenda',
      time: '2026-06-08T09:00:00+03:00',
      end: '2026-06-08T10:00:00+03:00',
      allDay: false,
      title: 'First day',
      tone: 'neutral',
      url: `${PUBLIC_URL}/meetings/${first}`,
      mine: true,
    });

    // With scope=all the same items, word for word, as the feed's agenda items of each day.
    const all = (await agenda(t, token, '?from=2026-06-08&to=2026-06-12&tz=Europe/Helsinki&scope=all', 'en')).json() as Agenda;
    expect(all.items.length).toBeGreaterThan(body.items.length);
    const fromFeed = async (from: string, days: number, tz: string, lang: string) => {
      const items: Item[] = [];
      for (let d = 0; d < days; d += 1) {
        const feed = (await suite(t, 'GET', `/api/suite/feed?date=${addDays(from, d)}&tz=${tz}`, token, lang)).json() as { items: Item[] };
        items.push(...feed.items.filter((i) => i.kind === 'agenda'));
      }
      return items;
    };
    const sortById = (items: Item[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(sortById(all.items)).toEqual(sortById(await fromFeed('2026-06-08', 5, 'Europe/Helsinki', 'en')));

    // Another time zone and language: the late call moves out of the range, the meeting before it moves in.
    const tokyo = (await agenda(t, token, '?from=2026-06-08&to=2026-06-12&tz=Asia/Tokyo', 'fi')).json() as Agenda;
    expect(tokyo.items.map((i) => i.id)).toContain(`meeting:${before}`);
    expect(tokyo.items.map((i) => i.id)).not.toContain(`meeting:${late}`);
    expect(tokyo.items.find((i) => i.id === `action:${dueLast}:due`)!.title).toBe('Toimenpide erääntyy: Due on the last day');
    const allTokyo = (await agenda(t, token, '?from=2026-06-08&to=2026-06-12&tz=Asia/Tokyo&scope=all', 'fi')).json() as Agenda;
    expect(sortById(allTokyo.items)).toEqual(sortById(await fromFeed('2026-06-08', 5, 'Asia/Tokyo', 'fi')));
    const times = tokyo.items.map((i) => Date.parse(i.time));
    expect([...times].sort((a, b) => a - b)).toEqual(times);

    // Without tz: the app's own time zone.
    expect(((await agenda(t, token, '?from=2026-06-08&to=2026-06-12')).json() as Agenda).items).toEqual(body.items);
    // A single day.
    expect(((await agenda(t, token, `?from=${TODAY}&to=${TODAY}`)).json() as Agenda).items.map((i) => i.id)).toEqual([`meeting:${guest}`]);
  });

  it('matches the feed over the demo data and returns at most 500 items', async () => {
    const { t, token, callerId } = await adminApp();
    await suite(t, 'POST', '/api/suite/demo', token, 'en');
    const from = addDays(TODAY, -7);
    const body = (await agenda(t, token, `?from=${from}&to=${addDays(TODAY, 30)}&tz=Europe/Helsinki&scope=all`)).json() as Agenda;
    expect(body.items.length).toBeGreaterThan(10);
    const feedItems: Item[] = [];
    for (let d = 0; d <= 37; d += 1) {
      const feed = (await suite(t, 'GET', `/api/suite/feed?date=${addDays(from, d)}&tz=Europe/Helsinki`, token)).json() as { items: Item[] };
      feedItems.push(...feed.items.filter((i) => i.kind === 'agenda'));
    }
    const ids = body.items.map((i) => i.id);
    expect([...ids].sort()).toEqual(feedItems.map((i) => i.id).sort());

    // Many meetings: the first 500 by time.
    const insertMeeting = t.db.prepare("INSERT INTO meetings (title, meeting_date, start_time, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x')");
    const insertParticipant = t.db.prepare("INSERT INTO participants (meeting_id, position, name, user_id) VALUES (?, 0, 'Me', ?)");
    for (let i = 0; i < 520; i += 1) {
      const id = Number(insertMeeting.run(`Bulk ${i}`, addDays('2026-07-01', i % 20), `${String(8 + (i % 10)).padStart(2, '0')}:00`).lastInsertRowid);
      insertParticipant.run(id, callerId);
    }
    const many = (await agenda(t, token, '?from=2026-07-01&to=2026-07-31&tz=Europe/Helsinki')).json() as Agenda;
    expect(many.items).toHaveLength(500);
    const keys = many.items.map((i) => [Date.parse(i.time), i.id] as const);
    expect([...keys].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))).toEqual(keys);
    expect(many.items.at(-1)!.time.startsWith('2026-07-20')).toBe(true);
  });
});
