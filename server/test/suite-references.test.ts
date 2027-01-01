// The project and the customer of a meeting (SUITE_PROJECTS_URL, SUITE_DIRECTORY_URL): the calls to the other apps (fakes
// on local HTTP servers), how their answers are handled, what the meeting keeps, and the meetings of a customer for
// Customer Management. No network access.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { meetingToMarkdown } from '../src/export/markdown.ts';
import type { MeetingDetail } from '../src/services/meetings.ts';
import { exportDocument, importDocument } from '../src/services/suite-export.ts';
import { readReferences } from '../src/services/suite-references.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';
import { Client, makeApp, setupAdmin, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';

// ---- Fake apps -----------------------------------------------------------------------------------

interface Received {
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
}
type Answer = { status?: number; body?: unknown; raw?: string; location?: string };
interface FakeApp {
  url: string;
  received: Received[];
  /** Null leaves the request without an answer. */
  answer: Answer | null;
  close(): Promise<void>;
}

async function startApp(): Promise<FakeApp> {
  const fake: FakeApp = { url: '', received: [], answer: {}, close: () => Promise.resolve() };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    fake.received.push({ path: url.pathname, query: url.searchParams, headers: req.headers });
    if (!fake.answer) return;
    res.writeHead(fake.answer.status ?? 200, { 'Content-Type': 'application/json', ...(fake.answer.location ? { Location: fake.answer.location } : {}) });
    res.end(fake.answer.raw ?? JSON.stringify(fake.answer.body ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return fake;
}

const project = {
  id: 'project:5',
  code: 'P-2027-005',
  name: 'Club room renovation',
  status: 'active',
  customer: { app: 'customer-management', id: 'customer:12', name: 'Northwind Facilities Oy', businessId: '1234567-8' },
  url: 'https://projects.example.test/projects/5',
};
const projectsAnswer = (...items: unknown[]) => ({ body: { contract: 1, app: 'project-management', name: 'Project Management', items } });
const customer = { id: 'customer:12', name: 'Northwind Facilities Oy', businessId: '1234567-8', email: 'aino@example.com', url: 'https://customers.example.test/customers/12' };
const directoryAnswer = (app: string, ...items: unknown[]) => ({ body: { contract: 1, app, name: app, items } });

let provider: FakeProvider;
let projects: FakeApp;
let customers: FakeApp;
let quotes: FakeApp;
beforeAll(async () => {
  provider = await startProvider();
  [projects, customers, quotes] = await Promise.all([startApp(), startApp(), startApp()]);
});
afterAll(async () => {
  await Promise.all([provider, projects, customers, quotes].map((s) => s.close()));
});
afterEach(() => {
  for (const a of [projects, customers, quotes]) {
    a.received.length = 0;
    a.answer = {};
  }
});

// ---- App and sign-in -------------------------------------------------------------------------------

/** An address that refuses connections: an app that is down. */
const DOWN = 'http://127.0.0.1:1';

async function makeReferenceApp(env: Record<string, string> = {}): Promise<TestApp> {
  const config: Config = {
    ...loadConfig({
      NODE_ENV: 'test',
      OIDC_ISSUER: provider.issuer,
      OIDC_CLIENT_SECRET: 'test-secret',
      PUBLIC_URL,
      SUITE_PROJECTS_URL: `${projects.url}/`,
      SUITE_DIRECTORY_URL: `${customers.url}/, ${quotes.url}`,
      ...env,
    }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
  };
  const db = openDatabase(':memory:');
  const clock = { now: new Date() };
  return { app: await buildApp({ config, db, now: () => clock.now }), db, config, clock };
}

let seq = 0;
async function signIn(t: TestApp, role = 'editor') {
  const n = ++seq;
  const accessToken = `access-${n}`;
  const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/meetings' });
  const q = new URL(String(start.headers.location)).searchParams;
  const stateCookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${OIDC_COOKIE}=`))!;
  const idToken = await provider.sign({ ...person(`sub-r${n}`, `reference${n}@example.com`, CLIENT_ID, role), nonce: q.get('nonce') });
  provider.expectCode(`code-r${n}`, idToken, q.get('code_challenge')!, { accessToken, refreshToken: `refresh-${n}`, expiresIn: 300 });
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=code-r${n}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]! },
  });
  expect(callback.statusCode, callback.body).toBe(303);
  const client = new Client(t.app);
  client.cookie = ([] as string[]).concat(callback.headers['set-cookie'] ?? []).find((c) => c.startsWith('mm_session='))!.split(';')[0]!;
  return { client, accessToken };
}

async function meeting(c: Client, fields: Record<string, unknown> = {}): Promise<MeetingDetail> {
  const res = await c.post('/api/meetings', { title: 'Kick-off', meetingDate: '2026-12-14', ...fields });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

type Options = { signIn: boolean; sources: { app: string | null; name: string; state: string; items: { id: string; name: string; detail: string; url: string }[] }[] };
const options = async (c: Client, id: number, kind: 'project' | 'customer', q = ''): Promise<Options> => {
  const res = await c.get(`/api/meetings/${id}/${kind}/options?q=${encodeURIComponent(q)}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const choose = async (c: Client, id: number, kind: 'project' | 'customer', body: unknown): Promise<{ state: string; meeting?: MeetingDetail }> => {
  const res = await c.put(`/api/meetings/${id}/${kind}`, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
};
const CHOSEN_PROJECT = { app: 'project-management', id: 'project:5', name: 'Club room renovation', url: 'https://projects.example.test/projects/5' };
const CHOSEN_CUSTOMER = { app: 'customer-management', id: 'customer:12', name: 'Northwind Facilities Oy', url: 'https://customers.example.test/customers/12' };

// ---- Tests ----------------------------------------------------------------------------------------

describe('SUITE_PROJECTS_URL and SUITE_DIRECTORY_URL', () => {
  const base = { OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL };

  it('read one address of projects and one or more of customers, and need single sign-on', () => {
    const both = { SUITE_PROJECTS_URL: ' http://projects:8080/ ', SUITE_DIRECTORY_URL: 'http://customers:8080/, http://quotes:8080 ,http://customers:8080' };
    expect(loadConfig({ ...base, ...both })).toMatchObject({ suiteProjectsUrl: 'http://projects:8080', suiteDirectoryUrls: ['http://customers:8080', 'http://quotes:8080'] });
    expect(loadConfig(both)).toMatchObject({ suiteProjectsUrl: null, suiteDirectoryUrls: [] });
    expect(loadConfig(base)).toMatchObject({ suiteProjectsUrl: null, suiteDirectoryUrls: [] });
    expect(() => loadConfig({ ...base, SUITE_PROJECTS_URL: 'ftp://projects.example.test' })).toThrow(/SUITE_PROJECTS_URL/);
    expect(() => loadConfig({ ...base, SUITE_DIRECTORY_URL: 'customers:8080' })).toThrow(/SUITE_DIRECTORY_URL/);
  });

  it('without them the routes answer 404, nothing is asked, and meetings work as before', async () => {
    const t = await makeReferenceApp({ SUITE_PROJECTS_URL: '', SUITE_DIRECTORY_URL: '' });
    const { client } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteProjects: false, suiteCustomers: false });
    const m = await meeting(client);
    expect(m).toMatchObject({ project: null, customer: null });
    for (const kind of ['project', 'customer']) {
      expect((await client.get(`/api/meetings/${m.id}/${kind}/options`)).statusCode).toBe(404);
      expect((await client.put(`/api/meetings/${m.id}/${kind}`, { app: 'project-management', id: 'project:5' })).statusCode).toBe(404);
    }
    expect([...projects.received, ...customers.received]).toEqual([]);
  });

  it('one works without the other', async () => {
    const t = await makeReferenceApp({ SUITE_DIRECTORY_URL: '' });
    const { client } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteProjects: true, suiteCustomers: false });
  });
});

describe('the project of a meeting', () => {
  it('is searched with the person’s own token and kept as a copy with its id and link', async () => {
    const t = await makeReferenceApp();
    const { client, accessToken } = await signIn(t);
    const m = await meeting(client);
    projects.answer = projectsAnswer(project, { ...project, id: 'project:6', name: 'Roof', customer: null });
    expect(await options(client, m.id, 'project', ' club ')).toEqual({
      signIn: false,
      sources: [
        {
          app: 'project-management',
          name: 'Project Management',
          state: 'ok',
          items: [
            { id: 'project:5', name: 'Club room renovation', detail: 'P-2027-005 · Northwind Facilities Oy', businessId: '', url: CHOSEN_PROJECT.url },
            { id: 'project:6', name: 'Roof', detail: 'P-2027-005', businessId: '', url: CHOSEN_PROJECT.url },
          ],
        },
      ],
    });
    expect(projects.received[0]).toMatchObject({ path: '/api/suite/projects', headers: { authorization: `Bearer ${accessToken}`, 'accept-language': 'en' } });
    expect(Object.fromEntries(projects.received[0]!.query)).toEqual({ q: 'club', limit: '20' });

    // The browser gives only the ids: the name and the link are what the app gives now.
    const chosen = await choose(client, m.id, 'project', { app: 'project-management', id: 'project:5', q: 'club', name: 'Forged', url: 'https://evil.example/' });
    expect(chosen).toMatchObject({ state: 'ok', meeting: { project: CHOSEN_PROJECT, customer: null } });
    expect(customers.received).toEqual([]);

    // Later changes there, and changes to the meeting here, leave the copy as it is.
    projects.answer = projectsAnswer({ ...project, name: 'Renamed' });
    const saved = await client.put(`/api/meetings/${m.id}`, { title: 'Kick-off meeting', meetingDate: '2026-12-15' });
    expect(saved.json()).toMatchObject({ title: 'Kick-off meeting', project: CHOSEN_PROJECT });

    // The meeting is found by its project, and the minutes tell it.
    expect((await client.get('/api/meetings?q=club%20room')).json()).toMatchObject({ total: 1 });
    expect(meetingToMarkdown(saved.json(), 'fi', '')).toContain('| **Projekti** | Club room renovation |');
    expect((await client.get(`/api/meetings/${m.id}/export.pdf`)).statusCode).toBe(200);

    // A copy of the meeting is about the same project.
    const copy = (await client.post(`/api/meetings/${m.id}/duplicate`, {})).json() as MeetingDetail;
    expect(copy.project).toEqual(CHOSEN_PROJECT);

    const removed = await client.delete(`/api/meetings/${m.id}/project`);
    expect(removed.json()).toMatchObject({ state: 'ok', meeting: { project: null } });
    expect((await client.get(`/api/meetings/${copy.id}`)).json()).toMatchObject({ project: CHOSEN_PROJECT });
  });

  it('that is gone, or an answer of another app, changes nothing', async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    projects.answer = projectsAnswer(project);
    expect(await choose(client, m.id, 'project', { app: 'project-management', id: 'project:99', q: '' })).toEqual({ state: 'not_found' });
    projects.answer = directoryAnswer('timesheet', project);
    expect(await choose(client, m.id, 'project', { app: 'timesheet', id: 'project:5', q: '' })).toEqual({ state: 'unavailable' });
    expect((await client.get(`/api/meetings/${m.id}`)).json()).toMatchObject({ project: null });
    expect((await client.put(`/api/meetings/${m.id}/project`, { app: 'project-management', id: 'not an id' })).statusCode).toBe(400);
    expect((await client.get(`/api/meetings/${m.id}/project/options?q=${'x'.repeat(101)}`)).statusCode).toBe(400);
    expect((await client.get('/api/meetings/999/project/options')).statusCode).toBe(404);
  });

  it('is not for viewers to choose or remove', async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    projects.answer = projectsAnswer(project);
    await choose(client, m.id, 'project', { app: 'project-management', id: 'project:5', q: '' });
    projects.received.length = 0;
    const viewer = (await signIn(t, 'viewer')).client;
    expect((await viewer.get(`/api/meetings/${m.id}/project/options`)).statusCode).toBe(403);
    expect((await viewer.put(`/api/meetings/${m.id}/project`, { app: 'project-management', id: 'project:5' })).statusCode).toBe(403);
    expect((await viewer.delete(`/api/meetings/${m.id}/project`)).statusCode).toBe(403);
    expect((await new Client(t.app).get(`/api/meetings/${m.id}/project/options`)).statusCode).toBe(401);
    expect((await viewer.get(`/api/meetings/${m.id}`)).json()).toMatchObject({ project: CHOSEN_PROJECT });
    expect(projects.received).toEqual([]);
  });
});

