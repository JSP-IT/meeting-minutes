import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type Claims, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { linkIdentity } from '../src/auth/link.ts';
import { roleFromToken, safeNext, type Identity } from '../src/auth/oidc.ts';
import { hasPassword, NO_PASSWORD, verifyPassword } from '../src/auth/password.ts';
import { pickLang } from '../src/auth/sso-messages.ts';
import { SIGNED_OUT_COOKIE, SSO_AUTO_COOKIE } from '../src/routes/auth.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';
import { SIGN_IN_LIMIT, SUITE_LIMIT } from '../src/route-limits.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';
const TODAY = '2026-06-10';
const ROLES = ['viewer', 'editor', 'admin'] as const;

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(localLogin = true, extra: Record<string, string> = {}): Partial<Config> {
  const c = loadConfig({
    NODE_ENV: 'test',
    OIDC_ISSUER: provider.issuer,
    OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_PROVIDER_NAME: 'Business Suite',
    PUBLIC_URL,
    SUITE_URL: 'https://suite.example.test',
    AUTH_LOCAL_LOGIN: String(localLogin),
    ...extra,
  });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin, suiteUrl: c.suiteUrl };
}

const cookieOf = (setCookie: string | string[] | undefined, name: string) =>
  ([] as string[]).concat(setCookie ?? []).find((c) => c.startsWith(`${name}=`));

/** The browser's side of the authorization code flow, with an ID token made from `claims`. */
async function signIn(t: TestApp, claims: Claims | ((nonce: string) => Promise<string>), opts: { lang?: string; next?: string; suiteLang?: string } = {}) {
  const start = await t.app.inject({ method: 'GET', url: `/auth/oidc/login?next=${encodeURIComponent(opts.next ?? '/actions?status=overdue')}${opts.suiteLang === undefined ? '' : `&lang=${opts.suiteLang}`}` });
  expect(start.statusCode, start.body).toBe(303);
  const auth = new URL(String(start.headers.location));
  const stateCookie = cookieOf(start.headers['set-cookie'], OIDC_COOKIE)!;
  const q = auth.searchParams;
  const idToken = typeof claims === 'function' ? await claims(q.get('nonce')!) : await provider.sign({ ...claims, nonce: q.get('nonce') });
  const code = `code-${Math.random()}`;
  provider.expectCode(code, idToken, q.get('code_challenge')!);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=${code}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]!, ...(opts.lang ? { 'accept-language': opts.lang } : {}) },
  });
  const session = cookieOf(callback.headers['set-cookie'], 'mm_session');
  const client = new Client(t.app);
  if (session) client.cookie = session.split(';')[0]!;
  return { start, auth, stateCookie, callback, session, client, state: q.get('state')! };
}

const userRow = (t: TestApp, email: string) =>
  t.db.prepare('SELECT id, name, email, role, oidc_subject, password_hash, disabled FROM users WHERE email = ?').get(email) as
    | { id: number; name: string; email: string; role: string; oidc_subject: string | null; password_hash: string; disabled: number }
    | undefined;

describe('role mapping', () => {
  it('takes the most privileged known role, case-insensitively', () => {
    expect(roleFromToken([], ROLES)).toBeNull();
    expect(roleFromToken(['unknown', 'manage-users', 'employee'], ROLES)).toBeNull();
    expect(roleFromToken(['viewer'], ROLES)).toBe('viewer');
    expect(roleFromToken(['viewer', 'editor'], ROLES)).toBe('editor');
    expect(roleFromToken(['Admin', 'viewer'], ROLES)).toBe('admin');
    expect(roleFromToken([' EDITOR '], ROLES)).toBe('editor');
  });

  it('accepts only local paths to return to', () => {
    expect(safeNext('/actions?status=overdue')).toBe('/actions?status=overdue');
    for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil.example', 'actions', '', undefined, ['/a']]) {
      expect(safeNext(bad)).toBe('/');
    }
  });

  it('picks the language from Accept-Language', () => {
    expect(pickLang(undefined)).toBe('en');
    expect(pickLang('fi')).toBe('fi');
    expect(pickLang('sv-FI, fi;q=0.8, en;q=0.9')).toBe('en');
    expect(pickLang('fi-FI,fi;q=0.9,en-US;q=0.8')).toBe('fi');
    expect(pickLang('de')).toBe('en');
  });

  it('never verifies the password of a user created by single sign-on', async () => {
    expect(hasPassword(NO_PASSWORD)).toBe(false);
    expect(await verifyPassword('', NO_PASSWORD)).toBe(false);
    expect(await verifyPassword(NO_PASSWORD, NO_PASSWORD)).toBe(false);
  });
});

