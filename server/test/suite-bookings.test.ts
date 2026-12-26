// A meeting room for a meeting from Office Booking (SUITE_BOOKING_URL): the calls to its booking endpoints (a fake on a
// local HTTP server), how their answers are handled, and how the booking follows the meeting. No network access.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { expectedAttendees, meetingSlot, parseAvailability, parseBooking } from '../src/services/suite-bookings.ts';
import { Client, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';

const CLIENT_ID = 'meeting-minutes';
const PUBLIC_URL = 'https://meetings.example.test';

// ---- Fake Office Booking ---------------------------------------------------------------------------

interface Received {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | undefined;
}
type Answer = { status: number; body?: unknown };

interface FakeBooking {
  url: string;
  received: Received[];
  /** Answers by "METHOD /path" (without the query); a function is called with the request. */
  answers: Map<string, Answer | ((r: Received) => Answer)>;
  close(): Promise<void>;
}

async function startOfficeBooking(): Promise<FakeBooking> {
  const received: Received[] = [];
  const answers = new Map<string, Answer | ((r: Received) => Answer)>();
  const server: Server = createServer((req, res) => {
    let data = '';
    req.on('data', (chunk: Buffer) => (data += chunk.toString()));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const r: Received = {
        method: req.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        headers: req.headers,
        body: data ? (JSON.parse(data) as Record<string, unknown>) : undefined,
      };
      received.push(r);
      const a = answers.get(`${r.method} ${r.path}`);
      const answer = typeof a === 'function' ? a(r) : (a ?? { status: 404, body: { error: 'not_found', message: 'Not found.' } });
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body ?? {}));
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

const ROOM = { id: '7', name: 'Room Aalto', location: '2nd floor', type: 'room', capacity: 8 };

/** Office Booking's answer for a booking of ROOM at the request's time. */
const booked = (id: string, r: Received, status = 'active') => ({
  status: r.method === 'POST' ? 201 : 200,
  body: {
    contract: 1,
    app: 'office-booking',
    booking: {
      id,
      status,
      start: (r.body?.start as string | undefined) ?? '2026-12-14T10:00:00+02:00',
      end: (r.body?.end as string | undefined) ?? '2026-12-14T11:00:00+02:00',
      title: r.body?.title ?? 'Weekly meeting',
      url: `https://booking.example.test/bookings/${id}`,
      version: 1,
      resource: { id: ROOM.id, name: ROOM.name, location: ROOM.location, type: 'room' },
    },
  },
});

let provider: FakeProvider;
let ob: FakeBooking;

beforeAll(async () => {
  provider = await startProvider();
  ob = await startOfficeBooking();
});
afterAll(async () => {
  await Promise.all([provider.close(), ob.close()]);
});
afterEach(() => {
  ob.received.length = 0;
  ob.answers.clear();
});

// ---- App and sign-in -------------------------------------------------------------------------------

function config(env: Record<string, string> = {}): Config {
  return {
    ...loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL, SUITE_BOOKING_URL: `${ob.url}/`, ...env }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
  };
}

async function makeBookingApp(env: Record<string, string> = {}): Promise<TestApp> {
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
  const idToken = await provider.sign({ ...person(`sub-b${n}`, `booker${n}@example.com`, CLIENT_ID, ...roles), nonce: q.get('nonce') });
  provider.expectCode(`code-b${n}`, idToken, q.get('code_challenge')!, issued);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=code-b${n}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]! },
  });
  expect(callback.statusCode, callback.body).toBe(303);
  const session = ([] as string[]).concat(callback.headers['set-cookie'] ?? []).find((c) => c.startsWith('mm_session='))!;
  const client = new Client(t.app);
  client.cookie = session.split(';')[0]!;
  return { client, token: issued.accessToken, sub: `sub-b${n}`, email: `booker${n}@example.com` };
}

const MEETING = { title: 'Weekly meeting', meetingDate: '2026-12-14', startTime: '10:10', endTime: '10:50', location: '', status: 'planned' };

async function meeting(c: Client, fields: Record<string, unknown> = {}) {
  const res = await c.post('/api/meetings', { ...MEETING, ...fields });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: number };
}

