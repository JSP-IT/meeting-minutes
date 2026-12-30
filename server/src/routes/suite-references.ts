// The project and the customer of a meeting, chosen from Project Management (SUITE_PROJECTS_URL) and the customer
// directories (SUITE_DIRECTORY_URL). The web client talks only to these routes (session cookie and CSRF header like every
// other route); the server calls the other apps with the person's own access token, which never reaches the browser.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireRole } from '../http.ts';
import type { ReferenceKind } from '../services/suite-references.ts';
import { idParams, suiteReferenceBody, suiteReferenceQuery } from '../validation.ts';
import { suiteAccessToken } from './suite-bookings.ts';

export async function registerSuiteReferenceRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const register = (kind: ReferenceKind) => {
    /** The feature, or 404 when it is off. */
    const feature = () => {
      const references = kind === 'project' ? ctx.suiteProjects : ctx.suiteCustomers;
      if (!references) throw new HttpError(404, 'Not found', 'not_found');
      return references;
    };

    /**
     * The records that match `q` in every configured app: `{ signIn, sources }`, grouped by app; `signIn` is true when the
     * person must sign in again. Never an HTTP error for the other apps.
     */
    app.get(`/api/meetings/:id/${kind}/options`, async (req) => {
      const user = requireRole(req, 'editor');
      const references = feature();
      const { id } = parse(idParams, req.params);
      const { q } = parse(suiteReferenceQuery, req.query);
      ctx.meetings.get(id);
      const token = await suiteAccessToken(ctx, req);
      if (!token) return { signIn: true, sources: [] };
      return references.search(q, token, user.locale, req.log);
    });

    /**
     * Makes the record `{ app, id }`, found with the search `q`, the meeting's project or customer. Answers `{ state: "ok",
     * meeting }`, or `{ state }` with `not_found`, `sign_in`, `forbidden`, `unsupported` or `unavailable` and nothing
     * changed. A state answer is not an HTTP error, so that the web client keeps the person's session.
     */
    app.put(`/api/meetings/:id/${kind}`, async (req) => {
      const user = requireRole(req, 'editor');
      const references = feature();
      const { id } = parse(idParams, req.params);
      const body = parse(suiteReferenceBody, req.body);
      ctx.meetings.get(id);
      const token = await suiteAccessToken(ctx, req);
      if (!token) return { state: 'sign_in' };
      return references.choose(id, body, token, user.locale, req.log);
    });

    /** Removes the reference from the meeting. Asks no other app, so it works also when the setting has been removed. */
    app.delete(`/api/meetings/:id/${kind}`, async (req) => {
      requireRole(req, 'editor');
      const { id } = parse(idParams, req.params);
      return { state: 'ok', meeting: ctx.meetings.setReference(id, kind, null) };
    });
  };
  register('project');
  register('customer');
}
