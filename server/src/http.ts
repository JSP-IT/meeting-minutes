import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Config } from './config.ts';
import type { Db } from './db/database.ts';
import type { AttemptLimiter } from './auth/rate-limit.ts';
import type { OidcClient, PendingLogins } from './auth/oidc.ts';
import { SESSION_COOKIE, type SessionUser } from './auth/sessions.ts';
import type { MeetingService, TemplateService } from './services/meetings.ts';
import type { SuiteCalls } from './services/suite-calls.ts';
import type { SuiteTasks } from './services/suite-tasks.ts';
import type { SuiteBookings } from './services/suite-bookings.ts';
import type { SuiteBar } from './services/suite-bar.ts';
import type { SuiteAgendaTopics } from './services/suite-agenda-topics.ts';
import type { SuiteReferences } from './services/suite-references.ts';

declare module 'fastify' {
  interface FastifyInstance {
    setupCode: string;
  }
  interface FastifyRequest {
    user: SessionUser | null;
    sessionToken: string | null;
  }
}

export type Role = SessionUser['role'];

export interface AppContext {
  config: Config;
  db: Db;
  now: () => Date;
  today: () => string;
  meetings: MeetingService;
  templates: TemplateService;
  loginLimiter: AttemptLimiter;
  /** Single sign-on client, or null when OIDC_ISSUER is not set. */
  oidc: OidcClient | null;
  pendingLogins: PendingLogins;
  /** The code from the server's log for the setup page of isolated mode (see setupState). New at every start. */
  setupCode: string;
  /** Calls to other Business Suite apps with the person's tokens; null when no such feature is configured. */
  suiteCalls: SuiteCalls | null;
  /** Action items as tasks in other apps (SUITE_TASK_URLS); null when not configured or without single sign-on. */
  suiteTasks: SuiteTasks | null;
  /** Meeting rooms from Office Booking (SUITE_BOOKING_URL); null when not configured or without single sign-on. */
  suiteBookings: SuiteBookings | null;
  /** The suite bar (notification count and messages) from the dashboard; null without SUITE_URL or single sign-on. */
  suiteBar: SuiteBar | null;
  /** Agenda topics from other apps' upcoming items (SUITE_AGENDA_URLS); null when not configured or without single sign-on. */
  suiteAgendaTopics: SuiteAgendaTopics | null;
  /** Projects from Project Management (SUITE_PROJECTS_URL); null when not configured or without single sign-on. */
  suiteProjects: SuiteReferences | null;
  /** Customers from the customer directories (SUITE_DIRECTORY_URL); null when not configured or without single sign-on. */
  suiteCustomers: SuiteReferences | null;
}

/** Header every state-changing API request must carry. Browsers cannot send it cross-site without CORS. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'meeting-minutes';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, message: string, code = 'error') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value);
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, 'Authentication required', 'unauthenticated');
  return req.user;
}

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };
export function requireRole(req: FastifyRequest, role: Role): SessionUser {
  const user = requireUser(req);
  if (RANK[user.role] < RANK[role]) throw new HttpError(403, 'You do not have permission to do this', 'forbidden');
  return user;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function sessionCookie(token: string, config: Config, maxAgeSeconds: number): string {
  const attrs = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}