/** Books ROOM for a new meeting through the API, with Office Booking answering booking `id`. */
async function bookedMeeting(c: Client, id = '41', fields: Record<string, unknown> = {}) {
  const m = await meeting(c, fields);
  ob.answers.set('POST /api/suite/bookings', (r) => booked(id, r));
  const res = await c.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id });
  expect(res.json(), res.body).toMatchObject({ state: 'ok' });
  ob.received.length = 0;
  return m;
}

const rowOf = (t: TestApp, meetingId: number) => t.db.prepare('SELECT * FROM meeting_bookings WHERE meeting_id = ?').get(meetingId) as Record<string, unknown> | undefined;
/** The Idempotency-Key of the meeting's nth booking: the meeting's number and its own random part. */
const bookingKey = (t: TestApp, meetingId: number, attempt: number) => {
  const { send_key: random } = t.db.prepare('SELECT send_key FROM meetings WHERE id = ?').get(meetingId) as { send_key: string };
  expect(random).toMatch(/^[0-9a-f]{8}$/);
  return `meeting-minutes:meeting:${meetingId}-${random}:booking:${attempt}`;
};
const put = (c: Client, id: number, fields: Record<string, unknown>) => c.put(`/api/meetings/${id}`, { ...MEETING, ...fields });

// ---- Tests ----------------------------------------------------------------------------------------

describe('SUITE_BOOKING_URL', () => {
  it('reads one base URL without a trailing slash, and only with single sign-on', () => {
    const base = { OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL };
    expect(loadConfig({ ...base, SUITE_BOOKING_URL: ' http://office-booking:8080// ' }).suiteBookingUrl).toBe('http://office-booking:8080');
    expect(loadConfig({ SUITE_BOOKING_URL: 'http://office-booking:8080' }).suiteBookingUrl).toBeNull();
    expect(loadConfig(base).suiteBookingUrl).toBeNull();
    expect(() => loadConfig({ ...base, SUITE_BOOKING_URL: 'ftp://booking.example.test' })).toThrow(/SUITE_BOOKING_URL/);
  });

  it('is off without the setting: the routes answer 404 and the status says so', async () => {
    const t = await makeBookingApp({ SUITE_BOOKING_URL: '' });
    const { client } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteBooking: false });
    const m = await meeting(client);
    expect((await client.get(`/api/meetings/${m.id}/room-booking/availability`)).statusCode).toBe(404);
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: '7' })).statusCode).toBe(404);
    expect((await client.get(`/api/meetings/${m.id}`)).json()).toMatchObject({ roomBooking: null });
    expect(ob.received).toEqual([]);
  });
});

describe('meeting times for Office Booking', () => {
  it('widens the meeting to 15-minute steps in the time zone, across midnight too', () => {
    const tz = 'Europe/Helsinki';
    expect(meetingSlot({ meetingDate: '2026-12-14', startTime: '10:10', endTime: '10:50' }, tz)).toEqual({ start: '2026-12-14T10:00:00+02:00', end: '2026-12-14T11:00:00+02:00' });
    expect(meetingSlot({ meetingDate: '2026-06-14', startTime: '09:00', endTime: '09:30' }, tz)).toEqual({ start: '2026-06-14T09:00:00+03:00', end: '2026-06-14T09:30:00+03:00' });
    expect(meetingSlot({ meetingDate: '2026-12-31', startTime: '23:20', endTime: '23:59' }, tz)).toEqual({ start: '2026-12-31T23:15:00+02:00', end: '2027-01-01T00:00:00+02:00' });
    expect(meetingSlot({ meetingDate: '2026-12-14', startTime: '10:00', endTime: null }, tz)).toBeNull();
    expect(meetingSlot({ meetingDate: '2026-12-14', startTime: null, endTime: null }, tz)).toBeNull();
  });

  it('counts the people expected: not those absent or excused', () => {
    const p = (attendance: string) => ({ attendance }) as never;
    expect(expectedAttendees({ participants: [p('present'), p('invited'), p('absent'), p('excused')] })).toBe(2);
    expect(expectedAttendees({ participants: [p('absent')] })).toBeNull();
  });

  it('accepts only answers of the contract shape and links only http(s) addresses', () => {
    const answer = booked('41', { method: 'GET', path: '', query: new URLSearchParams(), headers: {}, body: undefined }).body;
    expect(parseBooking(answer)).toMatchObject({ id: '41', status: 'active', resource: { id: '7', name: 'Room Aalto' } });
    const bad = (change: (b: Record<string, unknown>) => void) => {
      const copy = JSON.parse(JSON.stringify(answer)) as { booking: Record<string, unknown> };
      change(copy.booking);
      return parseBooking(copy);
    };
    expect(bad((b) => (b.url = 'javascript:alert(1)'))).toMatchObject({ url: '' });
    expect(bad((b) => (b.id = 'a b'))).toBeNull();
    expect(bad((b) => (b.status = 'maybe'))).toBeNull();
    expect(bad((b) => (b.start = 'tomorrow'))).toBeNull();
    expect(bad((b) => (b.resource = { id: '7', name: 'Line\nbreak' }))).toBeNull();
    expect(parseBooking({ ...answer, app: 'other-app' })).toBeNull();

    const rooms = parseAvailability({
      contract: 1,
      app: 'office-booking',
      start: '2026-12-14T10:00:00+02:00',
      end: '2026-12-14T11:00:00+02:00',
      resources: [
        { ...ROOM, available: true },
        { id: '8', name: 'Room Kekkonen', available: false, reason: 'booked', message: 'Already booked.' },
        { id: '8', name: 'Duplicate', available: true },
        { id: '9', name: 'No answer' },
        { id: '10', name: 'Odd reason', available: false, reason: 'Not A Reason', message: 42 },
      ],
    });
    expect(rooms?.rooms).toEqual([
      { id: '7', name: 'Room Aalto', location: '2nd floor', capacity: 8, available: true, reason: '', message: '' },
      { id: '8', name: 'Room Kekkonen', location: '', capacity: null, available: false, reason: 'booked', message: 'Already booked.' },
      { id: '10', name: 'Odd reason', location: '', capacity: null, available: false, reason: '', message: '' },
    ]);
    expect(parseAvailability({ contract: 1, app: 'office-booking', start: 'x', end: 'y', resources: [] })).toBeNull();
  });
});

