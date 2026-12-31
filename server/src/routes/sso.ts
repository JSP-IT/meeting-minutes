// Single sign-on and the Business Suite summary, feed, agenda, notifications, demo data, export and import
// endpoints (integration contract version 1).
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, parseCookies, sessionCookie } from '../http.ts';
import { linkIdentity, ROLES_BY_PRIVILEGE } from '../auth/link.ts';
import { OidcUnavailableError, roleFromToken, safeLang, safeNext, type EndedSession, type Identity } from '../auth/oidc.ts';
import { createSession, deleteProviderSessions, SESSION_COOKIE, type SessionUser } from '../auth/sessions.ts';
import { pickLang, SSO_ERROR_CSS, ssoErrorPage, type SsoError } from '../auth/sso-messages.ts';
import { labels, type Lang } from '../export/labels.ts';
import { serverTimeZone } from '../services/dates.ts';
import { addDemo, demoState, removeDemo, setDemoLinks } from '../services/suite-demo.ts';
import { exportDocument, IMPORT_BODY_LIMIT, ImportRefused, importDocument, importStatus } from '../services/suite-export.ts';
import { clip, suiteAgendaItems, suiteFeedItems } from '../services/suite-feed.ts';
import { APP_ID, APP_NAMES, suiteSummaryItems } from '../services/suite-summary.ts';
import { NOTIFICATION_DAYS, notificationKinds, suiteNotifications } from '../services/suite-notifications.ts';
import { saveLocale } from './auth.ts';
import { LOGOUT_LIMIT, SIGN_IN_LIMIT, SUITE_LIMIT } from '../route-limits.ts';
import { suiteAgendaQuery, suiteCustomerRecordsQuery, suiteDemoLinksBody, suiteDemoQuery, suiteFeedQuery, suiteNotificationsQuery } from '../validation.ts';

/**
 * Holds the state of a pending sign-in in the browser. The provider's callback is a cross-site navigation, so this
 * cookie is SameSite=Lax (the session cookie is SameSite=Strict and would not be sent).
 */
export const OIDC_COOKIE = `${SESSION_COOKIE.split('_')[0]}_oidc`;