describe('the customer of a meeting', () => {
  it('comes from several directories, shown by app in the order of the setting', async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    // Both apps have a customer:12, and they are different customers.
    customers.answer = directoryAnswer('customer-management', customer);
    quotes.answer = directoryAnswer('quotation-calculator', { ...customer, name: 'Pine Valley Cleaning', businessId: '', url: 'https://quotes.example.test/customers/12' });
    const found = await options(client, m.id, 'customer', 'n');
    expect(found.sources.map((s) => [s.app, s.name, s.items[0]?.name, s.items[0]?.detail])).toEqual([
      ['customer-management', 'Customer Management', 'Northwind Facilities Oy', '1234567-8'],
      ['quotation-calculator', 'Quotation Calculator', 'Pine Valley Cleaning', ''],
    ]);
    expect(customers.received[0]).toMatchObject({ path: '/api/suite/directory' });

    expect(await choose(client, m.id, 'customer', { app: 'quotation-calculator', id: 'customer:12', q: 'n' })).toMatchObject({
      meeting: { customer: { app: 'quotation-calculator', name: 'Pine Valley Cleaning', url: 'https://quotes.example.test/customers/12' } },
    });
    expect(await choose(client, m.id, 'customer', { app: 'customer-management', id: 'customer:12', q: 'n' })).toMatchObject({ meeting: { customer: CHOSEN_CUSTOMER, project: null } });
  });

  it('one app that fails does not hide the other', async () => {
    const t = await makeReferenceApp({ SUITE_DIRECTORY_URL: `${DOWN},${quotes.url}` });
    const { client } = await signIn(t);
    const m = await meeting(client);
    quotes.answer = directoryAnswer('quotation-calculator', customer);
    expect((await options(client, m.id, 'customer')).sources.map((s) => [s.app, s.state, s.items.length])).toEqual([
      [null, 'unavailable', 0],
      ['quotation-calculator', 'ok', 1],
    ]);
    expect(await choose(client, m.id, 'customer', { app: 'quotation-calculator', id: 'customer:12', q: '' })).toMatchObject({ state: 'ok' });
    expect(await choose(client, m.id, 'customer', { app: 'customer-management', id: 'customer:12', q: '' })).toEqual({ state: 'unavailable' });
  });
});

