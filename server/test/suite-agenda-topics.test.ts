// Agenda topics from the upcoming items of other Business Suite apps (SUITE_AGENDA_URLS): the calls to their
// agenda endpoints (fakes on local HTTP servers), how their answers are handled, and the topics made of them. No
// network access.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { addDays, localDate } from '../src/services/dates.ts';
import { agendaRange, appOrigins, cleanText, itemLink, readAgenda } from '../src/services/suite-agenda-topics.ts';
import { exportDocument, importDocument } from '../src/services/suite-export.ts';
import { nameForUrl } from '../src/services/suite-calls.ts';
import { Client, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';
const TZ = 'Europe/Helsinki';
const TODAY = localDate(new Date());
/** The meeting of most tests is a week from today; the picker asks from today to two weeks after it. */
const MEETING_DATE = addDays(TODAY, 7);
const day = (n: number) => addDays(TODAY, n);
/** Midday of a day in Helsinki, as the other apps give times. */
const noon = (n: number) => `${day(n)}T12:00:00+02:00`;
const NUL = String.fromCharCode(0);
const LINE_SEPARATOR = String.fromCharCode(0x2028);

// ---- Fake apps -----------------------------------------------------------------------------------

interface Received {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
}
type Answer = { status: number; body?: unknown; raw?: string };

interface FakeApp {
  url: string;
  received: Received[];
  answer: Answer | ((r: Received) => Answer) | null;
  close(): Promise<void>;
}

async function startApp(): Promise<FakeApp> {
  const fake: FakeApp = {
    url: '',
    received: [],
    answer: null,
    close: () => Promise.resolve(),
  };
  const server: Server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const r: Received = { method: req.method ?? '', path: url.pathname, query: url.searchParams, headers: req.headers };
      fake.received.push(r);
      const a = r.path === '/api/suite/agenda' && fake.answer ? (typeof fake.answer === 'function' ? fake.answer(r) : fake.answer) : { status: 404, body: { error: 'not_found', message: 'Not found' } };
      res.writeHead(a.status, { 'Content-Type': 'application/json' });
      res.end(a.raw ?? JSON.stringify(a.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}

const item = (id: string, title: string, n: number, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'agenda',
  time: `${day(n)}T00:00:00+02:00`,
  allDay: true,
  title,
  detail: 'Cleaning Ltd · Owner: Aino Example',
  tone: 'warning',
  url: `https://contracts.example.test/contracts/${id.split(':')[1]}`,
  ...extra,
});

const contractsAgenda = (r: Received) => ({
  status: 200,
  body: {
    contract: 1,
    app: 'contract-reminder',
    from: r.query.get('from'),
    to: r.query.get('to'),
    items: [
      item('deadline:5:notice:x', 'Notice deadline: Cleaning contract', 3),
      item('deadline:6:expiry:x', 'Contract ends: Office lease', 10, { detail: undefined, tone: 'danger' }),
    ],
  },
});

const equipmentAgenda = {
  status: 200,
  body: {
    contract: 1,
    app: 'equipment-checkout',
    items: [
      {
        id: 'loan:12',
        kind: 'agenda',
        time: noon(1),
        allDay: false,
        title: 'Loan due back: Projector',
        tone: 'danger',
        url: 'https://equipment.example.test/loans/12',
      },
    ],
  },
};

let provider: FakeProvider;
let contracts: FakeApp;
let equipment: FakeApp;

beforeAll(async () => {
  provider = await startProvider();
  contracts = await startApp();
  equipment = await startApp();
});
afterAll(async () => {
  await Promise.all([provider.close(), contracts.close(), equipment.close()]);
});
afterEach(() => {
  for (const a of [contracts, equipment]) {
    a.received.length = 0;
    a.answer = null;
  }
});

// ---- App and sign-in -------------------------------------------------------------------------------

/** An address that refuses connections: an app that is down. */
const DOWN = 'http://127.0.0.1:1';

function config(env: Record<string, string> = {}): Config {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      OIDC_ISSUER: provider.issuer,
      OIDC_CLIENT_SECRET: 'test-secret',
      PUBLIC_URL,
      SUITE_AGENDA_URLS: `${contracts.url}/,${equipment.url}`,
      ...env,
    }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
  };
}

async function makeAgendaApp(env: Record<string, string> = {}): Promise<TestApp> {
  const c = config(env);
  const db = openDatabase(':memory:');
  const clock = { now: new Date() };
  const app = await buildApp({ config: c, db, now: () => clock.now });
  return { app, db, config: c, clock };
}