describe('booking a room for a meeting', () => {
  it('lists the rooms for the meeting time with the person token and the expected attendees', async () => {
    const t = await makeBookingApp();
    const { client, token } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteBooking: true });
    const m = await meeting(client);
    expect((await client.put(`/api/meetings/${m.id}/participants`, { items: [{ name: 'Aino Example', attendance: 'present' }, { name: 'Eero Example', attendance: 'excused' }] })).statusCode).toBe(200);
    const slot = meetingSlot(MEETING)!;
    ob.answers.set('GET /api/suite/bookings/availability', {
      status: 200,
      body: { contract: 1, app: 'office-booking', ...slot, resources: [{ ...ROOM, available: true }] },
    });
    const res = await client.get(`/api/meetings/${m.id}/room-booking/availability`);
    expect(res.json()).toEqual({ state: 'ok', ...slot, attendees: 1, rooms: [{ id: '7', name: 'Room Aalto', location: '2nd floor', capacity: 8, available: true, reason: '', message: '' }] });
    const [call] = ob.received;
    expect(call!.headers.authorization).toBe(`Bearer ${token}`);
    expect(Object.fromEntries(call!.query)).toEqual({ ...slot, type: 'room', attendees: '1' });

    // A meeting without a time is not asked about; a viewer cannot ask at all.
    const noTime = await meeting(client, { startTime: null, endTime: null });
    expect((await client.get(`/api/meetings/${noTime.id}/room-booking/availability`)).json()).toEqual({ state: 'no_time' });
    const viewer = await signIn(t, ['viewer']);
    expect((await viewer.client.get(`/api/meetings/${m.id}/room-booking/availability`)).statusCode).toBe(403);
    expect(ob.received).toHaveLength(1);
  });

  it('tells clearly when Office Booking is not reached or answers in another shape', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    ob.answers.set('GET /api/suite/bookings/availability', { status: 503, body: { error: 'unavailable' } });
    expect((await client.get(`/api/meetings/${m.id}/room-booking/availability`)).json()).toEqual({ state: 'unavailable' });
    ob.answers.set('GET /api/suite/bookings/availability', { status: 200, body: { resources: 'many' } });
    expect((await client.get(`/api/meetings/${m.id}/room-booking/availability`)).json()).toEqual({ state: 'unavailable' });
    ob.answers.set('GET /api/suite/bookings/availability', { status: 401, body: {} });
    expect((await client.get(`/api/meetings/${m.id}/room-booking/availability`)).json()).toEqual({ state: 'sign_in' });
    // An Office Booking without the booking endpoints.
    ob.answers.set('GET /api/suite/bookings/availability', { status: 405, body: {} });
    expect((await client.get(`/api/meetings/${m.id}/room-booking/availability`)).json()).toEqual({ state: 'unsupported' });
  });

  it('books the room with an Idempotency-Key and the meeting as its source, and shows it on the meeting', async () => {
    const t = await makeBookingApp();
    const { client, token } = await signIn(t);
    const m = await meeting(client);
    ob.answers.set('POST /api/suite/bookings', (r) => booked('41', r));
    const res = await client.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id });
    const answer = res.json() as { state: string; meeting: { roomBooking: Record<string, unknown> } };
    expect(answer.state).toBe('ok');
    const slot = meetingSlot(MEETING)!;
    expect(answer.meeting.roomBooking).toMatchObject({
      resourceName: 'Room Aalto',
      location: '2nd floor',
      ...slot,
      url: 'https://booking.example.test/bookings/41',
      status: 'active',
      sync: 'ok',
      syncError: '',
    });
    const [call] = ob.received;
    expect(call!.headers.authorization).toBe(`Bearer ${token}`);
    expect(call!.headers['idempotency-key']).toBe(bookingKey(t, m.id, 1));
    expect(call!.body).toEqual({
      resource: '7',
      ...slot,
      title: 'Weekly meeting',
      attendees: null,
      private: false,
      source: { app: 'meeting-minutes', title: 'Weekly meeting 14 Dec 2026', url: `${PUBLIC_URL}/meetings/${m.id}` },
    });
    expect((await client.get(`/api/meetings/${m.id}`)).json()).toMatchObject({ roomBooking: { resourceName: 'Room Aalto' } });

    // One room per meeting.
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: '8' })).json()).toEqual({ state: 'already_booked' });
    expect(ob.received).toHaveLength(1);
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: 'not valid' })).statusCode).toBe(400);
  });

  it("passes on Office Booking's refusal with its reason and message, and books nothing", async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    ob.answers.set('POST /api/suite/bookings', { status: 409, body: { error: 'not_bookable', reason: 'booked', message: 'Room Aalto is already booked then.' } });
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id })).json()).toEqual({
      state: 'not_bookable',
      reason: 'booked',
      message: 'Room Aalto is already booked then.',
    });
    ob.answers.set('POST /api/suite/bookings', { status: 404, body: { error: 'not_found', message: 'No such resource.' } });
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: '99' })).json()).toMatchObject({ state: 'not_found' });
    ob.answers.set('POST /api/suite/bookings', { status: 403, body: { error: 'forbidden' } });
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id })).json()).toEqual({ state: 'forbidden' });
    expect(rowOf(t, m.id)).toBeUndefined();
    const noTime = await meeting(client, { startTime: null, endTime: null });
    expect((await client.post(`/api/meetings/${noTime.id}/room-booking`, { resource: ROOM.id })).json()).toEqual({ state: 'no_time' });
  });

  it('books with the next key when Office Booking already used the key for another request', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await meeting(client);
    ob.answers.set('POST /api/suite/bookings', (r) =>
      r.headers['idempotency-key'] === bookingKey(t, m.id, 1)
        ? { status: 422, body: { error: 'idempotency_key_reused', message: 'The key was used for another request.' } }
        : booked('42', r),
    );
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id })).json()).toMatchObject({ state: 'ok' });
    expect(ob.received.map((r) => r.headers['idempotency-key'])).toEqual([bookingKey(t, m.id, 1), bookingKey(t, m.id, 2)]);
    expect(rowOf(t, m.id)).toMatchObject({ booking_id: '42', attempt: 2 });
  });
});

