// A meeting room for a meeting from Office Booking (SUITE_BOOKING_URL), through its booking endpoints: the free rooms
// for the meeting's time (GET /api/suite/bookings/availability), booking one (POST /api/suite/bookings) and keeping
// the booking in step with the meeting (PUT and DELETE /api/suite/bookings/{id}). Every call carries the signed-in
// person's own access token, so a booking is always that person's own booking in Office Booking, with their rights
// there. Answers from Office Booking are untrusted: their shape is checked, text is only ever shown escaped, and only
// http(s) URLs are linked. When Office Booking cannot be reached or refuses a change, the meeting keeps its own change
// and the booking is marked as not in step, to be tried again.
import type { Db } from '../db/database.ts';
import { formatDate, type Lang } from '../export/labels.ts';
import { formatInZone, instantInZone, serverTimeZone, addDays } from './dates.ts';
import type { MeetingDetail, MeetingService } from './meetings.ts';
import { isHttpUrl, type CallError, type CallState, type SuiteCalls } from './suite-calls.ts';
import { sendRef, shorten } from './suite-tasks.ts';
import { APP_ID } from './suite-summary.ts';

/** Office Booking's step of booking times, in minutes. */
const GRID_MINUTES = 15;
const TITLE_MAX = 150;
const SOURCE_TITLE_MAX = 200;
const MAX_RESOURCES = 200;
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const REASON_PATTERN = /^[a-z0-9_]{1,80}$/;

type Log = Parameters<SuiteCalls['call']>[2];

/** A room in the availability answer. */
export interface RoomOption {
  id: string;
  name: string;
  location: string;
  capacity: number | null;
  available: boolean;
  reason: string;
  message: string;
}

export type AvailabilityAnswer =
  | { state: 'ok'; start: string; end: string; attendees: number | null; rooms: RoomOption[] }
  | { state: Exclude<CallState, 'ok'> | 'no_time' | 'invalid'; message?: string };

/**
 * What a booking request gave: `ok`; `no_time` when the meeting has no start and end time; `not_bookable` when
 * Office Booking refused the time or room (with its `reason` and `message`); `not_found` when the room is gone;
 * `already_booked` when the meeting has a room already; `not_owner` when someone else booked the room and only they
 * (or an Office Booking administrator) can change it; and the states of any call.
 */
export type BookingState = CallState | 'no_time' | 'invalid' | 'not_bookable' | 'not_found' | 'already_booked' | 'not_owner' | 'none';

export interface BookingAnswer {
  state: BookingState;
  reason?: string;
  message?: string;
  meeting?: MeetingDetail;
}

interface BookingRow {
  meeting_id: number;
  booking_id: string;
  booking_url: string;
  resource_id: string;
  resource_name: string;
  resource_location: string;
  start_at: string;
  end_at: string;
  status: 'active' | 'cancelled';
  attempt: number;
  sync: 'ok' | 'update' | 'cancel';
  booked_by: number | null;
}

interface ParsedBooking {
  id: string;
  status: 'active' | 'cancelled';
  start: string;
  end: string;
  url: string;
  resource: { id: string; name: string; location: string };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Plain text of at most `max` characters without control characters, else null. */
const plainText = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max && !/[\u0000-\u001F\u007F]/.test(v) ? v.trim() : null;
/** An RFC 3339 time with an offset, as the suite contract gives times. */
const isTime = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));

/** A resource of an answer: `{ id, name, location? }`; null when its shape is wrong. */
function parseResource(v: unknown): { id: string; name: string; location: string } | null {
  if (!isRecord(v) || typeof v.id !== 'string' || !ID_PATTERN.test(v.id)) return null;
  const name = plainText(v.name, 200);
  const location = v.location === undefined || v.location === null ? '' : plainText(v.location, 200);
  if (!name || location === null) return null;
  return { id: v.id, name, location };
}

/** The booking of a booking answer; null when its shape is wrong. A URL that is not http(s) is dropped. */
export function parseBooking(body: unknown): ParsedBooking | null {
  if (!isRecord(body) || body.contract !== 1 || body.app !== 'office-booking' || !isRecord(body.booking)) return null;
  const b = body.booking;
  const resource = parseResource(b.resource);
  if (typeof b.id !== 'string' || !ID_PATTERN.test(b.id) || (b.status !== 'active' && b.status !== 'cancelled') || !resource) return null;
  if (!isTime(b.start) || !isTime(b.end)) return null;
  return { id: b.id, status: b.status, start: b.start, end: b.end, url: isHttpUrl(b.url) ? b.url : '', resource };
}