let seq = 0;
/** Signs in by single sign-on and returns a client with the session and the access token it carries. */
async function signIn(t: TestApp, roles: string[] = ['editor']) {
  const n = ++seq;
  const issued = { accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 300 };
  const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/meetings' });
  const q = new URL(String(start.headers.location)).searchParams;
  const stateCookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${OIDC_COOKIE}=`))!;
  const idToken = await provider.sign({ ...person(`sub-a${n}`, `agenda${n}@example.com`, CLIENT_ID, ...roles), nonce: q.get('nonce') });
  provider.expectCode(`code-a${n}`, idToken, q.get('code_challenge')!, issued);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=code-a${n}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]! },
  });
  expect(callback.statusCode, callback.body).toBe(303);
  const session = ([] as string[]).concat(callback.headers['set-cookie'] ?? []).find((c) => c.startsWith('mm_session='))!;
  const client = new Client(t.app);
  client.cookie = session.split(';')[0]!;
  return { client, token: issued.accessToken };
}

async function meeting(c: Client, fields: Record<string, unknown> = {}) {
  const res = await c.post('/api/meetings', { title: 'Management team meeting', meetingDate: MEETING_DATE, ...fields });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: number };
}

type Upcoming = {
  signIn: boolean;
  from: string;
  to: string;
  sources: { app: string | null; name: string; state: string; items: { id: string; title: string; detail: string; date: string; url: string | null; added: boolean }[] }[];
};
type Added = {
  state: string;
  signIn: boolean;
  results: { app: string; id: string; state: string }[];
  meeting: { agenda: { id: number; title: string; source: { app: string; appName: string; itemId: string; url: string } | null }[] };
};

const upcoming = async (c: Client, id: number) => {
  const res = await c.get(`/api/meetings/${id}/agenda/suite-items`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Upcoming;
};
const add = async (c: Client, id: number, items: { app: string; id: string }[]) => {
  const res = await c.post(`/api/meetings/${id}/agenda/suite-items`, { items });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Added;
};

// ---- Tests ----------------------------------------------------------------------------------------

describe('SUITE_AGENDA_URLS', () => {
  const base = { OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL };

  it('reads base URLs without trailing slashes, drops duplicates and this app itself', () => {
    const c = loadConfig({
      ...base,
      SUITE_AGENDA_URLS: ' http://contracts:8080/ ,http://meetings:3000,http://meeting-minutes:3000, https://meetings.example.test/,http://contracts:8080,http://equipment:8080',
    });
    expect(c.suiteAgendaUrls).toEqual(['http://contracts:8080', 'http://equipment:8080']);
  });

  it('is off without single sign-on and when empty, and refuses what is not an http(s) address', () => {
    expect(loadConfig({ SUITE_AGENDA_URLS: 'http://contracts:8080' }).suiteAgendaUrls).toEqual([]);
    expect(loadConfig({ ...base, SUITE_AGENDA_URLS: ' , ' }).suiteAgendaUrls).toEqual([]);
    expect(() => loadConfig({ ...base, SUITE_AGENDA_URLS: 'ftp://contracts.example.test' })).toThrow(/SUITE_AGENDA_URLS must start with https:\/\/ or http:\/\//);
    const many = Array.from({ length: 21 }, (_, i) => `http://app${i}:8080`).join(',');
    expect(() => loadConfig({ ...base, SUITE_AGENDA_URLS: many })).toThrow(/at most 20 apps/);
  });

  it('names the suite’s apps by their host names', () => {
    expect(nameForUrl('http://contracts:8080', 'en')).toBe('Contract Reminder');
    expect(nameForUrl('http://equipment:8080', 'en')).toBe('Equipment Checkout');
    expect(nameForUrl('http://handover-log:8080', 'en')).toBe('Handover Log');
    expect(nameForUrl('http://staff:8080', 'en')).toBe('Staff Manager');
    expect(nameForUrl('http://timesheet:8080', 'en')).toBe('Timesheet');
    expect(nameForUrl('http://10.0.0.7:8080', 'en')).toBe('10.0.0.7');
    expect(nameForUrl('http://contracts:8080', 'fi')).toBe('Sopimusmuistuttaja');
    expect(nameForUrl('http://staff:8080', 'fi')).toBe('Henkilöstö');
  });
});

