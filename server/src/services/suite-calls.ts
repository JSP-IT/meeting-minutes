// Calls from this app's server to other JSP-IT Business Suite apps, with the signed-in person's own access token.
// The other app accepts the token because the provider puts every client the person has a role in into its audience,
// and it applies the person's own role there. No service accounts and no secrets shared between apps.
import * as client from 'openid-client';
import type { Db } from '../db/database.ts';
import { OidcUnavailableError, type OidcClient } from '../auth/oidc.ts';
import { sessionProviderTokens, setSessionProviderTokens } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';

/**
 * How another app answered: `ok`; `sign_in` when the person must sign in again (no token, refresh failed or 401);
 * `forbidden` when the person has no role there (403); `unsupported` when that app's version does not have the
 * endpoint (404, 405); `unavailable` for anything else, a network error, a timeout or an answer of the wrong shape.
 */
export type CallState = 'ok' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';

export interface CallResult {
  state: CallState;
  /** HTTP status of the answer, 0 without one. */
  status: number;
  /** The parsed JSON body of a 2xx answer. */
  body?: unknown;
  /**
   * The error of a 4xx answer in the JSP-IT interoperability format (`error`, `message`, and for a booking that is
   * refused `reason`), when it had one. Its texts are untrusted and only shown as plain text.
   */
  error?: CallError;
}

export interface CallError {
  code: string;
  message: string;
  reason: string;
}

/** Refresh the access token when it expires within this many milliseconds. */
export const REFRESH_MARGIN_MS = 30_000;
/** Time limit of one call to another app. */
export const CALL_TIMEOUT_MS = 5_000;
/** Answers larger than this are not read. */
const MAX_ANSWER_BYTES = 1_000_000;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/**
 * The JSP-IT apps by id. The suite names its apps by these English product names in every language, so they are used
 * for every app of the suite, whatever name the app itself answers with.
 */
export const SUITE_APP_NAMES: Record<string, string> = {
  'business-checklists': 'Business Checklists',
  'meeting-minutes': 'Meeting Minutes',
  'office-booking': 'Office Booking',
  'contract-reminder': 'Contract Reminder',
  'document-expiry-tracker': 'Document Expiry Tracker',
  'employee-onboarding': 'Employee Onboarding',
  'quotation-calculator': 'Quotation Calculator',
  'price-list-builder': 'Price List Builder',
  'business-calendar': 'Business Calendar',
  'equipment-checkout': 'Equipment Checkout',
  'handover-log': 'Handover Log',
  'cashflow-planner': 'Cashflow Planner',
  'staff-manager': 'JSP-StaffManager',
  timesheet: 'JSP-Timesheet',
};

/**
 * The host name of each app in the suite (integration contract, "Host names"): `contracts.SUITE_DOMAIN` in the browser,
 * and `contracts` inside the Compose network.
 */
export const SUITE_HOSTS: Record<string, string> = {
  'quotation-calculator': 'quotes',
  'business-checklists': 'checklists',
  'meeting-minutes': 'meetings',
  'office-booking': 'booking',
  'contract-reminder': 'contracts',
  'document-expiry-tracker': 'documents',
  'employee-onboarding': 'onboarding',
  'business-calendar': 'calendar',
  'price-list-builder': 'pricelists',
  'equipment-checkout': 'equipment',
  'handover-log': 'handovers',
  'cashflow-planner': 'cashflow',
  'staff-manager': 'staff',
  timesheet: 'timesheet',
};

/** The name shown for an app id: the JSP-IT app's name, else the id itself. */
/** The product name of a suite app, else the name it gave (`fallback`), else its id. */
export function appName(app: string, fallback?: string): string {
  return SUITE_APP_NAMES[app] ?? (fallback || app);
}

/**
 * A name for a configured app before (or without) its answer: the JSP-IT app its host name names (the app's id, or its
 * host name in the suite such as `contracts`), else the host.
 */
export function nameForUrl(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  const id =
    Object.keys(SUITE_APP_NAMES).find((k) => host === k || host.startsWith(`${k}.`) || host.startsWith(`${k}-`)) ??
    Object.keys(SUITE_HOSTS).find((k) => host === SUITE_HOSTS[k] || host.startsWith(`${SUITE_HOSTS[k]}.`));
  return id ? SUITE_APP_NAMES[id]! : host;
}