describe('answers that are not as agreed', () => {
  it('every failure is a calm state, and the meeting stays as it was', { timeout: 20_000 }, async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    const cases: [string, Answer | null, string][] = [
      ['401', { status: 401, body: { error: 'invalid_token' } }, 'sign_in'],
      ['403', { status: 403, body: { error: 'forbidden' } }, 'forbidden'],
      ['404', { status: 404, body: { error: 'not_found' } }, 'unsupported'],
      ['503', { status: 503, body: { error: 'unavailable' } }, 'unavailable'],
      ['a redirect', { status: 302, location: `${quotes.url}/elsewhere` }, 'unavailable'],
      ['not JSON', { raw: '<html>' }, 'unavailable'],
      ['not the contract', { body: { hello: 'world' } }, 'unavailable'],
      ['too large', { body: { ...projectsAnswer(project).body, filler: 'x'.repeat(1_100_000) } }, 'unavailable'],
      ['no answer in 5 seconds', null, 'unavailable'],
    ];
    for (const [what, answer, state] of cases) {
      projects.answer = answer;
      if (state === 'sign_in') expect(await options(client, m.id, 'project'), what).toEqual({ signIn: true, sources: [] });
      else if (answer) expect((await options(client, m.id, 'project')).sources, what).toMatchObject([{ app: null, name: '127.0.0.1', state, items: [] }]);
      expect(await choose(client, m.id, 'project', { app: 'project-management', id: 'project:5', q: '' }), what).toEqual({ state });
    }
    expect(quotes.received).toEqual([]);
    expect((await client.get(`/api/meetings/${m.id}`)).json()).toMatchObject({ project: null, updatedAt: m.updatedAt });
  });

  it('a link to a foreign address is not kept, but the record can be chosen', async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    for (const url of ['https://projects.evil.example/projects/5', 'javascript:alert(1)', 'https://user@projects.example.test/5', `https://projects.example.test/${'x'.repeat(500)}`, 42]) {
      projects.answer = projectsAnswer({ ...project, url });
      expect(await choose(client, m.id, 'project', { app: 'project-management', id: 'project:5', q: '' })).toMatchObject({ meeting: { project: { ...CHOSEN_PROJECT, url: '' } } });
    }
  });

  it('records that are not valid are left out one by one, and text is plain text', () => {
    const link = () => null;
    const answer = readReferences(
      'project',
      projectsAnswer(
        { ...project, id: 'bad id' },
        { ...project, id: 'a', name: '' },
        { ...project, id: 'b', name: 'x'.repeat(201) },
        { ...project, id: 'c', name: ' <b>Line</b>\ntwo ', code: 7, customer: 'x' },
        { ...project, id: 'c', name: 'The same id again' },
        'text',
        null,
      ).body,
      link,
    );
    expect(answer).toEqual({ app: 'project-management', items: [{ id: 'c', name: '<b>Line</b> two', detail: '', businessId: '', url: '' }] });
    expect(readReferences('customer', directoryAnswer('contract-reminder', ...Array.from({ length: 60 }, (_, i) => ({ ...customer, id: `c${i}` }))).body, link)?.items).toHaveLength(50);
    expect(readReferences('customer', { contract: 2, app: 'customer-management', items: [] }, link)).toBeNull();
    expect(readReferences('customer', { contract: 1, app: 'Customer Management', items: [] }, link)).toBeNull();
    expect(readReferences('project', directoryAnswer('timesheet').body, link)).toBeNull();
  });
});