describe('feature hidden', () => {
  it('hides the feature without the setting: the routes answer 404 and nothing is asked', async () => {
    const t = await makeAgendaApp({ SUITE_AGENDA_URLS: '' });
    const { client } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteAgenda: false });
    const m = await meeting(client);
    expect((await client.get(`/api/meetings/${m.id}/agenda/suite-items`)).statusCode).toBe(404);
    expect((await client.post(`/api/meetings/${m.id}/agenda/suite-items`, { items: [{ app: 'contract-reminder', id: 'deadline:5:notice:x' }] })).statusCode).toBe(404);
    expect(contracts.received).toEqual([]);
  });

  it('hides the feature without single sign-on', async () => {
    const c: Config = { ...loadConfig({ NODE_ENV: 'test', SUITE_AGENDA_URLS: contracts.url }), databasePath: ':memory:', clientDir: null, cookieSecure: false };
    const app = await buildApp({ config: c, db: openDatabase(':memory:') });
    const admin = await setupAdmin(app);
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ suiteAgenda: false });
    const m = (await admin.post('/api/meetings', { title: 'Weekly meeting', meetingDate: MEETING_DATE })).json() as { id: number };
    expect((await admin.get(`/api/meetings/${m.id}/agenda/suite-items`)).statusCode).toBe(404);
    expect(contracts.received).toEqual([]);
  });
});

