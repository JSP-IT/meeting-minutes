import { describe, expect, it } from 'vitest';
import { ADMIN, Client, makeApp, setupAdmin, userClient } from './helpers.ts';
import { seed, seedLang, SAMPLE_USERS } from '../src/seed.ts';

const newMeeting = { title: 'Weekly team meeting', meetingDate: '2026-06-12', startTime: '09:00', endTime: '10:00', location: 'Room 1' };

describe('setup and authentication', () => {
  it('requires setup on an empty database, then allows it only once', async () => {
    const { app } = await makeApp();
    const anon = new Client(app);
    expect((await anon.get('/api/auth/status')).json()).toMatchObject({ setupRequired: true, user: null });
    const admin = await setupAdmin(app);
    const status = (await admin.get('/api/auth/status')).json();
    expect(status).toMatchObject({ setupRequired: false, user: { email: ADMIN.email, role: 'admin' }, organizationName: 'Test Oy' });
    const again = await new Client(app).post('/api/auth/setup', { ...ADMIN, email: 'other@example.com' });
    expect(again.statusCode).toBe(409);
  });

  it('rejects weak setup passwords', async () => {
    const { app } = await makeApp();
    const res = await new Client(app).post('/api/auth/setup', { ...ADMIN, password: 'short' });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0].path).toBe('password');
  });

  it('protects every API route behind a session', async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const anon = new Client(app);
    for (const url of ['/api/dashboard', '/api/meetings', '/api/meetings/1', '/api/actions', '/api/templates', '/api/users', '/api/me']) {
      expect((await anon.get(url)).statusCode, url).toBe(401);
    }
    expect((await anon.post('/api/meetings', newMeeting)).statusCode).toBe(401);
  });

  it('signs in with a case-insensitive email, sets a hardened cookie and signs out', async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const c = new Client(app);
    expect((await c.post('/api/auth/login', { email: 'wrong@example.com', password: ADMIN.password })).statusCode).toBe(401);
    expect((await c.post('/api/auth/login', { email: ADMIN.email, password: 'wrong password' })).statusCode).toBe(401);
    const ok = await c.post('/api/auth/login', { email: 'ADMIN@Example.com', password: ADMIN.password });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect((await c.get('/api/me')).statusCode).toBe(200);
    await c.post('/api/auth/logout');
    expect((await c.get('/api/me')).statusCode).toBe(401);
  });

  it('rate-limits repeated failed sign-ins', async () => {
    const { app } = await makeApp();
    await setupAdmin(app);
    const c = new Client(app);
    for (let i = 0; i < 10; i++) await c.post('/api/auth/login', { email: ADMIN.email, password: 'nope nope nope' });
    const res = await c.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect(res.statusCode).toBe(429);
  });

  it('expires idle sessions', async () => {
    const { app, clock } = await makeApp();
    const admin = await setupAdmin(app);
    clock.now = new Date(clock.now.getTime() + 9 * 3_600_000);
    expect((await admin.get('/api/me')).statusCode).toBe(401);
  });

  it('rejects state-changing requests without the CSRF header', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const res = await app.inject({ method: 'POST', url: '/api/meetings', headers: { cookie: admin.cookie }, payload: newMeeting });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('csrf');
  });

  it('sends security headers and no-store on API responses', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('changes the password and signs out other sessions', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const other = new Client(app);
    await other.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect((await admin.post('/api/me/password', { currentPassword: 'wrong', newPassword: 'a brand new passphrase' })).statusCode).toBe(400);
    expect((await admin.post('/api/me/password', { currentPassword: ADMIN.password, newPassword: 'a brand new passphrase' })).statusCode).toBe(200);
    expect((await admin.get('/api/me')).statusCode).toBe(200);
    expect((await other.get('/api/me')).statusCode).toBe(401);
  });
});