/** The rooms of an availability answer; null when its shape is wrong. Rooms of a wrong shape are left out. */
export function parseAvailability(body: unknown): { start: string; end: string; rooms: RoomOption[] } | null {
  if (!isRecord(body) || body.contract !== 1 || body.app !== 'office-booking' || !Array.isArray(body.resources)) return null;
  if (!isTime(body.start) || !isTime(body.end)) return null;
  const rooms: RoomOption[] = [];
  const seen = new Set<string>();
  for (const r of body.resources.slice(0, MAX_RESOURCES)) {
    const resource = parseResource(r);
    if (!resource || !isRecord(r) || seen.has(resource.id) || typeof r.available !== 'boolean') continue;
    seen.add(resource.id);
    const reason = typeof r.reason === 'string' && REASON_PATTERN.test(r.reason) ? r.reason : '';
    const capacity = typeof r.capacity === 'number' && Number.isInteger(r.capacity) && r.capacity > 0 ? r.capacity : null;
    rooms.push({ ...resource, capacity, available: r.available, reason: r.available ? '' : reason, message: r.available ? '' : (plainText(r.message, 500) ?? '') });
  }
  return { start: body.start, end: body.end, rooms };
}

/** HH:MM to minutes, rounded down or up to Office Booking's 15-minute steps. */
const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * The time to book for a meeting: its start and end time on its date in the server's time zone, widened to Office
 * Booking's 15-minute steps (10:10–10:50 books 10:00–11:00). Null without a start and an end time.
 */
export function meetingSlot(m: Pick<MeetingDetail, 'meetingDate' | 'startTime' | 'endTime'>, tz = serverTimeZone()): { start: string; end: string } | null {
  if (!m.startTime || !m.endTime || m.endTime <= m.startTime) return null;
  const from = Math.floor(toMinutes(m.startTime) / GRID_MINUTES) * GRID_MINUTES;
  const to = Math.ceil(toMinutes(m.endTime) / GRID_MINUTES) * GRID_MINUTES;
  const end = to >= 1440 ? instantInZone(addDays(m.meetingDate, 1), '00:00', tz) : instantInZone(m.meetingDate, hhmm(to), tz);
  return { start: formatInZone(instantInZone(m.meetingDate, hhmm(from), tz), tz), end: formatInZone(end, tz) };
}

/** The people expected at the meeting: the participants who are not absent or excused; null for none. */
export function expectedAttendees(m: Pick<MeetingDetail, 'participants'>): number | null {
  const n = m.participants.filter((p) => p.attendance !== 'absent' && p.attendance !== 'excused').length;
  return n > 0 ? Math.min(n, 1000) : null;
}

/** What a refused call means for the person. */
function refusal(res: { state: CallState; status: number; error?: CallError }): { state: BookingState; reason?: string; message?: string } {
  const e = res.error;
  if (res.status === 409 && e?.code === 'not_bookable') return { state: 'not_bookable', reason: e.reason, message: e.message };
  if (res.status === 404 && e?.code === 'not_found') return { state: 'not_found', message: e.message };
  if (res.status === 400 && e) return { state: 'invalid', message: e.message };
  return { state: res.state === 'ok' ? 'unavailable' : res.state };
}

export class SuiteBookings {
  private readonly db: Db;
  private readonly meetings: MeetingService;
  private readonly calls: SuiteCalls;
  private readonly url: string;
  private readonly publicUrl: string;
  private readonly now: () => Date;

  constructor(deps: { db: Db; meetings: MeetingService; calls: SuiteCalls; url: string; publicUrl: string; now: () => Date }) {
    this.db = deps.db;
    this.meetings = deps.meetings;
    this.calls = deps.calls;
    this.url = deps.url;
    this.publicUrl = deps.publicUrl;
    this.now = deps.now;
  }

  private row(meetingId: number): BookingRow | undefined {
    return this.db.prepare('SELECT * FROM meeting_bookings WHERE meeting_id = ?').get(meetingId) as BookingRow | undefined;
  }

  /** The body of POST and PUT for the meeting and room. */
  private request(m: MeetingDetail, resource: string, slot: { start: string; end: string }, lang: Lang) {
    return {
      resource,
      start: slot.start,
      end: slot.end,
      title: shorten(m.title.trim(), TITLE_MAX),
      attendees: expectedAttendees(m),
      private: false,
      source: {
        app: APP_ID,
        title: shorten(`${m.title.trim()} ${formatDate(m.meetingDate, lang)}`, SOURCE_TITLE_MAX),
        url: `${this.publicUrl}/meetings/${m.id}`,
      },
    };
  }

