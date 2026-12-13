// "Add from other apps": agenda topics from the upcoming items of other JSP-IT Business Suite apps (SUITE_AGENDA_URLS).
// The web client talks only to these routes (session cookie and CSRF header like every other route); the server calls
// the other apps with the person's own access token, which never reaches the browser.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireRole } from '../http.ts';
import { idParams, suiteAgendaItemsBody } from '../validation.ts';
import { suiteAccessToken } from './suite-bookings.ts';

export async function registerSuiteAgendaTopicRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** The feature, or 404 when it is off. */
  const feature = () => {
    if (!ctx.suiteAgendaTopics) throw new HttpError(404, 'Not found', 'not_found');
    return ctx.suiteAgendaTopics;
  };

  /**
   * The upcoming items of every configured app for the meeting: from today to two weeks after the meeting, grouped by
   * app. Answers `{ signIn, from, to, sources }`; `signIn` is true when the person must sign in again (then no app
   * was asked, or an app did not accept the token). Never an HTTP error for the other apps.
   */
  app.get('/api/meetings/:id/agenda/suite-items', async (req) => {
    const user = requireRole(req, 'editor');
    const topics = feature();
    const { id } = parse(idParams, req.params);
    const range = topics.range(id);
    const token = await suiteAccessToken(ctx, req);
    if (!token) return { signIn: true, ...range, sources: [] };
    return topics.upcoming(id, token, user.locale, req.log);
  });

  /**
   * Adds the items `items` (`{ app, id }`) to the meeting's agenda as topics. Answers `{ state: "ok", signIn, results,
   * meeting }`, each result `{ app, id, state }` with `added`, `already`, `not_found` or the state of its app's call
   * (`sign_in`, `forbidden`, `unsupported`, `unavailable`); or `{ state: "sign_in" }`. A state answer is not an HTTP
   * error, so that the web client keeps the person's session.
   */
  app.post('/api/meetings/:id/agenda/suite-items', async (req) => {
    const user = requireRole(req, 'editor');
    const topics = feature();
    const { id } = parse(idParams, req.params);
    const body = parse(suiteAgendaItemsBody, req.body);
    ctx.meetings.get(id);
    const token = await suiteAccessToken(ctx, req);
    if (!token) return { state: 'sign_in' };
    return topics.add(id, body.items, token, user.locale, req.log);
  });
}