describe('roles', () => {
  it('lets viewers read but not change anything', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const m = (await admin.post('/api/meetings', newMeeting)).json();
    const viewer = await userClient(app, admin, 'viewer', 'viewer@example.com');
    expect((await viewer.get(`/api/meetings/${m.id}`)).statusCode).toBe(200);
    expect((await viewer.get(`/api/meetings/${m.id}/export.md`)).statusCode).toBe(200);
    expect((await viewer.post('/api/meetings', newMeeting)).statusCode).toBe(403);
    expect((await viewer.put(`/api/meetings/${m.id}`, newMeeting)).statusCode).toBe(403);
    expect((await viewer.post(`/api/meetings/${m.id}/actions`, { title: 'x' })).statusCode).toBe(403);
    expect((await viewer.get('/api/users')).statusCode).toBe(403);
  });

  it('lets editors edit meetings but not delete them or manage users', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const editor = await userClient(app, admin, 'editor', 'editor@example.com');
    const m = (await editor.post('/api/meetings', newMeeting)).json();
    expect((await editor.put(`/api/meetings/${m.id}`, { ...newMeeting, status: 'held' })).statusCode).toBe(200);
    expect((await editor.delete(`/api/meetings/${m.id}`)).statusCode).toBe(403);
    expect((await editor.post('/api/users', { name: 'x', email: 'x@example.com', password: 'xxxxxxxxxxxx', role: 'admin' })).statusCode).toBe(403);
    expect((await admin.delete(`/api/meetings/${m.id}`)).statusCode).toBe(204);
  });

  it('keeps at least one active administrator and ends sessions of disabled users', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const me = (await admin.get('/api/me')).json();
    expect((await admin.patch(`/api/users/${me.id}`, { role: 'editor' })).statusCode).toBe(409);
    const editor = await userClient(app, admin, 'editor', 'editor@example.com');
    const editorId = (await editor.get('/api/me')).json().id;
    expect((await admin.patch(`/api/users/${editorId}`, { disabled: true })).statusCode).toBe(200);
    expect((await editor.get('/api/me')).statusCode).toBe(401);
    const relogin = await new Client(app).post('/api/auth/login', { email: 'editor@example.com', password: 'another secret phrase' });
    expect(relogin.statusCode).toBe(401);
  });

  it('rejects duplicate user emails', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const res = await admin.post('/api/users', { name: 'Dup', email: 'ADMIN@example.com', password: 'xxxxxxxxxxxx', role: 'viewer' });
    expect(res.statusCode).toBe(409);
  });
});