  /** The meeting rooms and whether each is free for the meeting's time, for the person to choose from. */
  async availability(meetingId: number, accessToken: string, lang: Lang, log?: Log): Promise<AvailabilityAnswer> {
    const m = this.meetings.get(meetingId);
    const slot = meetingSlot(m);
    if (!slot) return { state: 'no_time' };
    const attendees = expectedAttendees(m);
    const query = new URLSearchParams({ start: slot.start, end: slot.end, type: 'room' });
    if (attendees) query.set('attendees', String(attendees));
    const res = await this.calls.call(`${this.url}/api/suite/bookings/availability?${query.toString()}`, { method: 'GET', accessToken, lang }, log);
    if (res.state !== 'ok') {
      const r = refusal(res);
      return { state: r.state === 'invalid' ? 'invalid' : res.state, ...(r.message ? { message: r.message } : {}) };
    }
    const parsed = parseAvailability(res.body);
    if (!parsed) {
      log?.warn({ url: this.url }, 'Office Booking sent an availability answer of the wrong shape');
      return { state: 'unavailable' };
    }
    return { state: 'ok', start: parsed.start, end: parsed.end, attendees, rooms: parsed.rooms };
  }

  /**
   * Books the room `resource` for the meeting, as the person behind the token. The Idempotency-Key makes a repeated
   * request (after a lost answer) return the booking made the first time instead of a second one.
   */
  async book(meetingId: number, resource: string, user: { id: number }, accessToken: string, lang: Lang, log?: Log): Promise<BookingAnswer> {
    const m = this.meetings.get(meetingId);
    const current = this.row(meetingId);
    if (current && (current.status === 'active' || current.sync !== 'ok')) return { state: 'already_booked' };
    const slot = meetingSlot(m);
    if (!slot) return { state: 'no_time' };
    let attempt = current ? current.attempt + 1 : 1;
    const ref = sendRef(this.db, 'meetings', m.id);
    const send = () =>
      this.calls.call(
        `${this.url}/api/suite/bookings`,
        { method: 'POST', accessToken, lang, body: this.request(m, resource, slot, lang), headers: { 'Idempotency-Key': `${APP_ID}:meeting:${ref}:booking:${attempt}` } },
        log,
      );
    let res = await send();
    // The key was used for another request whose answer was lost (the meeting changed since): book with the next key.
    if (res.status === 422 && res.error?.code === 'idempotency_key_reused') {
      attempt += 1;
      res = await send();
    }
    if (res.state !== 'ok') return refusal(res);
    const booking = parseBooking(res.body);
    if (!booking) {
      log?.warn({ url: this.url }, 'Office Booking sent a booking answer of the wrong shape');
      return { state: 'unavailable' };
    }
    // Throws "not found" when the meeting was deleted while Office Booking answered.
    this.meetings.get(meetingId);
    this.db
      .prepare(
        `INSERT INTO meeting_bookings (meeting_id, booking_id, booking_url, resource_id, resource_name, resource_location, start_at,
           end_at, status, attempt, sync, sync_error, sync_message, booked_at, booked_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ok', '', '', ?, ?)
         ON CONFLICT (meeting_id) DO UPDATE SET booking_id = excluded.booking_id, booking_url = excluded.booking_url,
           resource_id = excluded.resource_id, resource_name = excluded.resource_name,
           resource_location = excluded.resource_location, start_at = excluded.start_at, end_at = excluded.end_at,
           status = excluded.status, attempt = excluded.attempt, sync = 'ok', sync_error = '', sync_message = '',
           booked_at = excluded.booked_at, booked_by = excluded.booked_by`,
      )
      .run(
        m.id,
        booking.id,
        booking.url,
        booking.resource.id,
        booking.resource.name,
        booking.resource.location,
        booking.start,
        booking.end,
        booking.status,
        attempt,
        this.now().toISOString(),
        user.id,
      );
    return { state: 'ok', meeting: this.meetings.get(meetingId) };
  }

  /** Cancels the meeting's room booking in Office Booking. A booking that is gone there counts as cancelled. */
  async cancel(meetingId: number, user: { id: number }, accessToken: string | null, lang: Lang, log?: Log): Promise<BookingAnswer> {
    const row = this.row(meetingId);
    if (!row || (row.status === 'cancelled' && row.sync === 'ok')) return { state: 'none' };
    return this.push(row, 'cancel', user, accessToken, lang, log);
  }

  /**
   * Keeps the booking in step after the meeting's details changed from `before`: a cancelled meeting, or one without
   * a time, cancels it; a new date, time or title changes it. Does nothing when the meeting has no active booking or nothing
   * that the booking shows changed. Never throws for Office Booking: a failure is kept on the booking.
   */
  async follow(before: MeetingDetail, user: { id: number }, accessToken: string | null, lang: Lang, log?: Log): Promise<void> {
    const row = this.row(before.id);
    if (!row || row.status !== 'active') return;
    const after = this.meetings.get(before.id);
    if (after.status === 'cancelled' || !meetingSlot(after)) {
      await this.push(row, 'cancel', user, accessToken, lang, log);
      return;
    }
    const same = (a: MeetingDetail) => JSON.stringify([meetingSlot(a), a.title.trim()]);
    if (row.sync === 'ok' && same(before) === same(after)) return;
    await this.push(row, 'update', user, accessToken, lang, log);
  }