describe('linking people to users', () => {
  const now = new Date('2026-06-10T09:00:00Z');
  const identity = (subject: string, email: string, emailVerified = true, name = 'Anna'): Identity => ({ subject, email, emailVerified, name, roles: [] });

  it('links by subject, by verified email or creates a user', () => {
    const db = openDatabase(':memory:');
    const insert = db.prepare("INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, 'scrypt$x', ?, 'en', ?, ?)");
    const anna = Number(insert.run('anna@example.com', 'Anna', 'admin', now.toISOString(), now.toISOString()).lastInsertRowid);
    insert.run('taken@example.com', 'Taken', 'viewer', now.toISOString(), now.toISOString());
    const row = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;

    // Unverified email of an existing user: refused, nothing changes.
    expect(linkIdentity(db, identity('s1', 'Anna@Example.com', false), 'editor', 'en', now)).toEqual({ ok: false, reason: 'email_conflict' });
    expect(row(anna).oidc_subject).toBeNull();
    // Verified: linked case-insensitively, name and role from the token, password kept. The last admin may be demoted.
    expect(linkIdentity(db, identity('s1', 'Anna@Example.com', true, 'Anna A'), 'editor', 'en', now)).toEqual({ ok: true, userId: anna });
    expect(row(anna)).toMatchObject({ oidc_subject: 's1', role: 'editor', name: 'Anna A', password_hash: 'scrypt$x' });
    // Another subject with the same email: refused.
    expect(linkIdentity(db, identity('s2', 'anna@example.com'), 'admin', 'en', now)).toEqual({ ok: false, reason: 'email_conflict' });
    // By subject: a changed email is taken over unless another user has it.
    expect(linkIdentity(db, identity('s1', 'anna.new@example.com', false), 'admin', 'en', now)).toEqual({ ok: true, userId: anna });
    expect(row(anna)).toMatchObject({ email: 'anna.new@example.com', role: 'admin' });
    linkIdentity(db, identity('s1', 'taken@example.com'), 'admin', 'en', now);
    expect(row(anna).email).toBe('anna.new@example.com');
    // A new person: created without a usable password, with the email as the name when there is none.
    const created = linkIdentity(db, identity('s3', 'new@example.com', false, ''), 'viewer', 'fi', now);
    expect(created.ok).toBe(true);
    const n = row((created as { userId: number }).userId);
    expect(n).toMatchObject({ email: 'new@example.com', name: 'new@example.com', role: 'viewer', locale: 'fi', oidc_subject: 's3', disabled: 0 });
    expect(hasPassword(String(n.password_hash))).toBe(false);
    // Refusals.
    expect(linkIdentity(db, identity('s4', 'x@example.com'), null, 'en', now)).toEqual({ ok: false, reason: 'no_access' });
    expect(linkIdentity(db, identity('s4', ''), 'viewer', 'en', now)).toEqual({ ok: false, reason: 'no_email' });
    expect(linkIdentity(db, identity('', 'x@example.com'), 'viewer', 'en', now)).toEqual({ ok: false, reason: 'no_email' });
    db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(anna);
    expect(linkIdentity(db, identity('s1', 'anna.new@example.com'), 'admin', 'en', now)).toEqual({ ok: false, reason: 'inactive' });
  });
});