describe('the range of days', () => {
  it('runs from today to two weeks after the meeting, within the 92 days of the contract', () => {
    expect(agendaRange('2026-12-20', '2026-12-13')).toEqual({ from: '2026-12-13', to: '2027-01-03' });
    // A meeting in the past: from its own day.
    expect(agendaRange('2026-12-01', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    // A meeting far ahead: the 92 days that end two weeks after it.
    expect(agendaRange('2027-06-01', '2026-12-13')).toEqual({ from: '2027-03-16', to: '2027-06-15' });
  });
});

describe('untrusted answers', () => {
  const range = { from: day(0), to: day(21) };
  const keep = (_app: string, url: unknown) => (typeof url === 'string' ? url : null);

  it('accepts only a contract 1 agenda and leaves out items that are not valid, one by one', () => {
    expect(readAgenda({ contract: 2, app: 'contract-reminder', items: [] }, range, TZ, keep)).toBeNull();
    expect(readAgenda({ contract: 1, app: 'Contract Reminder', items: [] }, range, TZ, keep)).toBeNull();
    expect(readAgenda({ contract: 1, app: 'contract-reminder', items: {} }, range, TZ, keep)).toBeNull();
    expect(readAgenda([], range, TZ, keep)).toBeNull();

    const good = item('deadline:5:notice:x', 'Notice deadline: Cleaning contract', 3);
    const answer = readAgenda(
      {
        contract: 1,
        app: 'contract-reminder',
        items: [
          good,
          { ...good, id: 'deadline:5:notice:x', title: 'The same id again' },
          { ...good, id: 'bad id' },
          { ...good, id: 'x'.repeat(81) },
          { ...good, id: 'a', kind: 'activity' },
          { ...good, id: 'b', time: 'tomorrow' },
          { ...good, id: 'c', allDay: 'yes' },
          { ...good, id: 'd', title: '' },
          { ...good, id: 'e', title: 'x'.repeat(161) },
          { ...good, id: 'f', detail: 'x'.repeat(201) },
          { ...good, id: 'g', detail: 42 },
          { ...good, id: 'h', time: `${day(-1)}T12:00:00+02:00` },
          { ...good, id: 'i', time: `${day(22)}T12:00:00+02:00` },
          { ...good, id: 'j', title: `  Line\nbreak${NUL}and${LINE_SEPARATOR}<b>tags</b>  `, tone: 'purple', detail: null },
          'not an item',
          null,
        ],
      },
      range,
      TZ,
      keep,
    );
    expect(answer?.app).toBe('contract-reminder');
    // Sorted by time, then by title.
    expect(answer?.items.map((i) => i.id)).toEqual(['j', 'deadline:5:notice:x']);
    // Control characters become spaces; the text is kept as text (the web client escapes it).
    expect(answer?.items[0]).toMatchObject({ title: 'Line break and <b>tags</b>', detail: '', tone: 'neutral', date: day(3), allDay: true });
    expect(cleanText(`a${String.fromCharCode(0x85)}b`, 10)).toBe('a b');
  });

  it('keeps a link only when it is http(s) and points to the app’s own address', () => {
    const origins = appOrigins('http://contracts:8080', 'contract-reminder', 'https://meetings.example.com');
    expect(origins).toEqual(['http://contracts:8080', 'https://contracts.example.com']);
    expect(itemLink('https://contracts.example.com/contracts/5', origins)).toBe('https://contracts.example.com/contracts/5');
    expect(itemLink('http://contracts:8080/contracts/5', origins)).toBe('http://contracts:8080/contracts/5');
    expect(itemLink('https://documents.example.com/documents/5', origins)).toBeNull();
    expect(itemLink('https://contracts.example.com.evil.test/x', origins)).toBeNull();
    expect(itemLink('https://user:pw@contracts.example.com/x', origins)).toBeNull();
    expect(itemLink('javascript:alert(1)', origins)).toBeNull();
    expect(itemLink(`https://contracts.example.com/${'x'.repeat(500)}`, origins)).toBeNull();
    expect(itemLink(42, origins)).toBeNull();
    // An app that is not a JSP-IT app, or this app without a public address in a domain: only its own address.
    expect(appOrigins('http://10.0.0.7:8080', 'other-app', 'https://meetings.example.com')).toEqual(['http://10.0.0.7:8080']);
    expect(appOrigins('http://contracts:8080', 'contract-reminder', 'http://localhost:3000')).toEqual(['http://contracts:8080']);
    expect(appOrigins('http://contracts:8080', 'contract-reminder', 'http://meetings.example.com:8443')).toEqual(['http://contracts:8080', 'http://contracts.example.com:8443']);
  });

  it('expects the same beginning in the names of the other apps as in its own', () => {
    const origins = appOrigins('http://contracts:8080', 'contract-reminder', 'https://acme-meetings.example.com');
    expect(origins).toEqual(['http://contracts:8080', 'https://contracts.example.com', 'https://acme-contracts.example.com']);
    expect(itemLink('https://acme-contracts.example.com/contracts/5', origins)).toBe('https://acme-contracts.example.com/contracts/5');
    expect(itemLink('https://other-contracts.example.com/contracts/5', origins)).toBeNull();
    expect(itemLink('https://acme-documents.example.com/documents/5', origins)).toBeNull();
    expect(appOrigins('http://contracts:8080', 'contract-reminder', 'https://a-b-meetings.example.com:8443')).toContain('https://a-b-contracts.example.com:8443');
    // A name that only looks like it has the app's own name at its end.
    expect(appOrigins('http://contracts:8080', 'contract-reminder', 'https://allmeetings.example.com')).toEqual(['http://contracts:8080', 'https://contracts.example.com']);
  });
});

describe('the upcoming items of the other apps', () => {
  it('asks every app in parallel with the person’s own token and lists their items by app', async () => {
    const t = await makeAgendaApp();
    const { client, token } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteAgenda: true });
    contracts.answer = contractsAgenda;
    equipment.answer = equipmentAgenda;
    const m = await meeting(client);
    const answer = await upcoming(client, m.id);

    expect(answer).toMatchObject({ signIn: false, from: TODAY, to: addDays(MEETING_DATE, 14) });
    expect(answer.sources).toEqual([
      {
        app: 'contract-reminder',
        name: 'Contract Reminder',
        state: 'ok',
        items: [
          expect.objectContaining({ id: 'deadline:5:notice:x', title: 'Notice deadline: Cleaning contract', date: day(3), detail: 'Cleaning Ltd · Owner: Aino Example', tone: 'warning', url: 'https://contracts.example.test/contracts/5', added: false }),
          expect.objectContaining({ id: 'deadline:6:expiry:x', title: 'Contract ends: Office lease', date: day(10), detail: '', tone: 'danger', added: false }),
        ],
      },
      {
        app: 'equipment-checkout',
        name: 'Equipment Checkout',
        state: 'ok',
        items: [expect.objectContaining({ id: 'loan:12', time: noon(1), allDay: false, url: 'https://equipment.example.test/loans/12' })],
      },
    ]);
    for (const app of [contracts, equipment]) {
      const [call] = app.received;
      expect(call!.headers.authorization).toBe(`Bearer ${token}`);
      expect(call!.headers['accept-language']).toBe('en');
      expect(Object.fromEntries(call!.query)).toEqual({ from: TODAY, to: addDays(MEETING_DATE, 14), tz: TZ });
    }
  });

  it('leaves out this app’s own agenda', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = { status: 200, body: { contract: 1, app: 'meeting-minutes', items: [item('meeting:1', 'Meeting: Weekly meeting', 2)] } };
    equipment.answer = equipmentAgenda;
    const m = await meeting(client);
    expect((await upcoming(client, m.id)).sources.map((s) => s.app)).toEqual(['equipment-checkout']);
  });

  it('shows the other apps when one is down, and names the one that is down', async () => {
    const t = await makeAgendaApp({ SUITE_AGENDA_URLS: `http://contracts:1,${equipment.url}` });
    const { client } = await signIn(t);
    equipment.answer = equipmentAgenda;
    const m = await meeting(client);
    const answer = await upcoming(client, m.id);
    expect(answer.signIn).toBe(false);
    expect(answer.sources).toEqual([
      { app: null, name: 'Contract Reminder', state: 'unavailable', items: [] },
      expect.objectContaining({ app: 'equipment-checkout', state: 'ok' }),
    ]);
  });

  it('tells 401, 403, 404 and broken answers apart', async () => {
    const t = await makeAgendaApp({ SUITE_AGENDA_URLS: `${contracts.url},${equipment.url},${DOWN}` });
    const { client } = await signIn(t);
    const m = await meeting(client);

    contracts.answer = { status: 403, body: { error: 'forbidden', message: 'No role.' } };
    equipment.answer = { status: 404, body: { error: 'not_found', message: 'Not found.' } };
    let answer = await upcoming(client, m.id);
    expect(answer.signIn).toBe(false);
    expect(answer.sources.map((s) => s.state)).toEqual(['forbidden', 'unsupported', 'unavailable']);

    contracts.answer = { status: 401, body: { error: 'unauthenticated', message: 'Sign in.' } };
    equipment.answer = { status: 200, raw: 'not json' };
    answer = await upcoming(client, m.id);
    expect(answer.signIn).toBe(true);
    expect(answer.sources.map((s) => s.state)).toEqual(['unavailable', 'unavailable']);

    contracts.answer = { status: 500, body: {} };
    equipment.answer = { status: 200, body: { contract: 1, app: 'equipment-checkout', items: 'none' } };
    answer = await upcoming(client, m.id);
    expect(answer.sources.map((s) => s.state)).toEqual(['unavailable', 'unavailable', 'unavailable']);
  });

  it('drops links that are not under the app’s own address', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = {
      status: 200,
      body: {
        contract: 1,
        app: 'contract-reminder',
        items: [
          item('deadline:5:notice:x', 'Notice deadline: Cleaning contract', 3, { url: 'https://phishing.example.test/contracts/5' }),
          item('deadline:7:notice:x', 'Notice deadline: Phone plan', 4, { url: 'javascript:alert(1)' }),
          item('deadline:8:notice:x', 'Notice deadline: Insurance', 5, { url: `${contracts.url}/contracts/8` }),
        ],
      },
    };
    const m = await meeting(client);
    const [source] = (await upcoming(client, m.id)).sources;
    expect(source!.items.map((i) => i.url)).toEqual([null, null, `${contracts.url}/contracts/8`]);
  });

  it('asks the person to sign in again without a token, and refuses viewers', async () => {
    const t = await makeAgendaApp();
    const admin = await setupAdmin(t.app);
    // A password session has no token for the other apps.
    const m = (await admin.post('/api/meetings', { title: 'Weekly meeting', meetingDate: MEETING_DATE })).json() as { id: number };
    expect((await admin.get(`/api/meetings/${m.id}/agenda/suite-items`)).json()).toEqual({ signIn: true, from: TODAY, to: addDays(MEETING_DATE, 14), sources: [] });
    expect((await admin.post(`/api/meetings/${m.id}/agenda/suite-items`, { items: [{ app: 'contract-reminder', id: 'deadline:5:notice:x' }] })).json()).toEqual({ state: 'sign_in' });
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    expect((await viewer.get(`/api/meetings/${m.id}/agenda/suite-items`)).statusCode).toBe(403);
    expect((await viewer.post(`/api/meetings/${m.id}/agenda/suite-items`, { items: [{ app: 'contract-reminder', id: 'x' }] })).statusCode).toBe(403);
    expect((await admin.get('/api/meetings/999/agenda/suite-items')).statusCode).toBe(404);
    expect(contracts.received).toEqual([]);
  });
});