function oidcCookie(value: string, secure: boolean, maxAgeSeconds: number): string {
  const attrs = [`${OIDC_COOKIE}=${value}`, 'Path=/auth/oidc', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The messages of the errors of `GET /api/suite/customer-records`, in the language of the request. */
const PROBLEMS: Record<Lang, Record<string, string>> = {
  en: {
    unauthenticated: 'Sign in: the request has no access token.',
    invalid_token: 'Sign in again: the access token is not valid.',
    forbidden: 'You do not have access to Meeting Minutes. Ask your administrator.',
    unavailable: 'The sign-in service is not reachable right now. Please try again in a moment.',
    validation: 'Give the customer (customer), at most 50 characters of the business ID (businessId), at most 50 other records of the customer as app/id (refs) and a limit from 1 to 50.',
  },
  fi: {
    unauthenticated: 'Kirjaudu sisään: pyynnössä ei ole käyttöoikeustunnusta.',
    invalid_token: 'Kirjaudu uudelleen: käyttöoikeustunnus ei kelpaa.',
    forbidden: 'Sinulla ei ole pääsyä Kokousmuistioon. Kysy ylläpitäjältä.',
    unavailable: 'Kirjautumispalveluun ei juuri nyt saada yhteyttä. Yritä hetken päästä uudelleen.',
    validation: 'Anna asiakas (customer), enintään 50 merkkiä Y-tunnusta (businessId), enintään 50 asiakkaan muuta tietuetta muodossa sovellus/tunniste (refs) ja määrä 1–50 (limit).',
  },
};

export async function registerSsoRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const policy = { idleMinutes: ctx.config.sessionIdleMinutes, maxHours: ctx.config.sessionMaxHours };
  const maxAge = ctx.config.sessionMaxHours * 3600;
  const secure = ctx.config.cookieSecure;

  const requireOidc = () => {
    if (!ctx.oidc) throw new HttpError(404, 'Not found', 'not_found');
    return ctx.oidc;
  };

  const errorPage = (req: FastifyRequest, reply: FastifyReply, status: number, error: SsoError, cookies: string[] = [], lang: Lang | null = null) => {
    if (cookies.length) reply.header('Set-Cookie', cookies);
    return reply
      .status(status)
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(ssoErrorPage(error, lang ?? pickLang(req.headers['accept-language'])));
  };

  // Rate limits of the routes that check a sign-in or an access token (see route-limits.ts).
  const signIn = { config: { rateLimit: SIGN_IN_LIMIT } };
  const suite = { config: { rateLimit: SUITE_LIMIT } };

  app.get('/auth/oidc/error.css', async (_req, reply) => reply.type('text/css; charset=utf-8').send(SSO_ERROR_CSS));

  /**
   * Starts single sign-on: the authorization code flow with PKCE, state and nonce. `next` is the page to open after it,
   * and `lang` (`fi` or `en`, else ignored) the language chosen in Business Suite.
   */
  app.get('/auth/oidc/login', signIn, async (req, reply) => {
    const oidc = requireOidc();
    const query = req.query as { next?: unknown; lang?: unknown };
    const pending = ctx.pendingLogins.begin(safeNext(query.next), safeLang(query.lang));
    if (!pending) return errorPage(req, reply, 503, 'unavailable', [], safeLang(query.lang));
    let target: string;
    try {
      target = await oidc.authorizationUrl(pending);
    } catch (err) {
      req.log.warn({ err }, 'single sign-on provider not reachable');
      return errorPage(req, reply, 503, 'unavailable', [], safeLang(query.lang));
    }
    return reply
      .header('Set-Cookie', oidcCookie(pending.state, secure, 600))
      .header('Cache-Control', 'no-store')
      .redirect(target, 303);
  });

  /** Finishes single sign-on and starts a normal session for the linked user. */
  app.get('/auth/oidc/callback', signIn, async (req, reply) => {
    const oidc = requireOidc();
    const cookies = [oidcCookie('', secure, 0)];
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
    const params = new URLSearchParams(query);
    const state = params.get('state') ?? '';
    const expected = parseCookies(req.headers.cookie)[OIDC_COOKIE] ?? '';
    // The state must be the one this browser started with, and each state works once.
    const pending = state && sameString(state, expected) ? ctx.pendingLogins.finish(state) : null;
    if (!pending) return errorPage(req, reply, 400, 'failed', cookies);
    if (params.has('error')) {
      req.log.info({ error: params.get('error') }, 'single sign-on refused by the provider');
      return errorPage(req, reply, 400, 'failed', cookies, pending.lang);
    }
    let result: Awaited<ReturnType<typeof oidc.finish>>;
    try {
      result = await oidc.finish(query, pending, ctx.now().getTime());
    } catch (err) {
      if (err instanceof OidcUnavailableError) return errorPage(req, reply, 503, 'unavailable', cookies, pending.lang);
      req.log.warn({ err }, 'single sign-on failed');
      return errorPage(req, reply, 400, 'failed', cookies, pending.lang);
    }
    const lang = pending.lang ?? pickLang(req.headers['accept-language']);
    const role = roleFromToken(result.identity.roles, ROLES_BY_PRIVILEGE);
    const link = linkIdentity(ctx.db, result.identity, role, lang, ctx.now());
    if (!link.ok) {
      req.log.info({ reason: link.reason }, 'single sign-on refused');
      return errorPage(req, reply, 403, link.reason, cookies, pending.lang);
    }
    // Chosen in the suite: saved like with the app's own switch, so that the first page is already in it.
    if (pending.lang) saveLocale(ctx, link.userId, pending.lang);
    // The person's own tokens are kept (encrypted, server-side) only when the app calls other Business Suite apps
    // or the dashboard (the suite bar).
    const keep = ctx.suiteCalls !== null && result.tokens.accessToken !== '';
    const token = createSession(ctx.db, link.userId, policy, ctx.now(), result.idToken, keep ? result.tokens : null, result.sid);
    // Setting the SameSite=Strict session cookie works here; the browser sends it from the next same-site request on,
    // which is the web client's first API call after this redirect.
    cookies.push(sessionCookie(token, ctx.config, maxAge));
    return reply.header('Set-Cookie', cookies).header('Cache-Control', 'no-store').redirect(pending.next, 303);
  });

  /**
   * OpenID Connect Back-Channel Logout: the provider tells that a person has signed out somewhere else, such as on the
   * dashboard of Business Suite. The signed token is the authorization, so this reads no cookie and needs no
   * CSRF header.
   */
  await app.register(async (scope) => {
    // The body is a form. The parser is for this route only, so that no other route begins to accept forms.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    scope.addHook('onRequest', async (_req, reply) => void reply.header('Cache-Control', 'no-store'));
    scope.post('/auth/oidc/backchannel-logout', { bodyLimit: 64 * 1024, config: { rateLimit: LOGOUT_LIMIT } }, async (req, reply) => {
      const oidc = requireOidc();
      const token = new URLSearchParams(typeof req.body === 'string' ? req.body : '').get('logout_token') ?? '';
      let ended: EndedSession;
      try {
        ended = await oidc.verifyLogoutToken(token);
      } catch (err) {
        if (err instanceof OidcUnavailableError) {
          req.log.warn({ err }, 'single sign-on provider not reachable');
          return reply.status(503).send({ error: 'unavailable' });
        }
        // Only the code: the error itself has the content of the token.
        req.log.info({ reason: (err as { code?: string }).code ?? 'not_a_logout_token' }, 'sign-out from the provider refused');
        return reply.status(400).send({ error: 'invalid_request' });
      }
      req.log.info({ sessions: deleteProviderSessions(ctx.db, ended) }, 'signed out at the provider');
      return reply.status(200).send();
    });
  });

  /**
   * The person behind a Business Suite request, from the provider's bearer access token: linked like at sign-in,
   * with the role from the token. Answers 401, 403 or 503 itself and then returns null. With `translated` the answer is
   * that of the suite's directory endpoint: `unauthorized` for a missing token, and messages in the language asked for.
   */
  const suitePerson = async (req: FastifyRequest, reply: FastifyReply, translated = false): Promise<{ user: SessionUser; lang: Lang } | null> => {
    const oidc = requireOidc();
    reply.header('Cache-Control', 'no-store');
    const lang = pickLang(req.headers['accept-language']);
    const problem = (error: string, message: string) =>
      translated ? { error: error === 'unauthenticated' ? 'unauthorized' : error, message: PROBLEMS[lang][error] ?? message } : { error, message };
    const bearer = /^Bearer +([A-Za-z0-9._~+/-]+=*) *$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!bearer) {
      reply.status(401).header('WWW-Authenticate', 'Bearer').send(problem('unauthenticated', 'Bearer token required'));
      return null;
    }
    let identity: Identity;
    try {
      identity = await oidc.verifyAccessToken(bearer);
    } catch (err) {
      if (err instanceof OidcUnavailableError) {
        req.log.warn({ err }, 'single sign-on provider not reachable');
        reply.status(503).send(problem('unavailable', 'The sign-in service is not reachable'));
        return null;
      }
      reply.status(401).header('WWW-Authenticate', 'Bearer error="invalid_token"').send(problem('invalid_token', 'Invalid access token'));
      return null;
    }
    const link = linkIdentity(ctx.db, identity, roleFromToken(identity.roles, ROLES_BY_PRIVILEGE), lang, ctx.now());
    if (!link.ok) {
      reply.status(403).send(problem('forbidden', 'No access to this app'));
      return null;
    }
    const user = ctx.db.prepare('SELECT id, email, name, role, locale FROM users WHERE id = ?').get(link.userId) as unknown as SessionUser;
    return { user, lang };
  };

  /** Numbers for the Business Suite dashboard, for a bearer access token of the provider. */
  app.get('/api/suite/summary', suite, async (req, reply) => {
    const person = await suitePerson(req, reply);
    if (!person) return reply;
    return { contract: 1, app: APP_ID, items: suiteSummaryItems(ctx, person.user, person.lang, ctx.config.publicUrl ?? '') };
  });

  /** The person's day for the Business Suite dashboard's feed: `?date=YYYY-MM-DD&tz=<IANA zone>`, both optional. */
  app.get('/api/suite/feed', suite, async (req, reply) => {
    const person = await suitePerson(req, reply);
    if (!person) return reply;
    const q = parse(suiteFeedQuery, req.query);
    // Without them: today in the app's own time zone, the one its due dates follow.
    const day = { date: q.date ?? ctx.today(), tz: q.tz ?? serverTimeZone() };
    return {
      contract: 1,
      app: APP_ID,
      date: day.date,
      items: suiteFeedItems(ctx, person.user, person.lang, ctx.config.publicUrl ?? '', day),
    };
  });

  /**
   * The person's agenda for the Business Suite: the feed's agenda items on every day from `from` to `to` (inclusive,
   * at most 92 days) in the zone `tz` (default: the app's own). With `scope=all`, for the dashboard's Today, everything
   * that the app's own numbers count for the person.
   */
  app.get('/api/suite/agenda', suite, async (req, reply) => {
    const person = await suitePerson(req, reply);
    if (!person) return reply;
    const q = parse(suiteAgendaQuery, req.query);
    const range = { from: q.from, to: q.to, tz: q.tz ?? serverTimeZone() };
    return {
      contract: 1,
      app: APP_ID,
      from: range.from,
      to: range.to,
      items: suiteAgendaItems(ctx, person.user, person.lang, ctx.config.publicUrl ?? '', range, q.scope === 'all'),
    };
  });

  /**
   * The person's notifications for the Business Suite dashboard's bell: `?since=<RFC 3339>` (default 30 days
   * back), at most 100, newest first, and every kind the app can send to the person.
   */
  app.get('/api/suite/notifications', suite, async (req, reply) => {
    const person = await suitePerson(req, reply);
    if (!person) return reply;
    const q = parse(suiteNotificationsQuery, req.query);
    const since = q.since ?? ctx.now().getTime() - NOTIFICATION_DAYS * 86_400_000;
    return {
      contract: 1,
      app: APP_ID,
      kinds: notificationKinds(ctx, person.user, person.lang),
      items: suiteNotifications(ctx, person.user, person.lang, ctx.config.publicUrl ?? '', since),
    };
  });

  /**
   * The meetings of a customer, for the customer's page in Customer Management: `?customer=<id there>&businessId=&refs=&limit=`.
   * Every role sees every meeting here as in the app. Newest first; `total` tells how many there are.
   */
  app.get('/api/suite/customer-records', suite, async (req, reply) => {
    const person = await suitePerson(req, reply, true);
    if (!person) return reply;
    const q = suiteCustomerRecordsQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'validation', message: PROBLEMS[person.lang].validation });
    const { total, items } = ctx.meetings.customerMeetings(q.data.customer, q.data.businessId, q.data.refs, q.data.limit);
    const L = labels(person.lang);
    return {
      contract: 1,
      app: APP_ID,
      name: APP_NAMES[person.lang],
      total,
      items: items.map((m) => ({
        id: `meeting:${m.id}`,
        kind: 'meeting',
        title: clip(m.title, 200),
        status: m.status,
        statusText: m.archived ? `${L.meetingStatus[m.status]} (${L.archived})` : L.meetingStatus[m.status],
        date: m.meetingDate,
        url: `${ctx.config.publicUrl ?? ''}/meetings/${m.id}`,
      })),
    };
  });

  /** Demo data for the Business Suite: whether it is there (any role), add it again or remove it (administrators). */
  const demoAnswer = () => ({ contract: 1, app: APP_ID, demo: demoState(ctx.db) });
  const suiteAdmin = async (req: FastifyRequest, reply: FastifyReply, message = 'Only administrators can change the demo data') => {
    const person = await suitePerson(req, reply);
    if (!person) return null;
    if (person.user.role !== 'admin') {
      reply.status(403).send({ error: 'forbidden', message });
      return null;
    }
    return person;
  };

  app.get('/api/suite/demo', suite, async (req, reply) => {
    const person = await suitePerson(req, reply);
    if (!person) return reply;
    return demoAnswer();
  });

  /** Adds the demo data, replacing any that is there, with dates relative to today in `tz` (default: the app's zone). */
  app.post('/api/suite/demo', suite, async (req, reply) => {
    const person = await suiteAdmin(req, reply);
    if (!person) return reply;
    const q = parse(suiteDemoQuery, req.query);
    addDemo(ctx.db, person.user, person.lang, q.tz ?? serverTimeZone(), ctx.now());
    return demoAnswer();
  });

  /**
   * Links from the demo data to the demo records of the other apps (administrators): `{ links: { <key>: <address> } }`.
   * Keys that this app does not know are ignored.
   */
  app.put('/api/suite/demo/links', suite, async (req, reply) => {
    const person = await suiteAdmin(req, reply);
    if (!person) return reply;
    setDemoLinks(ctx.db, parse(suiteDemoLinksBody, req.body).links);
    return demoAnswer();
  });

  /** Removes the demo data and nothing else. */
  app.delete('/api/suite/demo', suite, async (req, reply) => {
    const person = await suiteAdmin(req, reply);
    if (!person) return reply;
    removeDemo(ctx.db);
    return demoAnswer();
  });

  /** Everything of the organization's own, for moving it to another suite installation (administrators). */
  app.get('/api/suite/export', suite, async (req, reply) => {
    const person = await suiteAdmin(req, reply, 'Only administrators can export the data');
    if (!person) return reply;
    return exportDocument(ctx);
  });

  /** Whether the app can take an import: it has no own records (demo data does not count). Administrators. */
  app.get('/api/suite/import', suite, async (req, reply) => {
    const person = await suiteAdmin(req, reply, 'Only administrators can import data');
    if (!person) return reply;
    return importStatus(ctx.db);
  });

  /**
   * Loads an export document into an empty app, all or nothing (administrators). The person is checked before the
   * body, which may be large, is read.
   */
  const importers = new WeakSet<FastifyRequest>();
  app.post(
    '/api/suite/import',
    {
      ...suite,
      bodyLimit: IMPORT_BODY_LIMIT,
      onRequest: async (req, reply) => {
        if (!(await suiteAdmin(req, reply, 'Only administrators can import data'))) return reply;
        importers.add(req);
      },
    },
    async (req, reply) => {
      if (!importers.has(req)) throw new HttpError(403, 'Only administrators can import data', 'forbidden');
      try {
        return importDocument(ctx, req.body);
      } catch (err) {
        if (err instanceof ImportRefused) return reply.status(err.status).send(err.body);
        throw err;
      }
    },
  );
}