describe('single sign-on', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
  });

  it('runs the code flow with PKCE, state and nonce and starts a session', async () => {
    const { start, auth, stateCookie, callback, session, client } = await signIn(t, person('sub-new', 'New.Person@example.com', CLIENT_ID, 'editor', 'unknown'));
    // The authorization request.
    expect(auth.origin + auth.pathname).toBe(`${provider.issuer}/auth`);
    expect(Object.fromEntries(auth.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
      scope: 'openid profile email',
      code_challenge_method: 'S256',
    });
    expect(auth.searchParams.get('state')).toBeTruthy();
    expect(auth.searchParams.get('nonce')).toBeTruthy();
    // The pending state is in a short-lived SameSite=Lax cookie: the callback is a cross-site navigation.
    expect(stateCookie).toMatch(/HttpOnly/);
    expect(stateCookie).toMatch(/SameSite=Lax/);
    expect(stateCookie).toMatch(/Max-Age=600/);
    expect(start.headers['cache-control']).toBe('no-store');
    // The token request used the PKCE verifier and the redirect URI from PUBLIC_URL.
    const tokenRequest = provider.tokenRequests.at(-1)!;
    expect(tokenRequest.get('redirect_uri')).toBe(`${PUBLIC_URL}/auth/oidc/callback`);
    expect(tokenRequest.get('code_verifier')).toBeTruthy();
    // The callback sets the SameSite=Strict session cookie, clears the state cookie and returns to `next`.
    expect(callback.statusCode, callback.body).toBe(303);
    expect(callback.headers.location).toBe('/actions?status=overdue');
    expect(session).toMatch(/SameSite=Strict/);
    expect(session).toMatch(/HttpOnly/);
    expect(cookieOf(callback.headers['set-cookie'], OIDC_COOKIE)).toMatch(/Max-Age=0/);
    // The web client's next request is same-site and carries the session cookie.
    const status = (await client.get('/api/auth/status')).json();
    expect(status).toMatchObject({ user: { email: 'new.person@example.com', name: 'Test sub-new', role: 'editor' }, localLogin: true, canChangePassword: false });
    expect(status.sso).toEqual({ providerName: 'Business Suite' });
    expect(status.suiteUrl).toBe('https://suite.example.test');
    expect(userRow(t, 'new.person@example.com')).toMatchObject({ oidc_subject: 'sub-new', role: 'editor' });
    // A user created by single sign-on cannot sign in with a password.
    const pw = await new Client(t.app).post('/api/auth/login', { email: 'new.person@example.com', password: NO_PASSWORD });
    expect(pw.statusCode).toBe(401);
    // Nor change a password they do not have.
    expect((await client.post('/api/me/password', { currentPassword: '', newPassword: 'a new long password' })).statusCode).toBe(404);
  });

  it('takes the language chosen in the suite before the first page, also over the saved one', async () => {
    const claims = person('sub-lang', 'lang@example.com', CLIENT_ID, 'viewer');
    const first = async (opts: { lang?: string; suiteLang?: string }) => {
      const { auth, client } = await signIn(t, claims, opts);
      return { ui: auth.searchParams.get('ui_locales'), locale: (await client.get('/api/auth/status')).json().user.locale as string };
    };
    // A new person, whose browser is in English.
    expect(await first({ lang: 'en', suiteLang: 'fi' })).toEqual({ ui: 'fi', locale: 'fi' });
    // The saved language is the other one.
    expect(await first({ lang: 'fi', suiteLang: 'en' })).toEqual({ ui: 'en', locale: 'en' });
    // Without it, and with an unknown one, nothing changes.
    for (const suiteLang of [undefined, '', 'sv', 'FI', 'fi&lang=fi']) expect(await first({ lang: 'fi', suiteLang })).toEqual({ ui: null, locale: 'en' });
  });

  it('links an existing user by verified email and updates name and role at every sign-in', async () => {
    const admin = await setupAdmin(t.app);
    await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const first = await signIn(t, person('sub-e', 'viewer@example.com', CLIENT_ID, 'EDITOR', 'viewer'));
    expect(first.callback.statusCode).toBe(303);
    expect(userRow(t, 'viewer@example.com')).toMatchObject({ oidc_subject: 'sub-e', role: 'editor' });
    const claims = person('sub-e', 'viewer@example.com', CLIENT_ID, 'viewer');
    claims.name = 'Renamed Person';
    await signIn(t, claims);
    expect(userRow(t, 'viewer@example.com')).toMatchObject({ name: 'Renamed Person', role: 'viewer' });
    // The provider may demote the last administrator; the admin's own last-admin guard does not apply.
    await signIn(t, person('sub-admin', ADMIN.email, CLIENT_ID, 'viewer'));
    expect(userRow(t, ADMIN.email)!.role).toBe('viewer');
  });

  it('refuses people without a role, unverified emails of existing users and deactivated users', async () => {
    const admin = await setupAdmin(t.app);
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');

    const noRole = await signIn(t, person('sub-1', 'someone@example.com', CLIENT_ID));
    expect(noRole.callback.statusCode).toBe(403);
    expect(noRole.callback.headers['content-type']).toMatch(/text\/html/);
    expect(noRole.callback.body).toContain('You do not have access to this app. Ask your administrator.');
    expect(noRole.session).toBeUndefined();
    expect(userRow(t, 'someone@example.com')).toBeUndefined();

    const fi = await signIn(t, person('sub-1', 'someone@example.com', CLIENT_ID), { lang: 'fi-FI,fi;q=0.9' });
    expect(fi.callback.body).toContain('Sinulla ei ole pääsyä tähän sovellukseen. Kysy ylläpitäjältä.');
    expect(fi.callback.body).toContain('<html lang="fi">');
    expect(fi.callback.body).toContain('– Kokousmuistio</title>');

    const otherClient = person('sub-2', 'someone@example.com', CLIENT_ID);
    otherClient.resource_access = { 'business-checklists': { roles: ['admin'] } };
    expect((await signIn(t, otherClient)).callback.statusCode).toBe(403);

    const unverified = person('sub-3', 'viewer@example.com', CLIENT_ID, 'viewer');
    unverified.email_verified = false;
    const conflict = await signIn(t, unverified);
    expect(conflict.callback.statusCode).toBe(403);
    expect(conflict.callback.body).toContain('could not be linked');
    expect(userRow(t, 'viewer@example.com')!.oidc_subject).toBeNull();

    expect((await admin.patch(`/api/users/${viewer.userId}`, { disabled: true })).statusCode).toBe(200);
    const disabled = await signIn(t, person('sub-4', 'viewer@example.com', CLIENT_ID, 'viewer'));
    expect(disabled.callback.statusCode).toBe(403);
    expect(disabled.callback.body).toContain('inactive');
    expect(disabled.session).toBeUndefined();
  });

  it('refuses a wrong, missing or reused state and invalid ID tokens', async () => {
    const claims = person('sub-x', 'x@example.com', CLIENT_ID, 'viewer');
    // Wrong state, and a state without this browser's cookie.
    const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login' });
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    const cookie = cookieOf(start.headers['set-cookie'], OIDC_COOKIE)!.split(';')[0]!;
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?code=c&state=wrong', headers: { cookie } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?code=c&state=${state}` })).statusCode).toBe(400);
    // A state works once.
    const ok = await signIn(t, claims);
    expect(ok.callback.statusCode).toBe(303);
    const again = await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?code=c&state=${ok.state}`, headers: { cookie: ok.stateCookie.split(';')[0]! } });
    expect(again.statusCode).toBe(400);
    // An error from the provider.
    const denied = await t.app.inject({ method: 'GET', url: '/auth/oidc/login' });
    const deniedState = new URL(String(denied.headers.location)).searchParams.get('state')!;
    const deniedCookie = cookieOf(denied.headers['set-cookie'], OIDC_COOKIE)!.split(';')[0]!;
    const res = await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?error=access_denied&state=${deniedState}`, headers: { cookie: deniedCookie } });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('Single sign-on did not succeed');

    const bad: Record<string, (nonce: string) => Promise<string>> = {
      'wrong nonce': () => provider.sign({ ...claims, nonce: 'not-the-nonce' }),
      'wrong issuer': (nonce) => provider.sign({ ...claims, nonce, iss: 'https://elsewhere.example.test' }),
      'wrong audience': (nonce) => provider.sign({ ...claims, nonce, aud: 'another-app', azp: 'another-app' }),
      expired: (nonce) => provider.sign({ ...claims, nonce, exp: Math.floor(Date.now() / 1000) - 600, iat: Math.floor(Date.now() / 1000) - 900 }),
      'unknown key': (nonce) => provider.signWithUnknownKey({ ...claims, nonce }),
    };
    for (const [name, make] of Object.entries(bad)) {
      const r = await signIn(t, make);
      expect(r.callback.statusCode, name).toBe(400);
      expect(r.session, name).toBeUndefined();
    }
  });

  it('signs out at the provider with the ID token as a hint', async () => {
    const admin = await setupAdmin(t.app);
    const { client } = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'viewer'));
    const res = await client.post('/api/auth/logout');
    const url = new URL(res.json().logoutUrl);
    expect(url.origin + url.pathname).toBe(`${provider.issuer}/logout`);
    expect(url.searchParams.get('id_token_hint')).toMatch(/^ey/);
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(`${PUBLIC_URL}/`);
    expect((await client.get('/api/me')).statusCode).toBe(401);
    // A password session signs out locally only.
    expect((await admin.post('/api/auth/logout')).json()).toEqual({ ok: true });
  });

  it('keeps password sign-in, setup and user management with AUTH_LOCAL_LOGIN on', async () => {
    const status = (await new Client(t.app).get('/api/auth/status')).json();
    expect(status).toMatchObject({ setupRequired: true, localLogin: true });
    const admin = await setupAdmin(t.app);
    expect((await admin.get('/api/auth/status')).json().canChangePassword).toBe(true);
    await userClient(t.app, admin, 'viewer', 'viewer@example.com');
  });

  it('does not let the web client swallow the sign-in routes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mm-client-'));
    try {
      writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
      const withClient = await makeApp(new Date(`${TODAY}T09:00:00`), { ...ssoConfig(true), clientDir: dir });
      expect((await withClient.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/history' })).statusCode).toBe(303);
      expect((await withClient.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x' })).statusCode).toBe(400);
      expect((await withClient.app.inject({ method: 'GET', url: '/meetings' })).body).toContain('id="root"');
      await withClient.app.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('single sign-on only (AUTH_LOCAL_LOGIN=false)', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(false));
  });

  it('turns off password sign-in, the setup page and password management', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/auth/status')).json()).toMatchObject({ setupRequired: false, localLogin: false, user: null });
    expect((await anon.post('/api/auth/setup', ADMIN)).statusCode).toBe(404);
    expect((await anon.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password })).statusCode).toBe(404);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });

    // The first person with the admin role administers the app.
    const { client: admin } = await signIn(t, person('sub-a', 'boss@example.com', CLIENT_ID, 'admin'));
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ user: { role: 'admin' }, canChangePassword: false });
    const { client: viewer } = await signIn(t, person('sub-e', 'worker@example.com', CLIENT_ID, 'viewer'));
    const viewerId = userRow(t, 'worker@example.com')!.id;
    expect((await admin.post('/api/users', { name: 'X', email: 'x@example.com', password: 'a long password', role: 'viewer' })).statusCode).toBe(404);
    expect((await admin.patch(`/api/users/${viewerId}`, { password: 'a long password' })).statusCode).toBe(400);
    expect((await viewer.post('/api/me/password', { currentPassword: 'x', newPassword: 'a new long password' })).statusCode).toBe(404);
    // Roles and deactivation can still be changed in the app (the next sign-in replaces the role).
    expect((await admin.patch(`/api/users/${viewerId}`, { role: 'editor' })).statusCode).toBe(200);
    expect((await admin.patch(`/api/users/${viewerId}`, { disabled: true })).statusCode).toBe(200);
  });
});