describe('acceptance: meeting → decisions → actions → completion → export', () => {
  it('runs the full workflow', async () => {
    const { app, clock } = await makeApp(new Date('2026-06-10T09:00:00'));
    const admin = await setupAdmin(app);

    // Template with a standard agenda
    const tpl = (await admin.post('/api/templates', {
      name: 'Weekly', defaultTitle: 'Weekly team meeting', agenda: [{ title: 'Status', durationMinutes: 10 }, { title: 'AOB' }],
    })).json();

    // Create a meeting from the template
    const created = await admin.post('/api/meetings', { ...newMeeting, templateId: tpl.id });
    expect(created.statusCode).toBe(201);
    const meeting = created.json();
    expect(meeting.agenda.map((a: { title: string }) => a.title)).toEqual(['Status', 'AOB']);

    // Participants and minutes
    await admin.put(`/api/meetings/${meeting.id}/participants`, {
      items: [{ name: 'Aino', role: 'Chair', attendance: 'present' }, { name: 'Mikko', email: 'mikko@example.com', attendance: 'absent' }],
    });
    const statusItem = meeting.agenda[0];
    const withNotes = (await admin.put(`/api/meetings/${meeting.id}/agenda`, {
      items: [{ id: statusItem.id, title: 'Status', notes: 'All projects on track.' }, { title: 'Budget' }],
    })).json();
    expect(withNotes.agenda.map((a: { title: string }) => a.title)).toEqual(['Status', 'Budget']);
    expect(withNotes.agenda[0].id).toBe(statusItem.id);

    // Decisions
    const dec = await admin.put(`/api/meetings/${meeting.id}/decisions`, {
      items: [{ text: 'Approve the Q3 budget', agendaItemId: withNotes.agenda[1].id }, { text: 'Hire a summer trainee' }],
    });
    expect(dec.statusCode).toBe(200);
    expect(dec.json().decisions).toHaveLength(2);

    // Action items
    const me = (await admin.get('/api/me')).json();
    const a1 = (await admin.post(`/api/meetings/${meeting.id}/actions`, {
      title: 'Publish the job ad', assigneeName: 'Admin User', assigneeUserId: me.id, dueDate: '2026-06-11',
    })).json();
    const a2 = (await admin.post(`/api/meetings/${meeting.id}/actions`, { title: 'Book the venue', assigneeName: 'Mikko', dueDate: '2026-06-20' })).json();
    expect(a1.state).toBe('open');

    // Time passes: a1 becomes overdue
    clock.now = new Date('2026-06-12T10:00:00');
    await new Client(app).post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password }); // keep test independent of idle timeout
    admin.cookie = '';
    await admin.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
    const overdue = (await admin.get('/api/actions?status=overdue')).json();
    expect(overdue.map((a: { id: number }) => a.id)).toEqual([a1.id]);
    const dash = (await admin.get('/api/dashboard')).json();
    expect(dash.stats).toMatchObject({ open: 2, overdue: 1, mine: 1 });
    expect(dash.myActions.map((a: { id: number }) => a.id)).toEqual([a1.id]);

    // Complete it
    const doneRes = (await admin.patch(`/api/actions/${a1.id}`, { status: 'done' })).json();
    expect(doneRes.state).toBe('done');
    expect(doneRes.completedAt).toBeTruthy();
    // A partial update keeps the other fields
    expect(doneRes).toMatchObject({ assigneeName: 'Admin User', assigneeUserId: me.id, dueDate: '2026-06-11', title: 'Publish the job ad' });
    expect((await admin.get('/api/actions?status=overdue')).json()).toEqual([]);
    expect((await admin.get('/api/dashboard')).json().stats).toMatchObject({ open: 1, overdue: 0, completedLast30Days: 1 });
    // Reopening clears the completion time
    expect((await admin.patch(`/api/actions/${a2.id}`, { status: 'done' })).json().completedAt).toBeTruthy();
    expect((await admin.patch(`/api/actions/${a2.id}`, { status: 'open' })).json().completedAt).toBeNull();

    // Exports
    const md = await admin.get(`/api/meetings/${meeting.id}/export.md?lang=en`);
    expect(md.statusCode).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.headers['content-disposition']).toBe('attachment; filename="2026-06-12-weekly-team-meeting.md"');
    expect(md.body).toContain('Approve the Q3 budget');
    expect(md.body).toContain('| 1 | Publish the job ad | Admin User | 11 Jun 2026 | Done |');
    const mdFi = await admin.get(`/api/meetings/${meeting.id}/export.md?lang=fi`);
    expect(mdFi.body).toContain('Kokouspöytäkirja');
    const pdf = await admin.get(`/api/meetings/${meeting.id}/export.pdf`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.rawPayload.length).toBeGreaterThan(2000);
  });
});

