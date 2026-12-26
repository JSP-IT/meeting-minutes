// The suite dashboard's Today shows the same as the app: the feed, the agenda with scope=all and the numbers of the
// summary follow one rule for every role (integration contract, "The same logic as in the app").
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, makeApp, setupAdmin, userClient, type Client, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig } from '../src/config.ts';

const CLIENT_ID = 'meeting-minutes';
const TODAY = '2026-06-10';
const WEEK_AHEAD = '2026-06-17';
const RANGE = `from=2026-03-18&to=${WEEK_AHEAD}&tz=Europe/Helsinki`;
const ROLES = ['viewer', 'editor', 'admin'] as const;
type Role = (typeof ROLES)[number];
type Item = { id: string; kind: string; time: string; title: string; detail?: string; tone: string; mine: boolean };

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

interface World {
  t: TestApp;
  admin: Client;
  /** The person whose Today is looked at, in the role of the test. */
  me: Client;
  /** Signs the person in again: the session ends when the clock moves over the night. */
  signIn: () => Promise<void>;
  email: string;
  get: <T>(path: string, lang?: string) => Promise<T>;
  /** Items of the agenda. */
  agenda: (query?: string, lang?: string) => Promise<Item[]>;
  numbers: () => Promise<Record<string, number>>;
  meeting: (body: Record<string, unknown>, participants?: Record<string, unknown>[]) => Promise<number>;
  action: (meetingId: number, body: Record<string, unknown>) => Promise<number>;
  otherId: number;
}

async function world(role: Role): Promise<World> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL: 'https://meetings.example.test' });
  const t: TestApp = await makeApp(new Date(`${TODAY}T09:00:00`), { oidc: c.oidc, publicUrl: c.publicUrl });
  const admin = await setupAdmin(t.app);
  const email = role === 'admin' ? ADMIN.email : 'me@example.com';
  const me = role === 'admin' ? admin : await userClient(t.app, admin, role, email);
  if (role === 'admin') me.userId = (t.db.prepare('SELECT id FROM users').get() as { id: number }).id;
  // The same name as the person's: only the user tells whose an action item is.
  const other = await userClient(t.app, admin, 'editor', 'other@example.com');
  t.db.prepare('UPDATE users SET name = (SELECT name FROM users WHERE id = ?) WHERE id = ?').run(me.userId, other.userId);
  const token = await provider.sign(person('sub-me', email, CLIENT_ID, role));
  const get = async <T>(path: string, lang = 'en') => {
    const res = await t.app.inject({ method: 'GET', url: path, headers: { authorization: `Bearer ${token}`, 'accept-language': lang } });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as T;
  };
  return {
    t,
    admin,
    me,
    signIn: async () => {
      const res = await me.post('/api/auth/login', { email, password: role === 'admin' ? ADMIN.password : 'another secret phrase' });
      expect(res.statusCode, res.body).toBe(200);
    },
    email,
    get,
    agenda: async (query = '&scope=all', lang) => (await get<{ items: Item[] }>(`/api/suite/agenda?${RANGE}${query}`, lang)).items,
    numbers: async () => Object.fromEntries((await get<{ items: { id: string; value: number }[] }>('/api/suite/summary')).items.map((i) => [i.id, i.value])),
    meeting: async (body, participants = []) => {
      const res = await admin.post('/api/meetings', { title: 'Meeting', meetingDate: TODAY, ...body });
      expect(res.statusCode, res.body).toBe(201);
      const id = (res.json() as { id: number }).id;
      expect((await admin.put(`/api/meetings/${id}/participants`, { items: participants })).statusCode).toBe(200);
      return id;
    },
    action: async (meetingId, body) => {
      const res = await admin.post(`/api/meetings/${meetingId}/actions`, { title: 'Action', ...body });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { id: number }).id;
    },
    otherId: other.userId,
  };
}

/** Action items of the person, of another user, of a person known only by name and of nobody: late, today and later. */
async function fill(w: World) {
  const host = await w.meeting({ title: 'Board', meetingDate: '2026-04-01', status: 'held' });
  const ids: Record<string, number> = {};
  for (const [when, dueDate] of [['late', '2026-06-08'], ['today', TODAY], ['later', '2026-06-15']] as const) {
    ids[`mine-${when}`] = await w.action(host, { title: `Mine ${when}`, assigneeUserId: w.me.userId, dueDate });
    ids[`other-${when}`] = await w.action(host, { title: `Other ${when}`, assigneeUserId: w.otherId, dueDate });
    ids[`named-${when}`] = await w.action(host, { title: `Named ${when}`, assigneeName: 'Timo', dueDate });
    ids[`nobody-${when}`] = await w.action(host, { title: `Nobody ${when}`, dueDate });
  }
  return { host, ids };
}