describe('sign-in page with single sign-on only', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(false));
  });

  const status = (cookie = '') => t.app.inject({ method: 'GET', url: '/api/auth/status', headers: cookie ? { cookie } : {} });

  it('goes straight to single sign-on, at most once a minute', async () => {
    const first = await status();
    expect(first.json()).toMatchObject({ user: null, ssoAuto: true, signedOut: false });
    // The loop guard: a short-lived cookie for the whole app.
    const guard = cookieOf(first.headers['set-cookie'], SSO_AUTO_COOKIE)!;
    expect(guard).toBe('mm_sso_auto=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=60');
    const again = await status(guard.split(';')[0]);
    expect(again.json()).toMatchObject({ user: null, ssoAuto: false, signedOut: false });
    expect(again.headers['set-cookie']).toBeUndefined();
    // Single sign-on returns to the page the person wanted, and only to a local one.
    expect((await signIn(t, person('sub-n', 'next@example.com', CLIENT_ID, 'viewer'), { next: '/meetings/7?tab=actions' })).callback.headers.location).toBe('/meetings/7?tab=actions');
    for (const next of ['//evil.example', 'https://evil.example']) {
      expect((await signIn(t, person('sub-n', 'next@example.com', CLIENT_ID, 'viewer'), { next })).callback.headers.location).toBe('/');
    }
  });

  it('stays on the sign-in page with a notice after signing out', async () => {
    const { client } = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'viewer'));
    const signedInStatus = await client.get('/api/auth/status');
    expect(signedInStatus.json()).toMatchObject({ user: { email: 'out@example.com' }, ssoAuto: false, signedOut: false });
    expect(signedInStatus.headers['set-cookie']).toBeUndefined();
    const out = await client.post('/api/auth/logout');
    expect(out.json().logoutUrl).toBeTruthy();
    const flag = cookieOf(out.headers['set-cookie'], SIGNED_OUT_COOKIE)!;
    expect(flag).toBe('mm_signed_out=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=600');
    expect(cookieOf(out.headers['set-cookie'], 'mm_session')).toMatch(/Max-Age=0/);
    // Back from the provider's sign-out: the page shows the notice and waits for a click.
    const back = await status(flag.split(';')[0]);
    expect(back.json()).toMatchObject({ user: null, ssoAuto: false, signedOut: true });
    expect(back.headers['set-cookie']).toBeUndefined();
    // Signing in again clears the flag.
    const again = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'viewer'));
    const cleared = await status(`${again.client.cookie}; ${flag.split(';')[0]}`);
    expect(cleared.json()).toMatchObject({ user: { email: 'out@example.com' }, signedOut: false });
    expect(cookieOf(cleared.headers['set-cookie'], SIGNED_OUT_COOKIE)).toMatch(/^mm_signed_out=; .*Max-Age=0/);
  });

  it('marks the flags Secure like the session cookie', async () => {
    const secure = await makeApp(new Date(`${TODAY}T09:00:00`), { ...ssoConfig(false), cookieSecure: true });
    expect(cookieOf((await secure.app.inject({ method: 'GET', url: '/api/auth/status' })).headers['set-cookie'], SSO_AUTO_COOKIE)).toMatch(/; Secure$/);
    await secure.app.close();
  });

  it('changes nothing with password sign-in on or without single sign-on', async () => {
    for (const overrides of [ssoConfig(true), {}]) {
      const other = await makeApp(new Date(`${TODAY}T09:00:00`), overrides);
      const anon = await other.app.inject({ method: 'GET', url: '/api/auth/status', headers: { cookie: 'mm_signed_out=1' } });
      expect(anon.json()).not.toHaveProperty('ssoAuto');
      expect(anon.json()).not.toHaveProperty('signedOut');
      expect(anon.headers['set-cookie']).toBeUndefined();
      const admin = await setupAdmin(other.app);
      const out = await admin.post('/api/auth/logout');
      expect(cookieOf(out.headers['set-cookie'], SIGNED_OUT_COOKIE)).toBeUndefined();
      await other.app.close();
    }
  });
});