describe('meetings', () => {
  it('duplicates agenda and participants but not decisions or actions', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const m = (await admin.post('/api/meetings', newMeeting)).json();
    await admin.put(`/api/meetings/${m.id}/agenda`, { items: [{ title: 'Topic', notes: 'Old notes' }] });
    await admin.put(`/api/meetings/${m.id}/participants`, { items: [{ name: 'Aino', attendance: 'present' }] });
    await admin.put(`/api/meetings/${m.id}/decisions`, { items: [{ text: 'Old decision' }] });
    await admin.post(`/api/meetings/${m.id}/actions`, { title: 'Old action' });
    const copy = (await admin.post(`/api/meetings/${m.id}/duplicate`, { meetingDate: '2026-06-19' })).json();
    expect(copy.id).not.toBe(m.id);
    expect(copy.meetingDate).toBe('2026-06-19');
    expect(copy.status).toBe('planned');
    expect(copy.agenda[0]).toMatchObject({ title: 'Topic', notes: '' });
    expect(copy.participants[0]).toMatchObject({ name: 'Aino', attendance: 'invited' });
    expect(copy.decisions).toEqual([]);
    expect(copy.actions).toEqual([]);
  });

  it('archives and restores, and filters by archive state', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const m = (await admin.post('/api/meetings', newMeeting)).json();
    await admin.post(`/api/meetings/${m.id}/archive`);
    expect((await admin.get('/api/meetings')).json().total).toBe(0);
    expect((await admin.get('/api/meetings?archived=only')).json().items[0].id).toBe(m.id);
    await admin.post(`/api/meetings/${m.id}/unarchive`);
    expect((await admin.get('/api/meetings')).json().total).toBe(1);
  });

  it('searches titles, agenda, decisions and participants, with literal wildcards', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const a = (await admin.post('/api/meetings', { ...newMeeting, title: 'Budget review' })).json();
    const b = (await admin.post('/api/meetings', { ...newMeeting, title: 'Kick-off', meetingDate: '2026-05-01' })).json();
    await admin.put(`/api/meetings/${b.id}/decisions`, { items: [{ text: 'Use 100% recycled paper' }] });
    await admin.put(`/api/meetings/${b.id}/participants`, { items: [{ name: 'Helena Mäkinen' }] });
    const ids = async (q: string) => (await admin.get(`/api/meetings?q=${encodeURIComponent(q)}`)).json().items.map((m: { id: number }) => m.id);
    expect(await ids('budget')).toEqual([a.id]);
    expect(await ids('recycled')).toEqual([b.id]);
    expect(await ids('Mäkinen')).toEqual([b.id]);
    expect(await ids('100%')).toEqual([b.id]);
    expect(await ids('%')).toEqual([b.id]);
    expect(await ids('_')).toEqual([]);
    const ranged = (await admin.get('/api/meetings?from=2026-06-01&to=2026-06-30')).json();
    expect(ranged.items.map((m: { id: number }) => m.id)).toEqual([a.id]);
  });

  it('validates ids and payloads', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    expect((await admin.get('/api/meetings/abc')).statusCode).toBe(400);
    expect((await admin.get('/api/meetings/999')).statusCode).toBe(404);
    expect((await admin.post('/api/meetings', { title: '' })).statusCode).toBe(400);
    expect((await admin.post('/api/meetings', { ...newMeeting, templateId: 999 })).statusCode).toBe(404);
  });

  it('refuses agenda items, decisions and actions that belong to another meeting', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const m1 = (await admin.post('/api/meetings', newMeeting)).json();
    const m2 = (await admin.post('/api/meetings', newMeeting)).json();
    const ag = (await admin.put(`/api/meetings/${m1.id}/agenda`, { items: [{ title: 'A' }] })).json().agenda[0];
    expect((await admin.put(`/api/meetings/${m2.id}/agenda`, { items: [{ id: ag.id, title: 'stolen' }] })).statusCode).toBe(409);
    expect((await admin.put(`/api/meetings/${m2.id}/decisions`, { items: [{ text: 'x', agendaItemId: ag.id }] })).statusCode).toBe(409);
    expect((await admin.post(`/api/meetings/${m2.id}/actions`, { title: 'x', agendaItemId: ag.id })).statusCode).toBe(409);
    expect((await admin.post(`/api/meetings/${m2.id}/actions`, { title: 'x', assigneeUserId: 999 })).statusCode).toBe(409);
  });
});

describe('templates', () => {
  it('creates, updates and deletes templates', async () => {
    const { app } = await makeApp();
    const admin = await setupAdmin(app);
    const t = (await admin.post('/api/templates', { name: 'Board', agenda: [{ title: 'Opening' }] })).json();
    const u = (await admin.put(`/api/templates/${t.id}`, { name: 'Board meeting', agenda: [{ title: 'Opening' }, { title: 'Closing' }] })).json();
    expect(u.agenda).toHaveLength(2);
    expect((await admin.get('/api/templates')).json()).toHaveLength(1);
    expect((await admin.delete(`/api/templates/${t.id}`)).statusCode).toBe(204);
    expect((await admin.get(`/api/templates/${t.id}`)).statusCode).toBe(404);
  });
});