describe('GET /api/suite/customer-records', () => {
  const ask = (t: TestApp, token: string | null, query: string, language = 'en') =>
    t.app.inject({ method: 'GET', url: `/api/suite/customer-records${query}`, headers: { 'accept-language': language, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  const access = (role = 'viewer') => provider.sign({ ...person(`sub-c${++seq}`, `records${seq}@example.com`, CLIENT_ID, role) });

  /** Meetings of the customer by the reference and by the business ID, and others that are not theirs. */
  async function filled() {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const pick = async (title: string, meetingDate: string, app: string, record: Record<string, unknown>) => {
      const m = await meeting(client, { title, meetingDate });
      const [source, other] = app === 'customer-management' ? [customers, quotes] : [quotes, customers];
      source.answer = directoryAnswer(app, record);
      other.answer = directoryAnswer(app === 'customer-management' ? 'quotation-calculator' : 'customer-management');
      expect(await choose(client, m.id, 'customer', { app, id: record.id, q: '' })).toMatchObject({ state: 'ok' });
      return m.id;
    };
    const ids = {
      reference: await pick('By the reference', '2026-12-01', 'customer-management', { ...customer, businessId: '' }),
      business: await pick('By the business ID', '2026-12-20', 'quotation-calculator', { ...customer, id: 'customer:3', businessId: 'fi 1234567-8' }),
      sameId: await pick('The same id in another app', '2026-12-21', 'quotation-calculator', { ...customer, businessId: '' }),
      sameName: await pick('Only the same name', '2026-12-22', 'customer-management', { ...customer, id: 'customer:13', businessId: '7654321-0' }),
    };
    await meeting(client, { title: 'Northwind Facilities Oy' });
    return { t, client, ids };
  }

  it('gives the meetings of the customer, newest first, by the reference or the business ID and never by the name', async () => {
    const { t, client, ids } = await filled();
    await client.post(`/api/meetings/${ids.reference}/archive`);
    const token = await access();
    const res = await ask(t, token, '?customer=customer:12&businessId=FI1234567-8', 'fi');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      contract: 1,
      app: 'meeting-minutes',
      name: 'Kokousmuistio',
      total: 2,
      items: [
        { id: `meeting:${ids.business}`, kind: 'meeting', title: 'By the business ID', status: 'planned', statusText: 'Suunniteltu', date: '2026-12-20', url: `${PUBLIC_URL}/meetings/${ids.business}` },
        { id: `meeting:${ids.reference}`, kind: 'meeting', title: 'By the reference', status: 'planned', statusText: 'Suunniteltu (Arkistoitu)', date: '2026-12-01', url: `${PUBLIC_URL}/meetings/${ids.reference}` },
      ],
    });
    // `total` tells how many there are also when fewer are given.
    expect((await ask(t, token, '?customer=customer:12&businessId=fi%201234567-8&limit=1')).json()).toMatchObject({ total: 2, items: [{ id: `meeting:${ids.business}` }] });
    // Without a business ID only the reference counts; an empty one is never the same as another empty one.
    expect((await ask(t, token, '?customer=customer:12&businessId=%20')).json()).toMatchObject({ total: 1, items: [{ id: `meeting:${ids.reference}`, statusText: 'Planned (Archived)' }] });
    expect((await ask(t, token, '?customer=customer:99')).json()).toMatchObject({ total: 0, items: [] });
    // When the customer is removed from the meeting, its business ID goes too.
    await client.delete(`/api/meetings/${ids.business}/customer`);
    expect((await ask(t, token, '?customer=customer:12&businessId=FI1234567-8')).json()).toMatchObject({ total: 1 });
  });

  it('gives also the meetings of the other records of the customer', async () => {
    const { t, ids } = await filled();
    const token = await access();
    const found = async (refs: string, more = '') => {
      const res = await ask(t, token, `?customer=customer:12&refs=${refs}${more}`);
      expect(res.statusCode, res.body).toBe(200);
      const { total, items } = res.json() as { total: number; items: { id: string }[] };
      expect(items, refs).toHaveLength(total);
      return items.map((i) => Number(i.id.split(':')[1]));
    };
    expect(await found('')).toEqual([ids.reference]);
    // The record in another app that the meeting refers to, and a customer that was merged into this one.
    expect(await found('quotation-calculator/customer:12')).toEqual([ids.sameId, ids.reference]);
    expect(await found('quotation-calculator%2Fcustomer%3A3%2Ccustomer-management%2Fcustomer%3A13')).toEqual([ids.sameName, ids.business, ids.reference]);
    // A meeting that belongs for several reasons is there once.
    expect(await found('quotation-calculator/customer:3,customer-management/customer:12', '&businessId=FI1234567-8')).toEqual([ids.business, ids.reference]);
    // The same id in another app is another record.
    expect(await found('contract-reminder/customer:3,timesheet/customer:12,customer-management/customer:3')).toEqual([ids.reference]);
    expect(await found(Array.from({ length: 50 }, (_, i) => `timesheet/customer:${i + 1}`).join(','))).toEqual([ids.reference]);
  });

  it('checks the token, the role and the query', async () => {
    const t = await makeReferenceApp();
    const missing = await ask(t, null, '?customer=customer:12&refs=quotation-calculator/customer:3');
    expect([missing.statusCode, missing.json().error, missing.headers['www-authenticate']]).toEqual([401, 'unauthorized', 'Bearer']);
    const bad = await ask(t, 'not.a.token', '?customer=customer:12', 'fi');
    expect([bad.statusCode, bad.json()]).toEqual([401, { error: 'invalid_token', message: 'Kirjaudu uudelleen: käyttöoikeustunnus ei kelpaa.' }]);
    const none = await ask(t, await access('supervisor'), '?customer=customer:12');
    expect([none.statusCode, none.json().error]).toEqual([403, 'forbidden']);
    const token = await access();
    const many = Array.from({ length: 51 }, (_, i) => `timesheet/customer:${i + 1}`).join(',');
    const badRefs = ['customer:3', 'timesheet/', '/customer:3', 'Timesheet/customer:3', 'timesheet/customer%203', 'timesheet/customer:3/4', 'timesheet/customer:3%0A', 'timesheet/customer:3,', many, 'a/b&refs=a/c'];
    for (const query of ['', '?customer=', '?customer=not%20an%20id', '?customer=a&customer=b', '?customer=a&limit=0', '?customer=a&limit=51', '?customer=a&limit=x', `?customer=a&businessId=${'1'.repeat(51)}`, ...badRefs.map((refs) => `?customer=a&refs=${refs}`)]) {
      const res = await ask(t, token, query);
      expect([res.statusCode, res.json().error], query).toEqual([400, 'validation']);
    }
    // The other suite endpoints answer as before.
    expect((await t.app.inject({ method: 'GET', url: '/api/suite/summary' })).json()).toEqual({ error: 'unauthenticated', message: 'Bearer token required' });
  });

  it('is not there without single sign-on', async () => {
    const t = await makeApp();
    await setupAdmin(t.app);
    expect((await ask(t, 'x.y.z', '?customer=customer:12')).statusCode).toBe(404);
  });
});

describe('export and import', () => {
  const load = (document: unknown, urlRewrites: { from: string; to: string }[] = []) => {
    const db = openDatabase(':memory:');
    importDocument({ db, now: () => new Date() }, { contract: 1, exportId: `export-${++seq}`, document, urlRewrites });
    return db;
  };

  it('keep the project and the customer, rewrite their links and read older documents', async () => {
    const t = await makeReferenceApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    projects.answer = projectsAnswer(project);
    customers.answer = directoryAnswer('customer-management', customer);
    await choose(client, m.id, 'project', { app: 'project-management', id: 'project:5', q: '' });
    await choose(client, m.id, 'customer', { app: 'customer-management', id: 'customer:12', q: '' });

    const doc = exportDocument({ db: t.db, now: () => new Date() });
    const fields = {
      projectApp: 'project-management', projectId: 'project:5', projectName: 'Club room renovation', projectUrl: 'https://projects.example.test/projects/5',
      customerApp: 'customer-management', customerId: 'customer:12', customerName: 'Northwind Facilities Oy', customerBusinessId: '1234567-8',
      customerUrl: 'https://customers.example.test/customers/12',
    };
    expect(doc.data.meetings).toEqual([expect.objectContaining(fields)]);

    const db = load(doc, [
      { from: 'https://projects.example.test', to: 'https://projects.example.org' },
      { from: 'https://customers.example.test', to: 'https://customers.example.org' },
    ]);
    expect(db.prepare('SELECT project_id, project_url, customer_id, customer_business_id, customer_url FROM meetings').get()).toEqual({
      project_id: 'project:5', project_url: 'https://projects.example.org/projects/5',
      customer_id: 'customer:12', customer_business_id: '1234567-8', customer_url: 'https://customers.example.org/customers/12',
    });

    const changed = (change: (row: Record<string, unknown>) => void) => {
      const copy = structuredClone(doc) as unknown as { data: { meetings: Record<string, unknown>[] } };
      change(copy.data.meetings[0]!);
      return copy;
    };
    const older = load(changed((row) => [...Object.keys(fields), 'sourceApp', 'sourceId'].forEach((k) => delete row[k])));
    expect(older.prepare('SELECT title, project_id, customer_id FROM meetings').get()).toEqual({ title: 'Kick-off', project_id: '', customer_id: '' });
    for (const [field, value] of [['projectId', ''], ['projectName', ''], ['projectUrl', 'javascript:alert(1)'], ['customerApp', ''], ['customerId', 'not an id'], ['customerBusinessId', 'x'.repeat(51)]] as const)
      expect(() => load(changed((row) => (row[field] = value))), field).toThrow();
  });
});