describe('suite summary', () => {
  const summary = (t: TestApp, token?: string, lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: '/api/suite/summary',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  type Summary = { contract: number; app: string; items: { id: string; label: string; value: number; tone: string; url: string }[] };
  const byId = (s: Summary) => Object.fromEntries(s.items.map((i) => [i.id, i]));

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await summary(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token and counts what the person can see', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const meeting = async (body: Record<string, unknown>) => {
      const res = await admin.post('/api/meetings', { title: 'Weekly team meeting', ...body });
      expect(res.statusCode, res.body).toBe(201);
      return res.json() as { id: number };
    };
    const soon = await meeting({ meetingDate: '2026-06-12' }); // planned, within 7 days
    await meeting({ meetingDate: '2026-06-30' }); // planned, later
    await meeting({ meetingDate: '2026-06-15', status: 'held' });
    const action = async (body: Record<string, unknown>) =>
      expect((await admin.post(`/api/meetings/${soon.id}/actions`, { title: 'Action', ...body })).statusCode).toBe(201);
    await action({ assigneeUserId: editor.userId, dueDate: '2026-06-08' }); // overdue, the editor's
    await action({ dueDate: '2026-06-09' }); // overdue, nobody's
    await action({ assigneeUserId: editor.userId }); // open, no due date
    await action({ assigneeUserId: editor.userId, dueDate: '2026-06-01', status: 'done' });

    const noToken = await summary(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');

    const claims = person('sub-admin', ADMIN.email, CLIENT_ID, 'admin');
    const now = Math.floor(Date.now() / 1000);
    const invalid: Record<string, string> = {
      garbage: 'not.a.token',
      'unknown key': await provider.signWithUnknownKey(claims),
      'wrong issuer': await provider.sign({ ...claims, iss: 'https://elsewhere.example.test' }),
      'wrong audience': await provider.sign({ ...claims, aud: ['suite-portal', 'business-checklists'] }),
      expired: await provider.sign({ ...claims, exp: now - 600, iat: now - 900 }),
      'no expiry': await provider.sign({ ...claims, exp: undefined }),
    };
    for (const [name, token] of Object.entries(invalid)) {
      const res = await summary(t, token);
      expect(res.statusCode, name).toBe(401);
      expect(res.headers['www-authenticate'], name).toMatch(/^Bearer error="invalid_token"/);
    }
    expect((await summary(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);

    // The suite dashboard's token has several audiences.
    const adminToken = await provider.sign({ ...claims, aud: ['suite-portal', CLIENT_ID, 'business-checklists'] });
    const fiRes = await summary(t, adminToken, 'fi');
    expect(fiRes.statusCode, fiRes.body).toBe(200);
    expect(fiRes.headers['cache-control']).toBe('no-store');
    const fi = fiRes.json() as Summary;
    expect(fi.contract).toBe(1);
    expect(fi.app).toBe('meeting-minutes');
    expect(fi.items.length).toBeGreaterThan(0);
    expect(fi.items.length).toBeLessThanOrEqual(4);
    for (const item of fi.items) {
      expect(item.id).toMatch(/^[a-z_]+$/);
      expect(Number.isInteger(item.value)).toBe(true);
      expect(item.url.startsWith(`${PUBLIC_URL}/`)).toBe(true);
      if (item.value === 0) expect(item.tone).toBe('neutral');
    }
    expect(byId(fi).upcoming_meetings).toMatchObject({
      value: 1,
      tone: 'neutral',
      label: 'Kokoukset seuraavan 7 päivän aikana',
      url: `${PUBLIC_URL}/meetings?status=planned&from=2026-06-10&to=2026-06-17`,
    });
    expect(byId(fi).overdue_actions).toMatchObject({ value: 2, tone: 'danger', label: 'Myöhässä olevat toimenpiteet', url: `${PUBLIC_URL}/actions?status=overdue` });
    expect(byId(fi).my_open_actions).toMatchObject({ value: 0, tone: 'neutral', url: `${PUBLIC_URL}/actions?mine=1` });
    expect(byId(fi).my_overdue_actions).toMatchObject({ value: 0, tone: 'neutral', url: `${PUBLIC_URL}/actions?status=overdue&mine=1` });

    const en = (await summary(t, adminToken, 'en-GB,en;q=0.8')).json() as Summary;
    expect(en.items.map((i) => i.label)).toEqual(['Meetings in the next 7 days', 'My open action items', 'My overdue action items', 'Overdue action items']);

    // The editor's own action items; the role comes from the access token.
    const ed = (await summary(t, await provider.sign(person('sub-e', 'editor@example.com', CLIENT_ID, 'editor')), 'en')).json() as Summary;
    expect(byId(ed).my_open_actions!.value).toBe(2);
    expect(byId(ed).my_overdue_actions).toMatchObject({ value: 1, tone: 'warning' });
    expect(byId(ed).overdue_actions!.value).toBe(2);
    expect(userRow(t, 'editor@example.com')).toMatchObject({ oidc_subject: 'sub-e', role: 'editor' });
    // A viewer sees every meeting and action item in the app, and so in the summary, but has none of their own.
    const vw = (await summary(t, await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer')), 'en')).json() as Summary;
    expect(vw.items.map((i) => i.value)).toEqual([1, 0, 0, 2]);
    // The URLs list exactly what was counted.
    expect((await editor.get('/api/actions?status=pending&assignee=me')).json()).toHaveLength(2);
    expect((await editor.get('/api/actions?status=overdue&assignee=me')).json()).toHaveLength(1);
    expect((await viewer.get('/api/actions?status=overdue')).json()).toHaveLength(2);
    expect((await viewer.get('/api/meetings?status=planned&from=2026-06-10&to=2026-06-17')).json().total).toBe(1);

    // A new person is created; a deactivated one is refused.
    expect((await summary(t, await provider.sign(person('sub-n', 'newcomer@example.com', CLIENT_ID, 'editor')))).statusCode).toBe(200);
    expect(userRow(t, 'newcomer@example.com')!.role).toBe('editor');
    await admin.patch(`/api/users/${viewer.userId}`, { disabled: true });
    expect((await summary(t, await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer')))).statusCode).toBe(403);
  });
});

describe('suite feed', () => {
  const feed = (t: TestApp, token?: string, query = '', lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: `/api/suite/feed${query}`,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  type Item = { id: string; kind: string; time: string; allDay: boolean; end?: string; title: string; detail?: string; tone: string; url: string };
  type Feed = { contract: number; app: string; date: string; items: Item[] };

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await feed(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and the query', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');

    const noToken = await feed(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');
    const invalid = await feed(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')));
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token"/);
    expect((await feed(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);
    // A viewer may read the feed; a deactivated user may not.
    const viewerToken = await provider.sign(person('sub-v', 'viewer@example.com', CLIENT_ID, 'viewer'));
    expect((await feed(t, viewerToken)).statusCode).toBe(200);
    await admin.patch(`/api/users/${viewer.userId}`, { disabled: true });
    expect((await feed(t, viewerToken)).statusCode).toBe(403);

    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    for (const query of ['?date=2026-02-30', '?date=tomorrow', '?date=2026-6-1', '?tz=Mars/Olympus_Mons', '?tz=', '?date=2026-06-10&tz=%2B02:00', '?tz=Europe/Nowhere']) {
      const res = await feed(t, token, query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toBe('validation');
    }
    const ok = await feed(t, token, `?date=${TODAY}&tz=America/New_York`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toEqual({ contract: 1, app: 'meeting-minutes', date: TODAY, items: [] });
  });

  it('lists the person’s meetings and action items on the day and the action items done during it', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const editor = await userClient(t.app, admin, 'editor', 'editor@example.com');
    const viewer = await userClient(t.app, admin, 'viewer', 'viewer@example.com');
    const me = { name: 'Editor', userId: editor.userId };
    const meeting = async (body: Record<string, unknown>, participants: Record<string, unknown>[]) => {
      const res = await admin.post('/api/meetings', { title: 'Meeting', meetingDate: TODAY, ...body });
      expect(res.statusCode, res.body).toBe(201);
      const id = (res.json() as { id: number }).id;
      expect((await admin.put(`/api/meetings/${id}/participants`, { items: participants })).statusCode).toBe(200);
      return id;
    };
    const weekly = await meeting({ title: 'Weekly team meeting', startTime: '10:00', endTime: '11:00', location: 'Meeting room 2' }, [me]);
    // A guest entry with the person's email address counts as taking part.
    const board = await meeting({ title: 'Board meeting', startTime: '08:00' }, [{ name: 'Guest', email: 'EDITOR@example.com' }]);
    const allDay = await meeting({ title: 'Strategy day' }, [me]);
    const late = await meeting({ title: 'Late call', startTime: '23:30', endTime: '23:45' }, [me]);
    const others = await meeting({ title: 'Other team', startTime: '12:00' }, [{ name: 'Viewer', userId: viewer.userId }]);
    await meeting({ title: 'Tomorrow', meetingDate: '2026-06-11', startTime: '10:00' }, [me]);
    await meeting({ title: 'Called off', startTime: '13:00', status: 'cancelled' }, [me]);
    const archived = await meeting({ title: 'Archived', startTime: '14:00' }, [me]);
    expect((await admin.post(`/api/meetings/${archived}/archive`)).statusCode).toBe(200);

    const action = async (meetingId: number, body: Record<string, unknown>) => {
      const res = await admin.post(`/api/meetings/${meetingId}/actions`, { title: 'Action', ...body });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { id: number }).id;
    };
    const mineDue = await action(others, { title: 'Send the offer', assigneeUserId: editor.userId, dueDate: TODAY });
    const viewersDue = await action(others, { title: 'Not mine', assigneeUserId: viewer.userId, dueDate: TODAY });
    await action(others, { title: 'Due tomorrow', assigneeUserId: editor.userId, dueDate: '2026-06-11' });
    t.clock.now = new Date('2026-06-09T16:00:00');
    const doneYesterday = await action(others, { title: 'Yesterday’s task', status: 'done', assigneeUserId: editor.userId });
    t.clock.now = new Date(`${TODAY}T08:30:00`);
    // Done today: in a meeting the person takes part in, and the person's own in another meeting.
    const followed = await action(weekly, { title: 'Book the room', assigneeName: 'Someone', dueDate: TODAY });
    expect((await admin.patch(`/api/actions/${followed}`, { status: 'done' })).statusCode).toBe(200);
    t.clock.now = new Date(`${TODAY}T08:45:00`);
    const ownDone = await action(others, { title: 'Call the bank', status: 'done', assigneeUserId: editor.userId });
    await action(others, { title: 'Someone else’s', status: 'done', assigneeUserId: viewer.userId });
    t.clock.now = new Date(`${TODAY}T09:00:00`);

    const token = await provider.sign(person('sub-e', 'editor@example.com', CLIENT_ID, 'editor'));
    const res = await feed(t, token, `?date=${TODAY}&tz=Europe/Helsinki`, 'en');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Feed;
    expect(body).toMatchObject({ contract: 1, app: 'meeting-minutes', date: TODAY });
    expect(body.items).toEqual([
      { id: `meeting:${allDay}`, kind: 'agenda', time: '2026-06-10T00:00:00+03:00', allDay: true, title: 'Strategy day', tone: 'neutral', url: `${PUBLIC_URL}/meetings/${allDay}`, mine: true },
      {
        id: `action:${mineDue}:due`,
        kind: 'agenda',
        time: '2026-06-10T00:00:00+03:00',
        allDay: true,
        title: 'Action item due: Send the offer',
        detail: 'Meeting: Other team',
        tone: 'warning',
        url: `${PUBLIC_URL}/meetings/${others}?tab=actions`,
        mine: true,
      },
      // Everyone's, as in the app's own lists: the person's own first.
      expect.objectContaining({ id: `action:${viewersDue}:due`, detail: 'Meeting: Other team. Responsible: viewer user', tone: 'warning', mine: false }),
      { id: `meeting:${board}`, kind: 'agenda', time: '2026-06-10T08:00:00+03:00', allDay: false, title: 'Board meeting', tone: 'neutral', url: `${PUBLIC_URL}/meetings/${board}`, mine: true },
      {
        id: `action:${followed}:done`,
        kind: 'activity',
        time: '2026-06-10T08:30:00+03:00',
        allDay: false,
        title: 'Action item done: Book the room',
        detail: 'Meeting: Weekly team meeting',
        tone: 'good',
        url: `${PUBLIC_URL}/meetings/${weekly}?tab=actions`,
        mine: false,
      },
      expect.objectContaining({ id: `action:${ownDone}:done`, time: '2026-06-10T08:45:00+03:00', title: 'Action item done: Call the bank' }),
      {
        id: `meeting:${weekly}`,
        kind: 'agenda',
        time: '2026-06-10T10:00:00+03:00',
        end: '2026-06-10T11:00:00+03:00',
        allDay: false,
        title: 'Weekly team meeting',
        detail: 'Meeting room 2',
        tone: 'neutral',
        url: `${PUBLIC_URL}/meetings/${weekly}`,
        mine: true,
      },
      expect.objectContaining({ id: `meeting:${others}`, time: '2026-06-10T12:00:00+03:00', mine: false }),
      expect.objectContaining({ id: `meeting:${late}`, time: '2026-06-10T23:30:00+03:00', end: '2026-06-10T23:45:00+03:00' }),
    ]);
    // What others have done in other meetings is left out.
    expect(body.items.some((i) => i.title.includes('Someone else’s'))).toBe(false);

    // Finnish, and another time zone: the meeting times are shown in it, and the late call moves to the next day.
    const fi = (await feed(t, token, `?date=${TODAY}&tz=Asia/Tokyo`, 'fi')).json() as Feed;
    expect(fi.items.map((i) => [i.id, i.time, i.title])).toEqual([
      [`meeting:${allDay}`, '2026-06-10T00:00:00+09:00', 'Strategy day'],
      [`action:${mineDue}:due`, '2026-06-10T00:00:00+09:00', 'Toimenpide erääntyy: Send the offer'],
      [`action:${viewersDue}:due`, '2026-06-10T00:00:00+09:00', 'Toimenpide erääntyy: Not mine'],
      [`meeting:${board}`, '2026-06-10T14:00:00+09:00', 'Board meeting'],
      [`action:${followed}:done`, '2026-06-10T14:30:00+09:00', 'Toimenpide tehty: Book the room'],
      [`action:${ownDone}:done`, '2026-06-10T14:45:00+09:00', 'Toimenpide tehty: Call the bank'],
      [`meeting:${weekly}`, '2026-06-10T16:00:00+09:00', 'Weekly team meeting'],
      [`meeting:${others}`, '2026-06-10T18:00:00+09:00', 'Other team'],
    ]);
    expect(fi.items[1]!.detail).toBe('Kokous: Other team');
    expect(fi.items[2]!.detail).toBe('Kokous: Other team. Vastuuhenkilö: viewer user');
    const tokyoTomorrow = (await feed(t, token, '?date=2026-06-11&tz=Asia/Tokyo')).json() as Feed;
    expect(tokyoTomorrow.items.map((i) => [i.id, i.time])).toEqual([
      [expect.stringMatching(/^action:\d+:due$/), '2026-06-11T00:00:00+09:00'],
      [`meeting:${late}`, '2026-06-11T05:30:00+09:00'],
      [expect.stringMatching(/^meeting:/), '2026-06-11T16:00:00+09:00'],
    ]);
    expect(tokyoTomorrow.items.some((i) => i.kind === 'activity')).toBe(false);

    // Yesterday: what was done then.
    const yesterday = (await feed(t, token, '?date=2026-06-09&tz=Europe/Helsinki')).json() as Feed;
    expect(yesterday.items.map((i) => [i.id, i.time])).toEqual([[`action:${doneYesterday}:done`, '2026-06-09T16:00:00+03:00']]);

    // Without date and tz: today in the app's time zone. A completion stamped later than now is not shown yet.
    t.db.prepare('UPDATE action_items SET completed_at = ? WHERE id = ?').run(new Date(`${TODAY}T10:00:00`).toISOString(), ownDone);
    const now = (await feed(t, token)).json() as Feed;
    expect(now.date).toBe(TODAY);
    expect(now.items.map((i) => i.id)).not.toContain(`action:${ownDone}:done`);
    expect(now.items.map((i) => i.id)).toContain(`action:${followed}:done`);
  });

  it('returns at most 50 items, sorted by time, with titles cut to 160 characters', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const adminId = (t.db.prepare('SELECT id FROM users').get() as { id: number }).id;
    for (let i = 0; i < 55; i += 1) {
      const hour = String(8 + (i % 10)).padStart(2, '0');
      const res = await admin.post('/api/meetings', { title: i === 0 ? 'x'.repeat(200) : `Meeting ${i}`, meetingDate: TODAY, startTime: `${hour}:00` });
      const id = (res.json() as { id: number }).id;
      await admin.put(`/api/meetings/${id}/participants`, { items: [{ name: 'Admin', userId: adminId }] });
    }
    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    const items = ((await feed(t, token, `?date=${TODAY}&tz=Europe/Helsinki`)).json() as Feed).items;
    expect(items).toHaveLength(50);
    const times = items.map((i) => Date.parse(i.time));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    for (const i of items) {
      expect(i.id).toMatch(/^[a-z0-9_.:-]{1,80}$/);
      expect(i.url.startsWith(`${PUBLIC_URL}/meetings/`)).toBe(true);
    }
    expect(items[0]!.title).toHaveLength(160);
    expect(items[0]!.title.endsWith('…')).toBe(true);
  });
});

describe('rate limits', () => {
  it('limits the rate of single sign-on per client address', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const start = () => t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/', remoteAddress: '192.0.2.10' });
    for (let i = 0; i < SIGN_IN_LIMIT.max; i++) expect((await start()).statusCode).toBe(303);
    const limited = await start();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // The callback counts on its own, and another address is not limited.
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x', remoteAddress: '192.0.2.10' })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/', remoteAddress: '192.0.2.11' })).statusCode).toBe(303);
    // Password sign-in keeps its own limiter of failed attempts and is not counted here.
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '192.0.2.10',
      headers: { 'x-requested-with': 'meeting-minutes' },
      payload: { email: 'nobody@example.com', password: 'not the password' },
    });
    expect(login.statusCode).toBe(401);
  });

  it('limits the rate of the suite endpoints per client address', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const notifications = () => t.app.inject({ method: 'GET', url: '/api/suite/notifications', remoteAddress: '192.0.2.20' });
    for (let i = 0; i < SUITE_LIMIT.max; i++) expect((await notifications()).statusCode).toBe(401);
    const limited = await notifications();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
    expect(limited.headers['cache-control']).toBe('no-store');
    // Each route counts on its own.
    expect((await t.app.inject({ method: 'GET', url: '/api/suite/summary', remoteAddress: '192.0.2.20' })).statusCode).toBe(401);
  });
});

describe('configuration', () => {
  it('leaves single sign-on off and password sign-in on by default', async () => {
    const c = loadConfig({ NODE_ENV: 'test' });
    expect(c).toMatchObject({ oidc: null, localLogin: true, publicUrl: null, suiteUrl: null });
    const t = await makeApp();
    const status = (await new Client(t.app).get('/api/auth/status')).json();
    expect(status).toEqual({ setupRequired: true, user: null, localLogin: true, sso: null, suiteUrl: null, suiteTasks: false, suiteBooking: false, suiteBar: false, suiteAgenda: false, suiteProjects: false, suiteCustomers: false });
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/login' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x&code=y' })).statusCode).toBe(404);
  });

  it('builds the redirect URIs from PUBLIC_URL and reads the secret from a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mm-secret-'));
    try {
      writeFileSync(join(dir, 'secret'), 'from-file\n');
      const c = loadConfig({ OIDC_ISSUER: 'https://auth.example.test/realms/jsp-suite/', OIDC_CLIENT_SECRET_FILE: join(dir, 'secret'), PUBLIC_URL: 'https://meetings.example.test/' });
      expect(c.oidc).toEqual({
        issuer: 'https://auth.example.test/realms/jsp-suite',
        clientId: 'meeting-minutes',
        clientSecret: 'from-file',
        providerName: null,
        redirectUri: 'https://meetings.example.test/auth/oidc/callback',
        postLogoutRedirectUri: 'https://meetings.example.test/',
      });
      expect(c.localLogin).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses incomplete single sign-on settings', () => {
    expect(() => loadConfig({ AUTH_LOCAL_LOGIN: 'false' })).toThrow(/AUTH_LOCAL_LOGIN=false needs single sign-on/);
    expect(() => loadConfig({ OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's' })).toThrow(/PUBLIC_URL is required/);
    expect(() => loadConfig({ OIDC_ISSUER: 'https://auth.example.test', PUBLIC_URL: 'https://a.example.test' })).toThrow(/OIDC_CLIENT_SECRET/);
    expect(() => loadConfig({ OIDC_ISSUER: 'auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL: 'https://a.example.test' })).toThrow(/OIDC_ISSUER/);
    expect(() => loadConfig({ SUITE_URL: 'ftp://suite.example.test' })).toThrow(/SUITE_URL/);
  });
});