const day = (i: Item) => i.time.slice(0, 10);
const idsOf = (items: Item[]) => items.map((i) => i.id).sort();
const isAction = (i: Item) => i.id.startsWith('action:');
const isMeeting = (i: Item) => i.id.startsWith('meeting:');

describe.each(ROLES)('Today for the role %s', (role) => {
  it('the overdue numbers are the late items of scope=all, also in the app’s own list', async () => {
    const w = await world(role);
    const { host } = await fill(w);
    for (const now of [`${TODAY}T09:00:00`, '2026-06-16T00:30:00']) {
      w.t.clock.now = new Date(now);
      const today = now.slice(0, 10);
      const items = (await w.agenda()).filter(isAction);
      const late = items.filter((i) => day(i) < today);
      const numbers = await w.numbers();
      expect(late.length, now).toBeGreaterThan(0);
      expect(late.length, now).toBe(numbers.overdue_actions);
      expect(late.filter((i) => i.mine).length, now).toBe(numbers.my_overdue_actions);
      expect(late.every((i) => i.tone === 'danger')).toBe(true);
      expect(items.filter((i) => day(i) >= today).every((i) => i.tone === 'warning')).toBe(true);
      await w.signIn();
      expect((await w.me.get('/api/actions?status=overdue')).json()).toHaveLength(late.length);
      // The feed of the day has the same items.
      const feed = await w.get<{ items: Item[] }>(`/api/suite/feed?date=${today}&tz=Europe/Helsinki`);
      expect(idsOf(feed.items.filter((i) => i.kind === 'agenda')), now).toEqual(idsOf(items.filter((i) => day(i) === today)));
    }
    // The open action items of an archived meeting still count, in both.
    w.t.db.prepare("UPDATE meetings SET archived_at = '2026-06-16T00:00:00.000Z' WHERE id = ?").run(host);
    w.t.clock.now = new Date(`${TODAY}T09:00:00`);
    expect((await w.agenda()).filter((i) => isAction(i) && day(i) < TODAY)).toHaveLength((await w.numbers()).overdue_actions!);
  });

  it('the meetings of the next 7 days are the planned meetings of scope=all', async () => {
    const w = await world(role);
    const me = [{ name: 'Me', userId: w.me.userId }];
    const mine = await w.meeting({ title: 'Mine', startTime: '10:00' }, me);
    const guest = await w.meeting({ title: 'Guest', meetingDate: '2026-06-11' }, [{ name: 'Me', email: w.email.toUpperCase() }]);
    const others = await w.meeting({ title: 'Others', meetingDate: WEEK_AHEAD, startTime: '23:30' }, [{ name: 'Me', userId: w.otherId }]);
    await w.meeting({ title: 'After', meetingDate: '2026-06-18' }, me);
    const cancelled = await w.meeting({ title: 'Cancelled', status: 'cancelled' }, me);
    const archived = await w.meeting({ title: 'Archived' }, me);
    await w.admin.post(`/api/meetings/${archived}/archive`);
    const held = await w.meeting({ title: 'Held', meetingDate: '2026-06-09', status: 'held' }, me);
    const heldByOthers = await w.meeting({ title: 'Held by others', meetingDate: '2026-06-09', status: 'held' });

    const items = (await w.agenda()).filter(isMeeting);
    const coming = items.filter((i) => day(i) >= TODAY);
    expect(coming.map((i) => [i.id, i.mine])).toEqual([[`meeting:${mine}`, true], [`meeting:${guest}`, true], [`meeting:${others}`, false]]);
    expect(coming.length).toBe((await w.numbers()).upcoming_meetings);
    // What was held is simply over: the person's own is there without a warning.
    expect(items.find((i) => i.id === `meeting:${held}`)).toMatchObject({ tone: 'neutral', mine: true });
    for (const id of [cancelled, archived, heldByOthers]) expect(items.some((i) => i.id === `meeting:${id}`)).toBe(false);
    expect(items.every((i) => i.tone === 'neutral')).toBe(true);
    // Without scope only the person's own meetings, as before.
    expect((await w.agenda('')).map((i) => i.id)).toEqual([held, mine, guest].map((id) => `meeting:${id}`));
  });

  it('an open action item stays on its day when the day has passed, and is gone when it is done', async () => {
    const w = await world(role);
    const late = `action:${(await fill(w)).ids['mine-late']}:due`;
    const before = await w.agenda();
    expect(before.find((i) => i.id === late)).toMatchObject({ tone: 'danger', title: 'Action item overdue: Mine late', time: '2026-06-08T00:00:00+03:00' });
    expect((await w.agenda('&scope=all', 'fi')).find((i) => i.id === late)!.title).toBe('Toimenpide myöhässä: Mine late');
    expect((await w.agenda('')).find((i) => i.id === late)).toMatchObject({ tone: 'danger', title: 'Action item due: Mine late' });

    expect((await w.admin.patch(`/api/actions/${late.split(':')[1]}`, { status: 'done' })).statusCode).toBe(200);
    const after = await w.agenda();
    expect(idsOf(after)).toEqual(idsOf(before).filter((id) => id !== late));
    expect((await w.numbers()).overdue_actions).toBe(after.filter((i) => isAction(i) && day(i) < TODAY).length);
    const feed = await w.get<{ items: Item[] }>(`/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`);
    expect(feed.items.find((i) => i.id === late.replace(':due', ':done'))).toMatchObject({ tone: 'good', mine: true });
  });

  it('tells the person’s own action items from those of others by the user, not by the name', async () => {
    const w = await world(role);
    const { ids } = await fill(w);
    const byId = new Map((await w.agenda()).map((i) => [i.id, i]));
    for (const when of ['late', 'today', 'later']) {
      expect(byId.get(`action:${ids[`mine-${when}`]}:due`)).toMatchObject({ mine: true, detail: 'Meeting: Board' });
      expect(byId.get(`action:${ids[`other-${when}`]}:due`)).toMatchObject({ mine: false, detail: expect.stringMatching(/^Meeting: Board\. Responsible: ./) });
      expect(byId.get(`action:${ids[`named-${when}`]}:due`)).toMatchObject({ mine: false, detail: 'Meeting: Board. Responsible: Timo' });
      expect(byId.get(`action:${ids[`nobody-${when}`]}:due`)).toMatchObject({ mine: false, detail: 'Meeting: Board' });
    }
  });

  it('without scope, or with an unknown one, there is nothing of others', async () => {
    const w = await world(role);
    const { ids } = await fill(w);
    await w.meeting({ title: 'Others' }, [{ name: 'Me', userId: w.otherId }]);
    const own = Object.entries(ids).filter(([k]) => k.startsWith('mine-')).map(([, id]) => `action:${id}:due`).sort();
    for (const query of ['', '&scope=', '&scope=team', '&scope=ALL', '&scope=all&scope=all']) expect(idsOf(await w.agenda(query)), query).toEqual(own);
  });

  it('scope=all has nothing that the person cannot open in the app', async () => {
    const w = await world(role);
    await fill(w);
    await w.meeting({ title: 'Others' }, [{ name: 'Me', userId: w.otherId }]);
    const actions = ((await w.me.get('/api/actions?status=pending')).json() as { id: number }[]).map((a) => `action:${a.id}:due`);
    for (const i of await w.agenda()) {
      if (isAction(i)) expect(actions).toContain(i.id);
      else expect((await w.me.get(`/api/meetings/${i.id.split(':')[1]}`)).statusCode).toBe(200);
    }
  });
});

it('of more than 500 items scope=all keeps the nearest', async () => {
  const w = await world('viewer');
  const host = await w.meeting({ title: 'Board', meetingDate: '2026-04-01', status: 'held' });
  const first = await w.action(host, { title: 'First', dueDate: '2026-04-01' });
  const copy = w.t.db.prepare(
    "INSERT INTO action_items (meeting_id, title, due_date, status, created_at, updated_at) SELECT meeting_id, 'Bulk', '2026-06-09', status, created_at, updated_at FROM action_items WHERE id = ?",
  );
  for (let i = 0; i < 510; i += 1) copy.run(first);
  const today = await w.action(host, { title: 'Today', dueDate: TODAY });
  const items = await w.agenda();
  expect(items).toHaveLength(500);
  expect(items.at(-1)!.id).toBe(`action:${today}:due`);
  expect(items.some((i) => i.id === `action:${first}:due`)).toBe(false);
});
