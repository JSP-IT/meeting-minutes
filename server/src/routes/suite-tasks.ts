// "Send as a task": action items as tasks in other JSP-IT Business Suite apps (SUITE_TASK_URLS). The web client
// talks only to these routes (session cookie and CSRF header like every other route); the server calls the other
// apps with the person's own access token, which never reaches the browser.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireRole } from '../http.ts';
import { idParams, suiteTaskBody } from '../validation.ts';

export async function registerSuiteTaskRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** The feature, or 404 when it is off. */
  const feature = () => {
    if (!ctx.suiteTasks || !ctx.suiteCalls) throw new HttpError(404, 'Not found', 'not_found');
    return { tasks: ctx.suiteTasks, calls: ctx.suiteCalls };
  };
  /** The person's access token, refreshed if needed; null when they must sign in again. */
  const accessToken = (req: FastifyRequest) =>
    req.sessionToken ? feature().calls.accessToken(req.sessionToken, req.log) : Promise.resolve(null);

  /**
   * Where the person can send a task: every configured app's targets, asked in parallel. `signIn` is true when the
   * person must sign in again (then no app was asked, or an app did not accept the token).
   */
  app.get('/api/suite-tasks/targets', async (req) => {
    const user = requireRole(req, 'editor');
    const { tasks } = feature();
    const token = await accessToken(req);
    if (!token) return { signIn: true, sources: [] };
    return tasks.targets(token, user.locale, req.log);
  });

  /**
   * Sends the action item as a task to `app`'s target `target` and records it on the action item. Answers
   * `{ state: "ok", action, appName }`, or `{ state }` with `sign_in`, `forbidden`, `unsupported`, `unavailable`,
   * `not_found` (the target is gone) or `unknown_app`. A state answer is not an HTTP error, so that the web client
   * keeps the person's session.
   */
  app.post('/api/actions/:id/suite-task', async (req) => {
    const user = requireRole(req, 'editor');
    const { tasks } = feature();
    const { id } = parse(idParams, req.params);
    const body = parse(suiteTaskBody, req.body);
    ctx.meetings.getAction(id);
    const token = await accessToken(req);
    if (!token) return { state: 'sign_in' };
    return tasks.send(id, body.app, body.target, user, token, user.locale, req.log);
  });
}
