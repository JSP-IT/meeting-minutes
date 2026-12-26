// Action items as tasks in other JSP-IT Business Suite apps: the person's tokens kept with the session and refreshed,
// the calls to the other apps (fakes on local HTTP servers) and how their answers are handled. No network access.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { sessionProviderTokens } from '../src/auth/sessions.ts';
import { parseTargets, parseTask, parseTaskStatuses, shorten } from '../src/services/suite-tasks.ts';
import { nameForUrl } from '../src/services/suite-calls.ts';
import { Client, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider, type IssuedTokens } from './oidc-provider.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';

// ---- Fake apps -----------------------------------------------------------------------------------

interface Received {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}
type Answer = { status: number; body?: unknown; raw?: string };

interface FakeApp {
  url: string;
  received: Received[];
  /** Answers by "METHOD /path"; a function is called with the request. */
  answers: Map<string, Answer | ((r: Received) => Answer)>;
  close(): Promise<void>;
}

async function startApp(): Promise<FakeApp> {
  const received: Received[] = [];
  const answers = new Map<string, Answer | ((r: Received) => Answer)>();
  const server: Server = createServer((req, res) => {
    let data = '';
    req.on('data', (chunk: Buffer) => (data += chunk.toString()));
    req.on('end', () => {
      const r: Received = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: data ? (JSON.parse(data) as unknown) : undefined };
      received.push(r);
      const a = answers.get(`${r.method} ${r.path}`);
      const answer = typeof a === 'function' ? a(r) : (a ?? { status: 404, body: { error: 'not_found' } });
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(answer.raw ?? JSON.stringify(answer.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    answers,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const checklistTargets = {
  contract: 1,
  app: 'business-checklists',
  name: 'Business Checklists',
  targets: [{ id: 'new', title: 'New one-off checklist', detail: '' }],
};
const onboardingTargets = {
  contract: 1,
  app: 'employee-onboarding',
  name: 'Employee Onboarding',
  targets: [{ id: 'plan:3', title: 'Aino Example', detail: 'Office assistant · Start date 4 Jan 2027 · Stage: First week' }],
};

let provider: FakeProvider;
let checklists: FakeApp;
let onboarding: FakeApp;

beforeAll(async () => {
  provider = await startProvider();
  checklists = await startApp();
  onboarding = await startApp();
});
afterAll(async () => {
  await Promise.all([provider.close(), checklists.close(), onboarding.close()]);
});
afterEach(() => {
  for (const a of [checklists, onboarding]) {
    a.received.length = 0;
    a.answers.clear();
  }
  provider.tokenRequests.length = 0;
  provider.refreshDelayMs = 0;
});

// ---- App and sign-in -------------------------------------------------------------------------------

function config(env: Record<string, string> = {}): Config {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      OIDC_ISSUER: provider.issuer,
      OIDC_CLIENT_SECRET: 'test-secret',
      PUBLIC_URL,
      SUITE_TASK_URLS: `${checklists.url}/, ${onboarding.url}`,
      ...env,
    }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
  };
}

async function makeSuiteApp(env: Record<string, string> = {}, fetchImpl?: typeof fetch): Promise<TestApp> {
  const c = config(env);
  const db = openDatabase(':memory:');
  const clock = { now: new Date() };
  const app = await buildApp({ config: c, db, now: () => clock.now, fetch: fetchImpl });
  return { app, db, config: c, clock };
}

let tokenSeq = 0;
/** Signs in by single sign-on and returns a client with the session; the provider issues `tokens`. */
async function signIn(t: TestApp, roles: string[] = ['editor'], tokens?: Partial<IssuedTokens>) {
  const n = ++tokenSeq;
  const issued: IssuedTokens = { accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 300, ...tokens };
  const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/meetings' });
  const q = new URL(String(start.headers.location)).searchParams;
  const stateCookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${OIDC_COOKIE}=`))!;
  const idToken = await provider.sign({ ...person(`sub-${n}`, `person${n}@example.com`, CLIENT_ID, ...roles), nonce: q.get('nonce') });
  const code = `code-${n}`;
  provider.expectCode(code, idToken, q.get('code_challenge')!, issued);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=${code}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]! },
  });
  expect(callback.statusCode, callback.body).toBe(303);
  const session = ([] as string[]).concat(callback.headers['set-cookie'] ?? []).find((c) => c.startsWith('mm_session='))!;
  const client = new Client(t.app);
  client.cookie = session.split(';')[0]!;
  return { client, issued, sessionToken: client.cookie.slice('mm_session='.length), email: `person${n}@example.com` };
}

/** A meeting with one action item, created through the API. */
async function meetingWithAction(c: Client, action: Record<string, unknown> = {}) {
  const m = (await c.post('/api/meetings', { title: 'Weekly meeting', meetingDate: '2026-12-07' })).json() as { id: number };
  const res = await c.post(`/api/meetings/${m.id}/actions`, { title: 'Order the year-end inventory list', dueDate: '2026-12-15', ...action });
  expect(res.statusCode, res.body).toBe(201);
  return { meetingId: m.id, action: res.json() as { id: number } };
}

const bearerOf = (r: Received) => r.headers.authorization;

// ---- Tests ----------------------------------------------------------------------------------------

describe('SUITE_TASK_URLS', () => {
  it('reads comma-separated base URLs without trailing slashes and drops duplicates', () => {
    const c = loadConfig({
      OIDC_ISSUER: 'https://auth.example.test',
      OIDC_CLIENT_SECRET: 's',
      PUBLIC_URL,
      SUITE_TASK_URLS: ' http://business-checklists:3000/ ,https://onboarding.example.test//,http://business-checklists:3000,',
    });
    expect(c.suiteTaskUrls).toEqual(['http://business-checklists:3000', 'https://onboarding.example.test']);
  });

  it('fails start-up with a clear message for a URL that is not http(s)', () => {
    const base = { OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL };
    expect(() => loadConfig({ ...base, SUITE_TASK_URLS: 'ftp://checklists.example.test' })).toThrow(/SUITE_TASK_URLS must start with https:\/\/ or http:\/\//);
    expect(() => loadConfig({ ...base, SUITE_TASK_URLS: 'http://ok.example.test,not a url' })).toThrow(/SUITE_TASK_URLS must be an absolute/);
    // Checked also when single sign-on is off, like the other settings.
    expect(() => loadConfig({ SUITE_TASK_URLS: 'javascript:alert(1)' })).toThrow(/SUITE_TASK_URLS/);
  });

  it('is off without single sign-on and when empty', () => {
    expect(loadConfig({ SUITE_TASK_URLS: 'http://business-checklists:3000' }).suiteTaskUrls).toEqual([]);
    expect(loadConfig({ OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL, SUITE_TASK_URLS: ' , ' }).suiteTaskUrls).toEqual([]);
  });

  it('names apps by their internal host name', () => {
    expect(nameForUrl('http://business-checklists:3000', 'en')).toBe('Business Checklists');
    expect(nameForUrl('https://employee-onboarding.internal', 'en')).toBe('Employee Onboarding');
    expect(nameForUrl('http://10.0.0.7:8080', 'en')).toBe('10.0.0.7');
  });
});

describe('feature hidden', () => {
  it('hides the feature without the setting and keeps no tokens', async () => {
    const t = await makeSuiteApp({ SUITE_TASK_URLS: '' });
    const { client, sessionToken } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteTasks: false });
    expect((await client.get('/api/suite-tasks/targets')).statusCode).toBe(404);
    const { action } = await meetingWithAction(client);
    expect((await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).statusCode).toBe(404);
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
    expect(checklists.received).toHaveLength(0);
  });

  it('hides the feature without single sign-on', async () => {
    const c: Config = { ...loadConfig({ NODE_ENV: 'test', SUITE_TASK_URLS: checklists.url }), databasePath: ':memory:', clientDir: null, cookieSecure: false };
    const app = await buildApp({ config: c, db: openDatabase(':memory:') });
    const admin = await setupAdmin(app);
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ suiteTasks: false });
    expect((await admin.get('/api/suite-tasks/targets')).statusCode).toBe(404);
  });
});

describe('the person’s tokens', () => {
  it('keeps them encrypted with the session, never in answers to the browser, and drops them at sign-out', async () => {
    const t = await makeSuiteApp();
    const { client, issued, sessionToken } = await signIn(t);
    const row = t.db.prepare('SELECT provider_tokens FROM sessions').get() as { provider_tokens: string };
    expect(row.provider_tokens).not.toBe('');
    expect(row.provider_tokens).not.toContain(issued.accessToken);
    expect(Buffer.from(row.provider_tokens, 'base64url').toString('latin1')).not.toContain(issued.refreshToken!);
    expect(sessionProviderTokens(t.db, sessionToken)).toMatchObject({ accessToken: issued.accessToken, refreshToken: issued.refreshToken });
    // Another session token cannot open them.
    expect(sessionProviderTokens(t.db, 'x'.repeat(43))).toBeNull();

    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    checklists.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'business-checklists', task: { id: 'checklist-1', title: 'x', url: 'https://checklists.example.test/checklists/1', assignee: null } } });
    const { action, meetingId } = await meetingWithAction(client);
    const answers = [
      await client.get('/api/auth/status'),
      await client.get('/api/me'),
      await client.get('/api/suite-tasks/targets'),
      await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' }),
      await client.get(`/api/meetings/${meetingId}`),
      await client.get('/api/actions'),
    ];
    for (const res of answers) {
      expect(res.statusCode, res.body).toBe(200);
      expect(res.body).not.toContain(issued.accessToken);
      expect(res.body).not.toContain(issued.refreshToken!);
    }

    await client.post('/api/auth/logout');
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
  });

  it('refreshes an access token that expires within 30 seconds and uses the new one', async () => {
    const t = await makeSuiteApp();
    const { client, issued, sessionToken } = await signIn(t, ['editor'], { expiresIn: 60 });
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });

    // Still valid for more than 30 seconds: no refresh.
    t.clock.now = new Date(t.clock.now.getTime() + 20_000);
    await client.get('/api/suite-tasks/targets');
    expect(bearerOf(checklists.received.at(-1)!)).toBe(`Bearer ${issued.accessToken}`);
    expect(provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token')).toHaveLength(0);

    // 25 seconds left: refreshed with the app's client id and secret, and the new token is used and stored.
    t.clock.now = new Date(t.clock.now.getTime() + 15_000);
    provider.expectRefresh(issued.refreshToken!, { accessToken: 'access-new', refreshToken: 'refresh-new', expiresIn: 300 });
    const res = await client.get('/api/suite-tasks/targets');
    expect(res.json()).toMatchObject({ signIn: false });
    const refresh = provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token');
    expect(refresh).toHaveLength(1);
    expect(refresh[0]!.get('refresh_token')).toBe(issued.refreshToken);
    expect(refresh[0]!.get('client_id')).toBe(CLIENT_ID);
    expect(refresh[0]!.get('client_secret')).toBe('test-secret');
    expect(bearerOf(checklists.received.at(-1)!)).toBe('Bearer access-new');
    expect(bearerOf(onboarding.received.at(-1)!)).toBe('Bearer access-new');
    // The OpenID Connect library counts expires_in in whole seconds of the real clock: one may pass in between.
    const stored = sessionProviderTokens(t.db, sessionToken)!;
    expect(stored).toMatchObject({ accessToken: 'access-new', refreshToken: 'refresh-new' });
    expect(t.clock.now.getTime() + 300_000 - stored.expiresAt).toBeGreaterThanOrEqual(0);
    expect(t.clock.now.getTime() + 300_000 - stored.expiresAt).toBeLessThanOrEqual(1000);
  });

  it('keeps the refresh token when the provider does not send a new one', async () => {
    const t = await makeSuiteApp();
    const { client, issued, sessionToken } = await signIn(t, ['editor'], { expiresIn: 10 });
    provider.expectRefresh(issued.refreshToken!, { accessToken: 'access-kept', expiresIn: 300 });
    await client.get('/api/suite-tasks/targets');
    expect(sessionProviderTokens(t.db, sessionToken)).toMatchObject({ accessToken: 'access-kept', refreshToken: issued.refreshToken });
  });

  it('refreshes once for parallel calls of one session', async () => {
    const t = await makeSuiteApp();
    const { client, issued } = await signIn(t, ['editor'], { expiresIn: 0 });
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    provider.expectRefresh(issued.refreshToken!, { accessToken: 'access-once', refreshToken: 'refresh-once', expiresIn: 300 });
    provider.refreshDelayMs = 100;
    const answers = await Promise.all([1, 2, 3].map(() => client.get('/api/suite-tasks/targets')));
    for (const res of answers) expect(res.json()).toMatchObject({ signIn: false });
    expect(provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token')).toHaveLength(1);
    expect(checklists.received.map(bearerOf)).toEqual(['Bearer access-once', 'Bearer access-once', 'Bearer access-once']);
  });

  it('asks to sign in again when the refresh fails, without calling the apps', async () => {
    const t = await makeSuiteApp();
    const { client, sessionToken } = await signIn(t, ['editor'], { expiresIn: 10 });
    // The provider does not know the refresh token (expired or revoked): invalid_grant.
    const res = await client.get('/api/suite-tasks/targets');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ signIn: true, sources: [] });
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
    expect(checklists.received).toHaveLength(0);
    const { action } = await meetingWithAction(client);
    expect((await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).json()).toEqual({ state: 'sign_in' });
    // The session itself goes on.
    expect((await client.get('/api/me')).statusCode).toBe(200);
  });

  it('asks to sign in again without a refresh token once the access token expires', async () => {
    const t = await makeSuiteApp();
    const { client } = await signIn(t, ['editor'], { refreshToken: '', expiresIn: 10 });
    expect((await client.get('/api/suite-tasks/targets')).json()).toEqual({ signIn: true, sources: [] });
    expect(provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token')).toHaveLength(0);
  });

  it('asks a password session to sign in again', async () => {
    const t = await makeSuiteApp();
    const admin = await setupAdmin(t.app);
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ suiteTasks: true });
    expect((await admin.get('/api/suite-tasks/targets')).json()).toEqual({ signIn: true, sources: [] });
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    expect((await editor.get('/api/suite-tasks/targets')).json()).toEqual({ signIn: true, sources: [] });
  });
});

describe('targets', () => {
  it('asks every app in parallel with the person’s token and language and groups the targets by app', async () => {
    const t = await makeSuiteApp();
    const { client, issued } = await signIn(t);
    await client.patch('/api/me', { locale: 'fi' });
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    const res = await client.get('/api/suite-tasks/targets');
    expect(res.json()).toEqual({
      signIn: false,
      sources: [
        { app: 'business-checklists', name: 'Tarkistuslistat', state: 'ok', targets: checklistTargets.targets },
        { app: 'employee-onboarding', name: 'Perehdytys', state: 'ok', targets: onboardingTargets.targets },
      ],
    });
    const r = checklists.received[0]!;
    expect(r.path).toBe('/api/suite/tasks/targets');
    expect(r.headers.authorization).toBe(`Bearer ${issued.accessToken}`);
    expect(r.headers['accept-language']).toBe('fi');
    expect(r.headers.cookie).toBeUndefined();
  });

  it('maps each app’s answer on its own: 403, 404, 405, errors and wrong shapes', async () => {
    const t = await makeSuiteApp();
    const { client } = await signIn(t);
    const cases: [Answer, string][] = [
      [{ status: 403, body: { error: 'forbidden' } }, 'forbidden'],
      [{ status: 404 }, 'unsupported'],
      [{ status: 405 }, 'unsupported'],
      [{ status: 500 }, 'unavailable'],
      [{ status: 302 }, 'unavailable'],
      [{ status: 200, raw: '<html>' }, 'unavailable'],
      [{ status: 200, body: { ...checklistTargets, contract: 2 } }, 'unavailable'],
      [{ status: 200, body: { ...checklistTargets, app: 'Bad App' } }, 'unavailable'],
      [{ status: 200, body: { ...checklistTargets, targets: 'new' } }, 'unavailable'],
    ];
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    for (const [answer, state] of cases) {
      checklists.answers.set('GET /api/suite/tasks/targets', answer);
      const body = (await client.get('/api/suite-tasks/targets')).json() as { signIn: boolean; sources: { name: string; state: string }[] };
      expect(body.signIn).toBe(false);
      expect(body.sources[0]!.state, JSON.stringify(answer)).toBe(state);
      // The other app is not affected.
      expect(body.sources[1]).toMatchObject({ app: 'employee-onboarding', state: 'ok' });
    }
  });

  it('says sign in again when an app does not accept the token, and still shows the others', async () => {
    const t = await makeSuiteApp();
    const { client } = await signIn(t);
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 401 });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    expect((await client.get('/api/suite-tasks/targets')).json()).toEqual({
      signIn: true,
      sources: [{ app: 'employee-onboarding', name: 'Employee Onboarding', state: 'ok', targets: onboardingTargets.targets }],
    });
  });

  it('gives up on an app after 5 seconds and on network errors', async () => {
    let signal: AbortSignal | undefined;
    const fake: typeof fetch = async (input, init) => {
      signal = init?.signal ?? undefined;
      if (String(input).startsWith(checklists.url)) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      throw new TypeError('fetch failed');
    };
    const t = await makeSuiteApp({}, fake);
    const { client } = await signIn(t);
    const body = (await client.get('/api/suite-tasks/targets')).json() as { sources: { state: string }[] };
    expect(body.sources.map((s) => s.state)).toEqual(['unavailable', 'unavailable']);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('checks the shape of untrusted targets', () => {
    expect(parseTargets(null, 'en')).toBeNull();
    expect(parseTargets({ contract: '1', app: 'x', targets: [] }, 'en')).toBeNull();
    const parsed = parseTargets({
      contract: 1,
      app: 'business-checklists',
      name: 42,
      targets: [
        { id: 'new', title: ' New one-off checklist ', detail: null },
        { id: 'new', title: 'Duplicate', detail: '' },
        { id: 'bad id', title: 'Bad id', detail: '' },
        { id: 'no-title', title: '', detail: '' },
        { id: 'ctrl', title: 'Bell\u0007', detail: '' },
        { id: 'long', title: 'x'.repeat(301), detail: '' },
        { id: 'html', title: '<img src=x onerror=alert(1)>', detail: '<b>kept as text</b>' },
        ...Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, detail: '' })),
      ],
    }, 'en');
    expect(parsed!.name).toBe('Business Checklists');
    expect(parsed!.targets.slice(0, 2)).toEqual([
      { id: 'new', title: 'New one-off checklist', detail: '' },
      { id: 'html', title: '<img src=x onerror=alert(1)>', detail: '<b>kept as text</b>' },
    ]);
    // At most 100 targets are read.
    expect(parsed!.targets.length).toBe(100 - 7 + 2);
  });

  it('needs the editor role and the session', async () => {
    const t = await makeSuiteApp();
    const { client } = await signIn(t, ['viewer']);
    expect((await client.get('/api/suite-tasks/targets')).statusCode).toBe(403);
    expect((await new Client(t.app).get('/api/suite-tasks/targets')).statusCode).toBe(401);
    expect(checklists.received).toHaveLength(0);
  });
});

describe('sending an action item as a task', () => {
  const created = (id = 'checklist-981', url: unknown = 'https://checklists.example.test/checklists/981') => ({
    status: 201,
    // Business Checklists also tells who got the task (assignment); unknown fields are ignored.
    body: { contract: 1, app: 'business-checklists', task: { id, title: 'x', url, assignee: null, assignment: 'unassigned' } },
  });

  async function ready(roles = ['editor']) {
    const t = await makeSuiteApp();
    const s = await signIn(t, roles);
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    return { t, ...s };
  }

  it('sends the action item with the documented body and idempotency key, and records it', async () => {
    const { t, client, issued, email } = await ready();
    const long = `${'Order the year-end inventory list and check every shelf '.repeat(4)}now`;
    const me = (await client.get('/api/me')).json() as { id: number; name: string };
    const { action, meetingId } = await meetingWithAction(client, { title: long, description: 'Agreed in the weekly meeting.', assigneeUserId: me.id });
    checklists.answers.set('POST /api/suite/tasks', created());
    t.clock.now = new Date(t.clock.now.getTime() + 10_000);
    const sentAt = t.clock.now.toISOString();

    const res = await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as { state: string; appName: string; action: { sentTasks: unknown[] } };
    expect(body.state).toBe('ok');
    expect(body.appName).toBe('Business Checklists');
    expect(body.action.sentTasks).toEqual([
      { app: 'business-checklists', appName: 'Business Checklists', url: 'https://checklists.example.test/checklists/981', sentAt, sentBy: me.name, status: null, doneAt: null },
    ]);

    const post = checklists.received.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/suite/tasks');
    expect(post.headers.authorization).toBe(`Bearer ${issued.accessToken}`);
    expect(post.headers['content-type']).toBe('application/json');
    expect(post.headers['idempotency-key']).toMatch(new RegExp(`^meeting-minutes:action:${action.id}-[0-9a-f]{8}:business-checklists$`));
    const sent = post.body as { title: string; detail: string };
    expect(Array.from(sent.title)).toHaveLength(160);
    expect(sent.title.endsWith('…')).toBe(true);
    expect(post.body).toEqual({
      target: 'new',
      title: sent.title,
      detail: `${long}\n\nAgreed in the weekly meeting.`,
      due: '2026-12-15',
      assignee: email,
      source: { app: 'meeting-minutes', title: 'Weekly meeting 7 Dec 2026', url: `${PUBLIC_URL}/meetings/${meetingId}` },
    });

    // Shown on the meeting and in the action item list.
    const meeting = (await client.get(`/api/meetings/${meetingId}`)).json() as { actions: { sentTasks: unknown[] }[] };
    expect(meeting.actions[0]!.sentTasks).toEqual(body.action.sentTasks);
    const list = (await client.get('/api/actions')).json() as { id: number; sentTasks: unknown[] }[];
    expect(list.find((a) => a.id === action.id)!.sentTasks).toEqual(body.action.sentTasks);
  });

  it('names the suite apps by their English product names, also when an app answers with a translated name', async () => {
    const { client, t } = await ready();
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: { ...onboardingTargets, name: 'Perehdytys' } });
    const targets = (await client.get('/api/suite-tasks/targets')).json() as { sources: { app: string; name: string }[] };
    expect(targets.sources.map((s) => s.name)).toEqual(['Business Checklists', 'Employee Onboarding']);

    const { action, meetingId } = await meetingWithAction(client);
    onboarding.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'employee-onboarding', task: { id: 'task:7', title: 'x', url: 'https://onboarding.example.test/plans/3#task-7', assignee: 'person@example.com' } } });
    const sent = (await client.post(`/api/actions/${action.id}/suite-task`, { app: 'employee-onboarding', target: onboardingTargets.targets[0]!.id })).json() as {
      appName: string;
      action: { sentTasks: { appName: string }[] };
    };
    expect(sent.appName).toBe('Employee Onboarding');
    expect(sent.action.sentTasks.map((s) => s.appName)).toEqual(['Employee Onboarding']);

    // A translated name stored by an earlier version is shown as the product name.
    t.db.prepare("UPDATE action_item_tasks SET app_name = 'Perehdytys'").run();
    const meeting = (await client.get(`/api/meetings/${meetingId}`)).json() as { actions: { sentTasks: { appName: string }[] }[] };
    expect(meeting.actions[0]!.sentTasks.map((s) => s.appName)).toEqual(['Employee Onboarding']);
  });

  it('keeps the name an app outside the suite answers with', () => {
    expect(parseTargets({ contract: 1, app: 'my-own-app', name: 'Oma sovellus', targets: [] }, 'fi')!.name).toBe('Oma sovellus');
    expect(parseTargets({ contract: 1, app: 'employee-onboarding', name: 'Perehdytys', targets: [] }, 'en')!.name).toBe('Employee Onboarding');
    expect(parseTargets({ contract: 1, app: 'employee-onboarding', name: 'Employee Onboarding', targets: [] }, 'fi')!.name).toBe('Perehdytys');
  });

  it('sends again with the same key, keeps one record and its first time, and leaves the status alone', async () => {
    const { t, client } = await ready();
    const { action } = await meetingWithAction(client);
    checklists.answers.set('POST /api/suite/tasks', created());
    const first = t.clock.now.toISOString();
    await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    // The app returns the task created earlier (200) for the repeated key.
    checklists.answers.set('POST /api/suite/tasks', { ...created(), status: 200 });
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    const later = t.clock.now.toISOString();
    const again = (await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).json() as {
      action: { status: string; sentTasks: { sentAt: string }[] };
    };
    const keys = checklists.received.filter((r) => r.method === 'POST').map((r) => r.headers['idempotency-key']);
    expect(keys).toEqual([keys[0], keys[0]]);
    expect(again.action.sentTasks).toHaveLength(1);
    expect(again.action.sentTasks[0]!.sentAt).toBe(first);
    expect(again.action.status).toBe('open');
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM action_item_tasks').get()).toEqual({ n: 1 });

    // A new task there (the old one was deleted) replaces the record.
    checklists.answers.set('POST /api/suite/tasks', created('checklist-982', 'https://checklists.example.test/checklists/982'));
    const third = (await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).json() as {
      action: { sentTasks: { url: string; sentAt: string }[] };
    };
    expect(third.action.sentTasks).toEqual([expect.objectContaining({ url: 'https://checklists.example.test/checklists/982', sentAt: later })]);

    // Sending to a second app adds a second record; changing the status still works on its own.
    onboarding.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'employee-onboarding', task: { id: 'task:7', title: 'x', url: 'https://onboarding.example.test/plans/3#task-7', assignee: 'person@example.com' } } });
    const both = (await client.post(`/api/actions/${action.id}/suite-task`, { app: 'employee-onboarding', target: 'plan:3' })).json() as {
      action: { sentTasks: { app: string }[] };
    };
    expect(both.action.sentTasks.map((s) => s.app).sort()).toEqual(['business-checklists', 'employee-onboarding']);
    expect(onboarding.received.find((r) => r.method === 'POST')!.headers['idempotency-key']).toMatch(new RegExp(`^meeting-minutes:action:${action.id}-[0-9a-f]{8}:employee-onboarding$`));
    expect((await client.patch(`/api/actions/${action.id}`, { status: 'done' })).json()).toMatchObject({ status: 'done' });

    // Deleting the action item deletes its records.
    await client.delete(`/api/actions/${action.id}`);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM action_item_tasks').get()).toEqual({ n: 0 });
  });

  it('gives a new action item a key of its own, also when it gets the number of a deleted one', async () => {
    const { t, client } = await ready();
    checklists.answers.set('POST /api/suite/tasks', created());
    const { action } = await meetingWithAction(client);
    await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    await client.delete(`/api/actions/${action.id}`);
    const { action: next } = await meetingWithAction(client);
    expect(next.id).toBe(action.id);
    await client.post(`/api/actions/${next.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    const [first, second] = checklists.received.filter((r) => r.method === 'POST').map((r) => r.headers['idempotency-key']);
    expect(second).not.toBe(first);

    // One sent before the random parts keeps its key.
    t.db.prepare("UPDATE action_items SET send_key = '' WHERE id = ?").run(next.id);
    await client.post(`/api/actions/${next.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    expect(checklists.received.at(-1)!.headers['idempotency-key']).toBe(`meeting-minutes:action:${next.id}:business-checklists`);
  });

  it('sends no assignee without a responsible person, and a participant’s email by name', async () => {
    const { client } = await ready();
    const { action, meetingId } = await meetingWithAction(client, { assigneeName: 'Aino Example', dueDate: null });
    checklists.answers.set('POST /api/suite/tasks', created());
    await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    expect(checklists.received.at(-1)!.body).toMatchObject({ assignee: null, due: null, detail: '' });

    await client.put(`/api/meetings/${meetingId}/participants`, { items: [{ name: 'aino example', email: 'aino@example.com' }] });
    await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    expect(checklists.received.at(-1)!.body).toMatchObject({ assignee: 'aino@example.com' });
  });

  it('maps the app’s answers to states and records nothing for them', async () => {
    const { t, client } = await ready();
    const { action } = await meetingWithAction(client);
    const cases: [Answer, string][] = [
      [{ status: 401 }, 'sign_in'],
      [{ status: 403 }, 'forbidden'],
      [{ status: 404 }, 'not_found'],
      [{ status: 405 }, 'unsupported'],
      [{ status: 400, body: { error: 'validation' } }, 'unavailable'],
      [{ status: 503 }, 'unavailable'],
      [{ status: 201, body: { contract: 1, app: 'employee-onboarding', task: { id: 'x' } } }, 'unavailable'],
      [{ status: 201, body: { contract: 1, app: 'business-checklists', task: { title: 'no id' } } }, 'unavailable'],
    ];
    for (const [answer, state] of cases) {
      checklists.answers.set('POST /api/suite/tasks', answer);
      const res = await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
      expect(res.statusCode).toBe(200);
      expect(res.json(), JSON.stringify(answer)).toEqual({ state });
    }
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM action_item_tasks').get()).toEqual({ n: 0 });
    // The session goes on after the app's 401.
    expect((await client.get('/api/me')).statusCode).toBe(200);
  });

  it('links only http(s) task URLs', async () => {
    const { client } = await ready();
    const { action } = await meetingWithAction(client);
    checklists.answers.set('POST /api/suite/tasks', created('checklist-5', 'javascript:alert(1)'));
    const body = (await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).json() as {
      action: { sentTasks: { url: string }[] };
    };
    expect(body.action.sentTasks[0]!.url).toBe('');
    expect(parseTask({ contract: 1, app: 'a', task: { id: 'x', url: 'https://a.example.test/1' } }, 'a')).toEqual({ id: 'x', url: 'https://a.example.test/1' });
    expect(parseTask({ contract: 1, app: 'a', task: { id: 'x', url: 'data:text/html,x' } }, 'a')).toEqual({ id: 'x', url: '' });
    expect(parseTask({ contract: 1, app: 'b', task: { id: 'x' } }, 'a')).toBeNull();
  });

  it('refuses unknown apps, bad input, viewers and requests without the CSRF header', async () => {
    const { t, client } = await ready();
    const { action } = await meetingWithAction(client);
    expect((await client.post(`/api/actions/${action.id}/suite-task`, { app: 'office-booking', target: 'new' })).json()).toEqual({ state: 'unknown_app' });
    expect((await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'bad id' })).statusCode).toBe(400);
    expect((await client.post(`/api/actions/${action.id}/suite-task`, { app: '../x', target: 'new' })).statusCode).toBe(400);
    expect((await client.post('/api/actions/999999/suite-task', { app: 'business-checklists', target: 'new' })).statusCode).toBe(404);
    const noCsrf = await t.app.inject({
      method: 'POST',
      url: `/api/actions/${action.id}/suite-task`,
      headers: { cookie: client.cookie },
      payload: { app: 'business-checklists', target: 'new' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const viewer = await signIn(t, ['viewer']);
    expect((await viewer.client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).statusCode).toBe(403);
    expect(checklists.received.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('shortens text by characters with an ellipsis', () => {
    expect(shorten('abc', 3)).toBe('abc');
    expect(shorten('abcd', 3)).toBe('ab…');
    expect(shorten('ab cd', 4)).toBe('ab…');
    expect(Array.from(shorten('😀'.repeat(200), 160))).toHaveLength(160);
  });
});

describe('older sessions', () => {
  it('asks a session from before this version to sign in again', async () => {
    const t = await makeSuiteApp();
    const { client, sessionToken } = await signIn(t);
    t.db.prepare("UPDATE sessions SET provider_tokens = ''").run();
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
    expect((await client.get('/api/suite-tasks/targets')).json()).toEqual({ signIn: true, sources: [] });
  });

});

describe('the status of sent tasks', () => {
  const statusPath = (...ids: string[]) => `/api/suite/tasks?${new URLSearchParams({ ids: ids.join(',') }).toString()}`;
  const statusAnswer = (app: string, tasks: Record<string, unknown>[]): Answer => ({ status: 200, body: { contract: 1, app, tasks } });

  /** An action item sent as a task to Business Checklists (`checklist-<n>`) and Employee Onboarding (`task:<n>`). */
  async function sentAction(roles = ['editor']) {
    const t = await makeSuiteApp();
    const s = await signIn(t, roles);
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    const { action, meetingId } = await meetingWithAction(s.client);
    checklists.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'business-checklists', task: { id: `checklist-${action.id}`, url: 'https://checklists.example.test/checklists/1' } } });
    onboarding.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'employee-onboarding', task: { id: `task:${action.id}`, url: 'https://onboarding.example.test/plans/3' } } });
    expect((await s.client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' })).json()).toMatchObject({ state: 'ok' });
    expect((await s.client.post(`/api/actions/${action.id}/suite-task`, { app: 'employee-onboarding', target: 'plan:3' })).json()).toMatchObject({ state: 'ok' });
    for (const a of [checklists, onboarding]) a.received.length = 0;
    return { t, ...s, action, meetingId };
  }
  type ActionView = { id: number; status: string; completedAt: string | null; sentTasks: { app: string; status: string | null; doneAt: string | null }[] };
  const sentTasks = async (c: Client, id: number) => ((await c.get('/api/actions?status=all')).json() as ActionView[]).find((a) => a.id === id)!;

  it('asks each app about its tasks with the person token, records the status and marks the action item done once', async () => {
    const { t, client, issued, action } = await sentAction();
    const doneAt = new Date(t.clock.now.getTime() - 3_600_000);
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, statusAnswer('business-checklists', [
      // Times with an offset and fractions of a second are read as UTC; unknown fields are ignored.
      { id: `checklist-${action.id}`, title: 'x', url: 'https://checklists.example.test/checklists/1', status: 'done', doneAt: doneAt.toISOString().replace('Z', '+00:00'), extra: true },
    ]));
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, statusAnswer('employee-onboarding', [{ id: `task:${action.id}`, status: 'open', doneAt: null }]));

    const res = await client.post('/api/suite-tasks/status', { actionIds: [action.id] });
    expect(res.json()).toEqual({ signIn: false, changed: 1 });
    expect(checklists.received.map((r) => `${r.method} ${r.path}`)).toEqual([`GET ${statusPath(`checklist-${action.id}`)}`]);
    expect(checklists.received[0]!.headers.authorization).toBe(`Bearer ${issued.accessToken}`);
    const after = await sentTasks(client, action.id);
    expect(after).toMatchObject({ status: 'done', completedAt: doneAt.toISOString() });
    expect(after.sentTasks.map((s) => [s.app, s.status, s.doneAt])).toEqual([
      ['business-checklists', 'done', doneAt.toISOString()],
      ['employee-onboarding', 'open', null],
    ]);

    // The person opens the action item again: it stays open. A done task is never asked about again, and the open one
    // not within a minute.
    await client.patch(`/api/actions/${action.id}`, { status: 'open' });
    for (const a of [checklists, onboarding]) a.received.length = 0;
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: false, changed: 0 });
    expect([...checklists.received, ...onboarding.received]).toEqual([]);
    t.clock.now = new Date(t.clock.now.getTime() + 61_000);
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: false, changed: 0 });
    expect(checklists.received).toEqual([]);
    expect(onboarding.received).toHaveLength(1);
    expect((await sentTasks(client, action.id)).status).toBe('open');
  });

  it('marks the action item done when the second task is done too, with now for a time in the future', async () => {
    const { t, client, action } = await sentAction();
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, statusAnswer('employee-onboarding', [
      { id: `task:${action.id}`, status: 'done', doneAt: new Date(t.clock.now.getTime() + 86_400_000).toISOString() },
    ]));
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, statusAnswer('business-checklists', [{ id: `checklist-${action.id}`, status: 'cancelled', doneAt: null }]));
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: false, changed: 1 });
    const after = await sentTasks(client, action.id);
    expect(after).toMatchObject({ status: 'done', completedAt: t.clock.now.toISOString() });
    expect(after.sentTasks.map((s) => s.status)).toEqual(['cancelled', 'done']);
  });

  it('keeps what it knew when an app is down, leaves a task out or answers in another shape, and asks again a minute later', async () => {
    const { t, client, action } = await sentAction();
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, { status: 503 });
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, statusAnswer('employee-onboarding', [{ id: 'task:other', status: 'done', doneAt: null }]));
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: false, changed: 0 });
    expect((await sentTasks(client, action.id)).sentTasks.map((s) => s.status)).toEqual([null, null]);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM action_item_tasks WHERE status_checked_at IS NOT NULL').get()).toEqual({ n: 2 });

    t.clock.now = new Date(t.clock.now.getTime() + 61_000);
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, { status: 200, body: { contract: 1, app: 'other-app', tasks: [{ id: `checklist-${action.id}`, status: 'done' }] } });
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, statusAnswer('employee-onboarding', [{ id: `task:${action.id}`, status: 'finished' }]));
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: false, changed: 0 });
    expect(await sentTasks(client, action.id)).toMatchObject({ status: 'open' });

    // An app without the status endpoint, or one that does not take the token.
    t.clock.now = new Date(t.clock.now.getTime() + 61_000);
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, { status: 405 });
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, { status: 401 });
    expect((await client.post('/api/suite-tasks/status', { actionIds: [action.id] })).json()).toEqual({ signIn: true, changed: 0 });
  });

  it('asks in batches of 50 ids per app', async () => {
    const t = await makeSuiteApp();
    const { client } = await signIn(t);
    checklists.answers.set('GET /api/suite/tasks/targets', { status: 200, body: checklistTargets });
    onboarding.answers.set('GET /api/suite/tasks/targets', { status: 200, body: onboardingTargets });
    await client.get('/api/suite-tasks/targets');
    const { action, meetingId } = await meetingWithAction(client);
    const ids = [action.id];
    const insert = t.db.prepare("INSERT INTO action_item_tasks (action_item_id, app, app_name, task_id, sent_at) VALUES (?, 'business-checklists', 'Business Checklists', ?, '2026-12-08T10:00:00.000Z')");
    insert.run(action.id, `checklist-${action.id}`);
    for (let i = 0; i < 59; i++) {
      const a = (await client.post(`/api/meetings/${meetingId}/actions`, { title: `Action ${i}` })).json() as { id: number };
      insert.run(a.id, `checklist-${a.id}`);
      ids.push(a.id);
    }
    for (const a of [checklists, onboarding]) a.received.length = 0;
    expect((await client.post('/api/suite-tasks/status', { actionIds: ids })).json()).toEqual({ signIn: false, changed: 0 });
    const asked = checklists.received.map((r) => new URL(r.path, 'http://x').searchParams.get('ids')!.split(','));
    expect(asked.map((a) => a.length)).toEqual([50, 10]);
    expect(onboarding.received).toEqual([]);
  });

  it('needs the editor role and valid input, and asks nobody without tasks', async () => {
    const { t, client, action } = await sentAction();
    expect((await client.post('/api/suite-tasks/status', { actionIds: ['x'] })).statusCode).toBe(400);
    expect((await client.post('/api/suite-tasks/status', { actionIds: Array.from({ length: 501 }, (_, i) => i + 1) })).statusCode).toBe(400);
    expect((await client.post('/api/suite-tasks/status', { actionIds: [] })).json()).toEqual({ signIn: false, changed: 0 });
    expect((await client.post('/api/suite-tasks/status', { actionIds: [999999] })).json()).toEqual({ signIn: false, changed: 0 });
    const viewer = await signIn(t, ['viewer']);
    expect((await viewer.client.post('/api/suite-tasks/status', { actionIds: [action.id] })).statusCode).toBe(403);
    expect([...checklists.received, ...onboarding.received]).toEqual([]);
  });

  it('forgets the status when the action item is sent again and gets a new task', async () => {
    const { client, action } = await sentAction();
    checklists.answers.set(`GET ${statusPath(`checklist-${action.id}`)}`, statusAnswer('business-checklists', [{ id: `checklist-${action.id}`, status: 'cancelled', doneAt: null }]));
    onboarding.answers.set(`GET ${statusPath(`task:${action.id}`)}`, statusAnswer('employee-onboarding', []));
    await client.post('/api/suite-tasks/status', { actionIds: [action.id] });
    expect((await sentTasks(client, action.id)).sentTasks[0]!.status).toBe('cancelled');
    checklists.answers.set('POST /api/suite/tasks', { status: 201, body: { contract: 1, app: 'business-checklists', task: { id: 'checklist-new', url: '' } } });
    await client.post(`/api/actions/${action.id}/suite-task`, { app: 'business-checklists', target: 'new' });
    expect((await sentTasks(client, action.id)).sentTasks[0]!.status).toBeNull();
  });

  it('reads only answers of the contract shape', () => {
    expect(parseTaskStatuses({ contract: 1, app: 'a', tasks: 'x' }, 'a')).toBeNull();
    expect(parseTaskStatuses({ contract: 1, app: 'b', tasks: [] }, 'a')).toBeNull();
    const parsed = parseTaskStatuses(
      {
        contract: 1,
        app: 'a',
        tasks: [
          { id: 't1', status: 'done', doneAt: '2026-12-14T15:20:00.5+02:00' },
          { id: 't2', status: 'done', doneAt: 'yesterday' },
          { id: 't3', status: 'open', doneAt: '2026-12-14T13:20:00Z' },
          { id: 'bad id', status: 'open' },
          { id: 't1', status: 'open' },
          { id: 't4', status: 'paused' },
        ],
      },
      'a',
    )!;
    expect([...parsed]).toEqual([
      ['t1', { status: 'done', doneAt: '2026-12-14T13:20:00.500Z' }],
      ['t2', { status: 'done', doneAt: null }],
      ['t3', { status: 'open', doneAt: null }],
    ]);
  });
});