describe('sample data', () => {
  it('seeds a working demo that sample users can sign in to', async () => {
    const { app, db, clock } = await makeApp();
    await seed(db, clock.now);
    const c = new Client(app);
    const u = SAMPLE_USERS[1];
    expect((await c.post('/api/auth/login', { email: u.email, password: u.password })).statusCode).toBe(200);
    const dash = (await c.get('/api/dashboard')).json();
    expect(dash.upcoming.length).toBeGreaterThanOrEqual(3);
    expect(dash.stats.overdue).toBeGreaterThanOrEqual(1);
    expect((await c.get('/api/templates')).json()).toHaveLength(4);
    await expect(seed(db, clock.now)).rejects.toThrow(/already has users/);
  });

  it('seeds the same data in Finnish with --lang fi', async () => {
    const en = await makeApp();
    const fi = await makeApp();
    await seed(en.db, en.clock.now, { lang: 'en' });
    await seed(fi.db, fi.clock.now, { lang: 'fi' });
    // The same meetings, agenda items, decisions, action items and participants, with the same dates and states.
    const shape = (db: typeof en.db) => ({
      meetings: db.prepare('SELECT meeting_date, start_time, end_time, status, archived_at IS NOT NULL AS archived FROM meetings ORDER BY id').all(),
      agenda: db.prepare('SELECT meeting_id, duration_minutes, presenter FROM agenda_items ORDER BY id').all(),
      decisions: db.prepare('SELECT meeting_id, agenda_item_id FROM decisions ORDER BY id').all(),
      actions: db.prepare('SELECT meeting_id, assignee_name, due_date, status FROM action_items ORDER BY id').all(),
      participants: db.prepare('SELECT meeting_id, name, attendance FROM participants ORDER BY id').all(),
      templates: db.prepare('SELECT duration_minutes FROM templates ORDER BY id').all(),
    });
    expect(shape(fi.db)).toEqual(shape(en.db));
    const titles = (db: typeof en.db) => (db.prepare('SELECT title FROM meetings ORDER BY id').all() as { title: string }[]).map((m) => m.title);
    expect(titles(en.db)[0]).toBe('Weekly team meeting');
    expect(titles(fi.db)[0]).toBe('Tiimin viikkopalaveri');
    // Every text is translated: no meeting, template, agenda item, decision or action item has the same text in both.
    const texts = (db: typeof en.db) => [
      'SELECT title, description, location FROM meetings ORDER BY id',
      'SELECT title, notes FROM agenda_items ORDER BY id',
      'SELECT text FROM decisions ORDER BY id',
      'SELECT title, description FROM action_items ORDER BY id',
      'SELECT name, description, default_title, default_location FROM templates ORDER BY id',
      'SELECT title FROM template_agenda_items ORDER BY id',
    ].flatMap((sql) => (db.prepare(sql).all() as Record<string, string>[]).flatMap((row) => Object.values(row)));
    const enTexts = texts(en.db);
    const fiTexts = texts(fi.db);
    expect(fiTexts).toHaveLength(enTexts.length);
    expect(fiTexts.filter((t, i) => t !== '' && t === enTexts[i])).toEqual(['Teams', 'Kauppakeskus Pohjola', 'Teams', 'Teams']);
    expect(enTexts.filter((t) => /Johtoryhmä|Kuukausipalaveri|Työhyvinvointi|Kyselyn|Neuvotteluhuone/.test(t))).toEqual([]);
    const locales = (db: typeof en.db) => (db.prepare('SELECT locale FROM users ORDER BY id').all() as { locale: string }[]).map((u) => u.locale);
    expect(locales(en.db)).toEqual(['fi', 'en', 'en']);
    expect(locales(fi.db)).toEqual(['fi', 'fi', 'fi']);
  });

  it('takes the language from --lang, then SEED_LANG, else English', () => {
    expect(seedLang([])).toBe('en');
    expect(seedLang([], 'fi')).toBe('fi');
    expect(seedLang(['--lang', 'fi'])).toBe('fi');
    expect(seedLang(['--force', '--lang', 'en'], 'fi')).toBe('en');
    expect(() => seedLang(['--lang', 'sv'])).toThrow(/--lang must be/);
    expect(() => seedLang([], 'de')).toThrow(/--lang must be/);
  });
});

describe('serving the web client', () => {
  it('serves index.html for app routes and 404 for missing files', async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'mm-client-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
    const { buildApp } = await import('../src/app.ts');
    const { openDatabase } = await import('../src/db/database.ts');
    const { loadConfig } = await import('../src/config.ts');
    const app = await buildApp({ config: { ...loadConfig({}), clientDir: dir, cookieSecure: false }, db: openDatabase(':memory:') });
    const page = await app.inject({ method: 'GET', url: '/meetings/12?tab=actions' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('id="root"');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect((await app.inject({ method: 'GET', url: '/assets/app.js' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/assets/missing-123.js' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/nope' })).statusCode).toBe(404);
  });
});