describe('adding items to the agenda', () => {
  it('adds the chosen items as topics with the item’s title and link, from several apps', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = contractsAgenda;
    equipment.answer = equipmentAgenda;
    const m = await meeting(client);
    await client.put(`/api/meetings/${m.id}/agenda`, { items: [{ title: 'Opening' }] });

    const res = await add(client, m.id, [
      { app: 'contract-reminder', id: 'deadline:5:notice:x' },
      { app: 'equipment-checkout', id: 'loan:12' },
    ]);
    expect(res.state).toBe('ok');
    expect(res.results.map((r) => r.state)).toEqual(['added', 'added']);
    expect(res.meeting.agenda.map((a) => [a.title, a.source])).toEqual([
      ['Opening', null],
      ['Notice deadline: Cleaning contract', { app: 'contract-reminder', appName: 'Contract Reminder', itemId: 'deadline:5:notice:x', url: 'https://contracts.example.test/contracts/5' }],
      ['Loan due back: Projector', { app: 'equipment-checkout', appName: 'Equipment Checkout', itemId: 'loan:12', url: 'https://equipment.example.test/loans/12' }],
    ]);
    // The picker shows them as added.
    const answer = await upcoming(client, m.id);
    expect(answer.sources[0]!.items.map((i) => i.added)).toEqual([true, false]);
    expect(answer.sources[1]!.items.map((i) => i.added)).toEqual([true]);
  });

  it('never adds the same item twice to a meeting, also when picked twice or after the agenda is saved', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = contractsAgenda;
    const m = await meeting(client);
    const pick = { app: 'contract-reminder', id: 'deadline:5:notice:x' };
    expect((await add(client, m.id, [pick, pick])).results.map((r) => r.state)).toEqual(['added', 'already']);
    expect((await add(client, m.id, [pick])).results.map((r) => r.state)).toEqual(['already']);

    // Saving the agenda (a renamed topic, a new one) keeps the source of the topic.
    const detail = (await client.get(`/api/meetings/${m.id}`)).json() as Added['meeting'];
    expect(detail.agenda).toHaveLength(1);
    const saved = await client.put(`/api/meetings/${m.id}/agenda`, {
      items: [{ id: detail.agenda[0]!.id, title: 'Cleaning contract: give notice?', source: { app: 'forged', appName: 'x', itemId: 'y', url: 'javascript:x' } }, { title: 'New topic', source: { app: 'contract-reminder', appName: 'x', itemId: 'deadline:6:expiry:x', url: '' } }],
    });
    expect((saved.json() as Added['meeting']).agenda.map((a) => [a.title, a.source?.itemId ?? null])).toEqual([
      ['Cleaning contract: give notice?', 'deadline:5:notice:x'],
      ['New topic', null],
    ]);
    expect((await add(client, m.id, [pick])).results.map((r) => r.state)).toEqual(['already']);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM agenda_items WHERE meeting_id = ?').get(m.id)).toEqual({ n: 2 });

    // Another meeting may have the same item; a copy of the meeting keeps the source.
    const other = await meeting(client);
    expect((await add(client, other.id, [pick])).results.map((r) => r.state)).toEqual(['added']);
    const copy = (await client.post(`/api/meetings/${m.id}/duplicate`)).json() as Added['meeting'] & { id: number };
    expect(copy.agenda[0]!.source).toMatchObject({ app: 'contract-reminder', itemId: 'deadline:5:notice:x' });
    expect((await add(client, copy.id, [pick])).results.map((r) => r.state)).toEqual(['already']);
  });

  it('makes topics only of what the app gives now: an item that is gone is not added', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = contractsAgenda;
    const m = await meeting(client);
    const res = await add(client, m.id, [{ app: 'contract-reminder', id: 'deadline:99:notice:x' }]);
    expect(res.results).toEqual([{ app: 'contract-reminder', id: 'deadline:99:notice:x', state: 'not_found' }]);
    expect(res.meeting.agenda).toEqual([]);
  });

  it('adds what it can when one app is down, and says why the rest was not added', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = contractsAgenda;
    equipment.answer = equipmentAgenda;
    const m = await meeting(client);
    // The picker learned which address is which app; then Equipment Checkout goes down.
    await upcoming(client, m.id);
    equipment.answer = { status: 503, body: {} };
    contracts.received.length = 0;
    const res = await add(client, m.id, [
      { app: 'contract-reminder', id: 'deadline:6:expiry:x' },
      { app: 'equipment-checkout', id: 'loan:12' },
    ]);
    expect(res.results.map((r) => r.state)).toEqual(['added', 'unavailable']);
    expect(res.meeting.agenda.map((a) => a.title)).toEqual(['Contract ends: Office lease']);

    equipment.answer = { status: 403, body: { error: 'forbidden', message: 'No role.' } };
    expect((await add(client, m.id, [{ app: 'equipment-checkout', id: 'loan:12' }])).results[0]!.state).toBe('forbidden');
    equipment.answer = { status: 401, body: { error: 'unauthenticated', message: 'Sign in.' } };
    const again = await add(client, m.id, [{ app: 'equipment-checkout', id: 'loan:12' }]);
    expect(again).toMatchObject({ signIn: true, results: [{ state: 'sign_in' }] });
    // Only the apps picked from are asked when their addresses are known.
    expect(contracts.received).toHaveLength(1);
  });

  it('checks the request', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    for (const items of [[], [{ app: 'Contract Reminder', id: 'x' }], [{ app: 'contract-reminder', id: 'a b' }], Array.from({ length: 51 }, (_, i) => ({ app: 'contract-reminder', id: `x${i}` }))]) {
      expect((await client.post(`/api/meetings/${m.id}/agenda/suite-items`, { items })).statusCode, JSON.stringify(items).slice(0, 80)).toBe(400);
    }
    expect((await client.post('/api/meetings/999/agenda/suite-items', { items: [{ app: 'contract-reminder', id: 'x' }] })).statusCode).toBe(404);
  });
});