  /** Tries again to bring the booking in step with the meeting. */
  async retry(meetingId: number, user: { id: number }, accessToken: string | null, lang: Lang, log?: Log): Promise<BookingAnswer> {
    const row = this.row(meetingId);
    if (!row || row.sync === 'ok') return { state: 'ok', meeting: this.meetings.get(meetingId) };
    return this.push(row, row.sync, user, accessToken, lang, log);
  }

  /** Sends the change to Office Booking and records the result on the booking. */
  private async push(row: BookingRow, change: 'update' | 'cancel', user: { id: number }, accessToken: string | null, lang: Lang, log?: Log): Promise<BookingAnswer> {
    const m = this.meetings.get(row.meeting_id);
    const slot = meetingSlot(m);
    const kind = change === 'cancel' || m.status === 'cancelled' || !slot ? 'cancel' : 'update';
    const mark = (error: string, message = '') => {
      this.db
        .prepare('UPDATE meeting_bookings SET sync = ?, sync_error = ?, sync_message = ? WHERE meeting_id = ?')
        .run(kind, error, message, row.meeting_id);
      return { state: error as BookingState, ...(message ? { message } : {}), meeting: this.meetings.get(row.meeting_id) };
    };
    if (!accessToken) return mark('sign_in');
    const path = `${this.url}/api/suite/bookings/${encodeURIComponent(row.booking_id)}`;
    const res =
      kind === 'cancel'
        ? await this.calls.call(path, { method: 'DELETE', accessToken, lang }, log)
        : await this.calls.call(path, { method: 'PUT', accessToken, lang, body: this.request(m, row.resource_id, slot!, lang) }, log);
    if (res.state !== 'ok') {
      const r = refusal(res);
      if (r.state === 'not_found') {
        // Someone else's booking is not found for the person; the person who booked it, or an administrator there,
        // can change it. For the person who booked it, it is gone: nothing to keep in step any more.
        if (row.booked_by !== null && row.booked_by !== user.id) return mark('not_owner');
        return this.gone(row.meeting_id);
      }
      // A booking cancelled in Office Booking cannot be changed; nor can one that has ended. Both are in step.
      if (r.state === 'not_bookable' && (r.reason === 'cancelled' || r.reason === 'ended')) {
        if (r.reason === 'cancelled') return this.gone(row.meeting_id);
        this.db.prepare("UPDATE meeting_bookings SET sync = 'ok', sync_error = '', sync_message = '' WHERE meeting_id = ?").run(row.meeting_id);
        return { state: 'ok', meeting: this.meetings.get(row.meeting_id) };
      }
      return mark(r.state, r.message ?? '');
    }
    const booking = parseBooking(res.body);
    if (!booking) {
      log?.warn({ url: this.url }, 'Office Booking sent a booking answer of the wrong shape');
      return mark('unavailable');
    }
    this.db
      .prepare(
        `UPDATE meeting_bookings SET booking_url = ?, resource_id = ?, resource_name = ?, resource_location = ?, start_at = ?,
           end_at = ?, status = ?, sync = 'ok', sync_error = '', sync_message = '' WHERE meeting_id = ?`,
      )
      .run(booking.url, booking.resource.id, booking.resource.name, booking.resource.location, booking.start, booking.end, booking.status, row.meeting_id);
    return { state: 'ok', meeting: this.meetings.get(row.meeting_id) };
  }

  /** The booking no longer exists in Office Booking (or was cancelled there): the meeting has no room any more. */
  private gone(meetingId: number): BookingAnswer {
    this.db.prepare("UPDATE meeting_bookings SET status = 'cancelled', sync = 'ok', sync_error = '', sync_message = '' WHERE meeting_id = ?").run(meetingId);
    return { state: 'ok', meeting: this.meetings.get(meetingId) };
  }

  /**
   * Before a meeting is deleted: cancels its room booking. Returns the address of a booking that could not be
   * cancelled (the person can cancel it in Office Booking), or null.
   */
  async beforeDelete(meetingId: number, user: { id: number }, accessToken: string | null, lang: Lang, log?: Log): Promise<{ url: string } | null> {
    const row = this.row(meetingId);
    if (!row || (row.status === 'cancelled' && row.sync === 'ok')) return null;
    const answer = await this.push(row, 'cancel', user, accessToken, lang, log);
    const after = this.row(meetingId);
    return answer.state === 'ok' && after?.status === 'cancelled' ? null : { url: row.booking_url };
  }
}