describe('the booking follows the meeting', () => {
  it('changes the booking with the meeting time and title, and only then', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await bookedMeeting(client);
    ob.answers.set('PUT /api/suite/bookings/41', (r) => booked('41', r));

    // The location or the notes do not change the booking.
    expect((await put(client, m.id, { location: 'Upstairs' })).statusCode).toBe(200);
    expect(ob.received).toEqual([]);

    const res = await put(client, m.id, { title: 'Weekly meeting (moved)', startTime: '13:00', endTime: '14:00' });
    expect(res.statusCode, res.body).toBe(200);
    const slot = meetingSlot({ ...MEETING, startTime: '13:00', endTime: '14:00' })!;
    expect(ob.received).toHaveLength(1);
    expect(ob.received[0]).toMatchObject({ method: 'PUT', body: { resource: '7', ...slot, title: 'Weekly meeting (moved)' } });
    expect(res.json()).toMatchObject({ startTime: '13:00', roomBooking: { ...slot, sync: 'ok' } });
  });

  it('keeps the meeting change when Office Booking is down, shows the booking out of step, and tries again', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await bookedMeeting(client);
    ob.answers.set('PUT /api/suite/bookings/41', { status: 503 });
    const res = await put(client, m.id, { startTime: '13:00', endTime: '14:00' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ startTime: '13:00', roomBooking: { start: meetingSlot(MEETING)!.start, sync: 'update', syncError: 'unavailable' } });

    // A refusal keeps Office Booking's message for the person.
    ob.answers.set('PUT /api/suite/bookings/41', { status: 409, body: { error: 'not_bookable', reason: 'booked', message: 'Room Aalto is already booked then.' } });
    const refused = await client.post(`/api/meetings/${m.id}/room-booking/sync`);
    expect(refused.json()).toMatchObject({ state: 'not_bookable', meeting: { roomBooking: { sync: 'update', syncError: 'not_bookable', syncMessage: 'Room Aalto is already booked then.' } } });

    ob.answers.set('PUT /api/suite/bookings/41', (r) => booked('41', r));
    const retried = await client.post(`/api/meetings/${m.id}/room-booking/sync`);
    expect(retried.json()).toMatchObject({ state: 'ok', meeting: { roomBooking: { start: meetingSlot({ ...MEETING, startTime: '13:00', endTime: '14:00' })!.start, sync: 'ok' } } });
    // Another try when all is in step calls nobody.
    ob.received.length = 0;
    expect((await client.post(`/api/meetings/${m.id}/room-booking/sync`)).json()).toMatchObject({ state: 'ok' });
    expect(ob.received).toEqual([]);
  });

  it('cancels the booking with a cancelled meeting, and books again with a new key', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await bookedMeeting(client);
    ob.answers.set('DELETE /api/suite/bookings/41', (r) => booked('41', r, 'cancelled'));
    const res = await put(client, m.id, { status: 'cancelled' });
    expect(res.json()).toMatchObject({ status: 'cancelled', roomBooking: null });
    expect(ob.received.map((r) => `${r.method} ${r.path}`)).toEqual(['DELETE /api/suite/bookings/41']);

    // Planned again: a new booking, with the next key.
    expect((await put(client, m.id, { status: 'planned' })).json()).toMatchObject({ roomBooking: null });
    ob.answers.set('POST /api/suite/bookings', (r) => booked('43', r));
    expect((await client.post(`/api/meetings/${m.id}/room-booking`, { resource: ROOM.id })).json()).toMatchObject({ state: 'ok' });
    expect(ob.received.at(-1)!.headers['idempotency-key']).toBe(bookingKey(t, m.id, 2));
  });

  it('cancels the booking from the meeting and treats one cancelled or gone in Office Booking as cancelled', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t);
    const m = await bookedMeeting(client);
    ob.answers.set('DELETE /api/suite/bookings/41', { status: 503 });
    expect((await client.delete(`/api/meetings/${m.id}/room-booking`)).json()).toMatchObject({ state: 'unavailable', meeting: { roomBooking: { sync: 'cancel' } } });
    // Gone in Office Booking for the person who booked it: nothing to keep in step any more.
    ob.answers.delete('DELETE /api/suite/bookings/41');
    expect((await client.post(`/api/meetings/${m.id}/room-booking/sync`)).json()).toMatchObject({ state: 'ok', meeting: { roomBooking: null } });
    expect((await client.delete(`/api/meetings/${m.id}/room-booking`)).json()).toMatchObject({ state: 'none' });

    const other = await bookedMeeting(client, '44', { meetingDate: '2026-12-15' });
    ob.answers.set('PUT /api/suite/bookings/44', { status: 409, body: { error: 'not_bookable', reason: 'cancelled', message: 'The booking is cancelled.' } });
    expect((await put(client, other.id, { meetingDate: '2026-12-15', startTime: '12:00', endTime: '13:00' })).json()).toMatchObject({ roomBooking: null });
  });

  it("does not change someone else's booking: it shows who can", async () => {
    const t = await makeBookingApp();
    const first = await signIn(t);
    const m = await bookedMeeting(first.client);
    const second = await signIn(t);
    // Office Booking does not show the first person's booking to the second.
    ob.answers.set('PUT /api/suite/bookings/41', (r) => (r.headers.authorization === `Bearer ${first.token}` ? booked('41', r) : { status: 404, body: { error: 'not_found' } }));
    const res = await put(second.client, m.id, { startTime: '13:00', endTime: '14:00' });
    expect(res.json()).toMatchObject({ roomBooking: { sync: 'update', syncError: 'not_owner', bookedBy: expect.any(String) } });
    expect(ob.received.at(-1)!.headers.authorization).toBe(`Bearer ${second.token}`);
    // The person who booked it brings it in step.
    expect((await first.client.post(`/api/meetings/${m.id}/room-booking/sync`)).json()).toMatchObject({ state: 'ok', meeting: { roomBooking: { sync: 'ok' } } });
  });

  it('cancels the booking when the meeting is deleted, and names one that could not be cancelled', async () => {
    const t = await makeBookingApp();
    const { client } = await signIn(t, ['admin']);
    const m = await bookedMeeting(client);
    ob.answers.set('DELETE /api/suite/bookings/41', (r) => booked('41', r, 'cancelled'));
    expect((await client.delete(`/api/meetings/${m.id}`)).statusCode).toBe(204);
    expect(ob.received.map((r) => r.method)).toEqual(['DELETE']);
    expect(rowOf(t, m.id)).toBeUndefined();

    const kept = await bookedMeeting(client, '45');
    ob.answers.set('DELETE /api/suite/bookings/45', { status: 503 });
    const res = await client.delete(`/api/meetings/${kept.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ roomBookingKept: { url: 'https://booking.example.test/bookings/45' } });
    expect((await client.get(`/api/meetings/${kept.id}`)).statusCode).toBe(404);
  });
});

describe('export and import', () => {
  const bearer = async (sub: string, email: string) => ({ authorization: `Bearer ${await provider.sign(person(sub, email, CLIENT_ID, 'admin'))}` });

  it('keeps the room booking, rewrites its address, and imports older documents without bookings', async () => {
    const source = await makeBookingApp();
    const admin = await signIn(source, ['admin']);
    const m = await bookedMeeting(admin.client);
    const headers = await bearer(admin.sub, admin.email);
    const exported = await source.app.inject({ method: 'GET', url: '/api/suite/export', headers });
    expect(exported.statusCode, exported.body).toBe(200);
    const doc = exported.json() as { data: Record<string, unknown[]> };
    const slot = meetingSlot(MEETING)!;
    expect(doc.data.meetingBookings).toEqual([
      {
        meetingId: m.id,
        bookingId: '41',
        bookingUrl: 'https://booking.example.test/bookings/41',
        resourceId: '7',
        resourceName: 'Room Aalto',
        resourceLocation: '2nd floor',
        startAt: slot.start,
        endAt: slot.end,
        status: 'active',
        attempt: 1,
        sync: 'ok',
        syncError: '',
        syncMessage: '',
        bookedAt: source.clock.now.toISOString(),
        bookedBy: 'u1',
      },
    ]);

    const target = await makeBookingApp();
    const imported = await target.app.inject({
      method: 'POST',
      url: '/api/suite/import',
      headers,
      payload: { contract: 1, exportId: '5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e12', document: doc, urlRewrites: [{ from: 'https://booking.example.test/', to: 'https://rooms.example.test/' }] },
    });
    expect(imported.statusCode, imported.body).toBe(200);
    expect(target.db.prepare('SELECT booking_id, booking_url, booked_by FROM meeting_bookings').all()).toEqual([
      { booking_id: '41', booking_url: 'https://rooms.example.test/bookings/41', booked_by: expect.any(Number) },
    ]);

    // A document of an earlier version has no meetingBookings.
    const older = JSON.parse(JSON.stringify(doc)) as typeof doc;
    delete older.data.meetingBookings;
    const fresh = await makeBookingApp();
    const res = await fresh.app.inject({ method: 'POST', url: '/api/suite/import', headers, payload: { contract: 1, exportId: '5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e13', document: older } });
    expect(res.statusCode, res.body).toBe(200);
    expect(fresh.db.prepare('SELECT COUNT(*) AS n FROM meeting_bookings').get()).toEqual({ n: 0 });
  });
});