describe('export and import', () => {
  it('keep the source of a topic and rewrite its link', async () => {
    const t = await makeAgendaApp();
    const { client } = await signIn(t);
    contracts.answer = contractsAgenda;
    const m = await meeting(client);
    await add(client, m.id, [{ app: 'contract-reminder', id: 'deadline:5:notice:x' }]);

    const doc = exportDocument({ db: t.db, now: () => new Date() });
    expect(doc.data.agendaItems).toEqual([
      expect.objectContaining({
        title: 'Notice deadline: Cleaning contract',
        sourceApp: 'contract-reminder',
        sourceAppName: 'Contract Reminder',
        sourceItemId: 'deadline:5:notice:x',
        sourceUrl: 'https://contracts.example.test/contracts/5',
      }),
    ]);

    const target = openDatabase(':memory:');
    importDocument(
      { db: target, now: () => new Date() },
      { contract: 1, exportId: 'export-1', document: doc, urlRewrites: [{ from: 'https://contracts.example.test', to: 'https://contracts.example.org' }] },
    );
    expect(target.prepare('SELECT title, source_app, source_app_name, source_item_id, source_url FROM agenda_items').all()).toEqual([
      {
        title: 'Notice deadline: Cleaning contract',
        source_app: 'contract-reminder',
        source_app_name: 'Contract Reminder',
        source_item_id: 'deadline:5:notice:x',
        source_url: 'https://contracts.example.org/contracts/5',
      },
    ]);

    // An older document without sources, a source without its item, or the same item twice on a meeting.
    const plain = structuredClone(doc) as unknown as { data: { agendaItems: Record<string, unknown>[] } };
    for (const key of ['sourceApp', 'sourceAppName', 'sourceItemId', 'sourceUrl']) delete plain.data.agendaItems[0]![key];
    expect(() => importDocument({ db: openDatabase(':memory:'), now: () => new Date() }, { contract: 1, exportId: 'export-2', document: plain })).not.toThrow();
    const half = structuredClone(doc) as unknown as { data: { agendaItems: Record<string, unknown>[] } };
    half.data.agendaItems[0]!.sourceItemId = '';
    expect(() => importDocument({ db: openDatabase(':memory:'), now: () => new Date() }, { contract: 1, exportId: 'export-3', document: half })).toThrow();
    const twice = structuredClone(doc) as unknown as { data: { agendaItems: Record<string, unknown>[] } };
    twice.data.agendaItems.push({ ...twice.data.agendaItems[0]!, id: 999, position: 1 });
    expect(() => importDocument({ db: openDatabase(':memory:'), now: () => new Date() }, { contract: 1, exportId: 'export-4', document: twice })).toThrow();
  });
});