/** True for an absolute http(s) URL; other values from other apps are never linked or followed. */
export function isHttpUrl(value: unknown, max = 500): value is string {
  if (typeof value !== 'string' || value.length > max) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export class SuiteCalls {
  private readonly db: Db;
  private readonly oidc: OidcClient;
  private readonly now: () => Date;
  private readonly fetch: typeof fetch;
  /** Refreshes in progress per session, so that parallel calls never use one refresh token twice. */
  private readonly refreshing = new Map<string, Promise<string | null>>();

  constructor(deps: { db: Db; oidc: OidcClient; now: () => Date; fetch?: typeof fetch }) {
    this.db = deps.db;
    this.oidc = deps.oidc;
    this.now = deps.now;
    this.fetch = deps.fetch ?? globalThis.fetch;
  }

  /**
   * The person's access token for the session `sessionToken`, refreshed first when it expires within 30 seconds.
   * Null means the person must sign in again: the session has no tokens (password sign-in, or a session from before
   * the app kept them) or the refresh failed.
   */
  accessToken(sessionToken: string, log?: Logger): Promise<string | null> {
    // Everything up to registering the refresh runs synchronously, so a parallel call always finds it.
    const running = this.refreshing.get(sessionToken);
    if (running) return running;
    const tokens = sessionProviderTokens(this.db, sessionToken);
    if (!tokens) return Promise.resolve(null);
    if (tokens.expiresAt - this.now().getTime() > REFRESH_MARGIN_MS) return Promise.resolve(tokens.accessToken);
    const refresh = this.refresh(sessionToken, tokens.refreshToken, log).finally(() => this.refreshing.delete(sessionToken));
    this.refreshing.set(sessionToken, refresh);
    return refresh;
  }

  private async refresh(sessionToken: string, refreshToken: string, log?: Logger): Promise<string | null> {
    if (!refreshToken) {
      setSessionProviderTokens(this.db, sessionToken, null);
      return null;
    }
    try {
      const tokens = await this.oidc.refresh(refreshToken, this.now().getTime());
      setSessionProviderTokens(this.db, sessionToken, tokens);
      return tokens.accessToken;
    } catch (err) {
      // The provider refused the refresh token (expired, revoked or used): forget the tokens. Other failures (the
      // provider not reachable) keep them for the next try. Either way the person is asked to sign in again now.
      // Only the error's kind is logged, never a token.
      const refused = err instanceof client.ResponseBodyError;
      if (refused) setSessionProviderTokens(this.db, sessionToken, null);
      log?.info({ reason: refused ? err.error : err instanceof OidcUnavailableError ? 'provider_unreachable' : 'refresh_failed' }, 'single sign-on token refresh failed');
      return null;
    }
  }

  /**
   * Calls another app's `/api/suite/*` endpoint with the person's access token. Never throws; a timeout of 5 seconds
   * unless `timeoutMs` says otherwise, no redirects followed.
   */
  async call(
    url: string,
    opts: {
      method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      accessToken: string;
      lang: Lang;
      body?: unknown;
      headers?: Record<string, string>;
      timeoutMs?: number;
    },
    log?: Logger,
  ): Promise<CallResult> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Language': opts.lang,
      Authorization: `Bearer ${opts.accessToken}`,
      ...opts.headers,
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetch(url, {
        method: opts.method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? CALL_TIMEOUT_MS),
      });
    } catch (err) {
      log?.warn({ url, reason: err instanceof Error ? err.name : 'error' }, 'JSP-IT Business Suite app not reachable');
      return { state: 'unavailable', status: 0 };
    }
    const status = res.status;
    if (status === 401) return drain(res, { state: 'sign_in', status });
    if (status === 403) return drain(res, { state: 'forbidden', status });
    if (status === 404 || status === 405) return { state: 'unsupported', status, ...(await errorOf(res)) };
    if (status < 200 || status > 299) {
      log?.warn({ url, status }, 'JSP-IT Business Suite app answered with an error');
      if (status >= 400 && status < 500) return { state: 'unavailable', status, ...(await errorOf(res)) };
      return drain(res, { state: 'unavailable', status });
    }
    // No content (a dismissal at the dashboard): fine, and nothing to read. Callers that need a body check its shape.
    if (status === 204) return drain(res, { state: 'ok', status });
    try {
      const length = Number(res.headers.get('content-length') ?? '0');
      if (length > MAX_ANSWER_BYTES) return drain(res, { state: 'unavailable', status });
      const text = await res.text();
      if (text.length > MAX_ANSWER_BYTES) return { state: 'unavailable', status };
      return { state: 'ok', status, body: JSON.parse(text) as unknown };
    } catch {
      log?.warn({ url, status }, 'JSP-IT Business Suite app sent an answer that is not JSON');
      return { state: 'unavailable', status };
    }
  }
}

/** Short plain text without control characters, else ''. */
const plain = (v: unknown, max: number): string =>
  typeof v === 'string' && v.length <= max && !/[\u0000-\u001F\u007F]/.test(v) ? v.trim() : '';

/** The interoperability error of a 4xx answer (`{ error, message, reason? }`), or nothing when it has none. */
async function errorOf(res: Response): Promise<{ error?: CallError }> {
  try {
    const length = Number(res.headers.get('content-length') ?? '0');
    if (length > 64_000 || !/json/i.test(res.headers.get('content-type') ?? '')) {
      await res.body?.cancel().catch(() => undefined);
      return {};
    }
    const text = await res.text();
    if (text.length > 64_000) return {};
    const body = JSON.parse(text) as unknown;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return {};
    const b = body as Record<string, unknown>;
    const code = plain(b.error, 80);
    if (!/^[a-z0-9_]{1,80}$/.test(code)) return {};
    return { error: { code, message: plain(b.message, 500), reason: /^[a-z0-9_]{1,80}$/.test(plain(b.reason, 80)) ? plain(b.reason, 80) : '' } };
  } catch {
    return {};
  }
}

/** Discards the body of an answer that is not used, so the connection can be reused. */
async function drain(res: Response, result: CallResult): Promise<CallResult> {
  await res.body?.cancel().catch(() => undefined);
  return result;
}
