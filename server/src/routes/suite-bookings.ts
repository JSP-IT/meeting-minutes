// "Book a room": a meeting room from Office Booking (SUITE_BOOKING_URL) for a meeting. The web client talks only to
// these routes (session cookie and CSRF header like every other route); the server calls Office Booking with the
// person's own access token, which never reaches the browser. Changing, cancelling and deleting a meeting keep the
// booking in step (routes/meetings.ts).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireRole } from '../http.ts';
import { idParams, roomBookingBody } from '../validation.ts';

/** The person's access token for calls to other suite apps, refreshed if needed; null when they must sign in again. */
export function suiteAccessToken(ctx: AppContext, req: FastifyRequest): Promise<string | null> {
  return req.sessionToken && ctx.suiteCalls ? ctx.suiteCalls.accessToken(req.sessionToken, req.log) : Promise.resolve(null);
}

export async function registerSuiteBookingRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** The feature, or 404 when it is off. */
  const feature = () => {
    if (!ctx.suiteBookings) throw new HttpError(404, 'Not found', 'not_found');
    return ctx.suiteBookings;
  };

  /**
   * The meeting rooms of Office Booking and whether each is free for the meeting's time. Answers `{ state: "ok",
   * start, end, attendees, rooms }`, or `{ state }` with `no_time` (the meeting has no start and end time),
   * `sign_in`, `forbidden`, `unsupported`, `invalid` or `unavailable`. A state answer is not an HTTP error, so that
   * the web client keeps the person's session.
   */
  app.get('/api/meetings/:id/room-booking/availability', async (req) => {
    const user = requireRole(req, 'editor');
    const bookings = feature();
    const { id } = parse(idParams, req.params);
    ctx.meetings.get(id);
    const token = await suiteAccessToken(ctx, req);
    if (!token) return { state: 'sign_in' };
    return bookings.availability(id, token, user.locale, req.log);
  });

  /** Books the room for the meeting. Answers `{ state: "ok", meeting }` or `{ state, reason?, message? }`. */
  app.post('/api/meetings/:id/room-booking', async (req) => {
    const user = requireRole(req, 'editor');
    const bookings = feature();
    const { id } = parse(idParams, req.params);
    const body = parse(roomBookingBody, req.body);
    ctx.meetings.get(id);
    const token = await suiteAccessToken(ctx, req);
    if (!token) return { state: 'sign_in' };
    return bookings.book(id, body.resource, user, token, user.locale, req.log);
  });

  /** Cancels the meeting's room booking. Answers `{ state: "ok", meeting }` or `{ state, message? }`. */
  app.delete('/api/meetings/:id/room-booking', async (req) => {
    const user = requireRole(req, 'editor');
    const bookings = feature();
    const { id } = parse(idParams, req.params);
    ctx.meetings.get(id);
    const answer = await bookings.cancel(id, user, await suiteAccessToken(ctx, req), user.locale, req.log);
    return answer.meeting ? answer : { ...answer, meeting: ctx.meetings.get(id) };
  });

  /** Tries again to bring the booking in step with the meeting. Answers like the cancel route. */
  app.post('/api/meetings/:id/room-booking/sync', async (req) => {
    const user = requireRole(req, 'editor');
    const bookings = feature();
    const { id } = parse(idParams, req.params);
    ctx.meetings.get(id);
    return bookings.retry(id, user, await suiteAccessToken(ctx, req), user.locale, req.log);
  });
}
