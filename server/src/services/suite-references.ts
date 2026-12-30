// The project and the customer that a meeting is about, from other Business Suite apps: projects from Project Management
// (SUITE_PROJECTS_URL, GET /api/suite/projects) and customers from the customer directories (SUITE_DIRECTORY_URL, GET
// /api/suite/directory), integration contract version 1. This server asks them with the signed-in person's own access
// token, so each app gives only what the person may see there. The meeting keeps the app, the record's id, a copy of its
// name and a link; for a customer also the business ID. Later changes there do not change the meeting.
//
// Answers from the other apps are untrusted: their shape, types and lengths are checked, text is cleaned of control
// characters, and a link is kept only when it points to the app's own address (see appOrigins).
import type { Lang } from '../export/labels.ts';
import type { MeetingDetail, MeetingService, SuiteReference } from './meetings.ts';
import { suiteAppName } from './suite-apps.ts';
import { appOrigins, cleanText, itemLink, ITEM_ID_PATTERN } from './suite-agenda-topics.ts';
import { nameForUrl, type CallState, type SuiteCalls } from './suite-calls.ts';
import { APP_ID } from './suite-summary.ts';

export type ReferenceKind = 'project' | 'customer';

/** The app that owns the projects; the answer of another app is not one of projects. */
export const PROJECTS_APP = 'project-management';
/** The app that owns the customers when it is used. */
export const CUSTOMERS_APP = 'customer-management';
/** How many records one search asks from each app. */
export const SEARCH_LIMIT = 20;
/** At most this many records are read from one answer (the contract's highest limit). */
const MAX_ITEMS = 50;

const PATHS: Record<ReferenceKind, string> = { project: '/api/suite/projects', customer: '/api/suite/directory' };
const APP_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

type Log = Parameters<SuiteCalls['call']>[2];

/** A record that the person can choose. `url` is '' without a usable link. */
export interface ReferenceOption {
  id: string;
  name: string;
  /** What tells records with similar names apart: a project's code and customer, or a customer's business ID. */
  detail: string;
  /** A customer's business ID, else ''. */
  businessId: string;
  url: string;
}

/** One configured app in a search. `app` is null when the app did not answer with its id. */
export interface ReferenceSource {
  app: string | null;
  name: string;
  state: Exclude<CallState, 'sign_in'>;
  items: ReferenceOption[];
}

export interface ReferenceAnswer {
  /** The person must sign in again before the other apps can be asked (or an app did not accept the token). */
  signIn: boolean;
  sources: ReferenceSource[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Optional text of a record: '' when it is missing, not text or too long. */
const optional = (value: unknown, max: number): string => cleanText(value, max) ?? '';

/**
 * Checks a projects or directory answer. Returns the app's id and its valid records; null when the answer is not one at
 * all. Records without a valid id and name, and those that repeat an id, are left out one by one.
 */
export function readReferences(kind: ReferenceKind, body: unknown, link: (app: string, url: unknown) => string | null): { app: string; items: ReferenceOption[] } | null {
  if (!isRecord(body) || body.contract !== 1 || typeof body.app !== 'string' || !APP_ID_PATTERN.test(body.app) || !Array.isArray(body.items)) return null;
  const app = body.app;
  if (kind === 'project' && app !== PROJECTS_APP) return null;
  const items: ReferenceOption[] = [];
  const seen = new Set<string>();
  for (const raw of body.items.slice(0, MAX_ITEMS)) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !ITEM_ID_PATTERN.test(raw.id) || seen.has(raw.id)) continue;
    const name = cleanText(raw.name, 200);
    if (!name) continue;
    seen.add(raw.id);
    const businessId = kind === 'customer' ? optional(raw.businessId, 50) : '';
    const detail =
      kind === 'customer'
        ? businessId
        : [optional(raw.code, 30), isRecord(raw.customer) ? optional(raw.customer.name, 200) : ''].filter(Boolean).join(' · ');
    items.push({ id: raw.id, name, detail, businessId, url: link(app, raw.url) ?? '' });
  }
  return { app, items };
}

export class SuiteReferences {
  private readonly meetings: MeetingService;
  private readonly calls: SuiteCalls;
  private readonly kind: ReferenceKind;
  private readonly urls: string[];
  private readonly publicUrl: string;

  constructor(deps: { meetings: MeetingService; calls: SuiteCalls; kind: ReferenceKind; urls: string[]; publicUrl: string }) {
    this.meetings = deps.meetings;
    this.calls = deps.calls;
    this.kind = deps.kind;
    this.urls = deps.urls;
    this.publicUrl = deps.publicUrl;
  }

  /** One app's records for the search `q`; `source` null when it did not accept the token, or is this app itself. */
  private async ask(base: string, q: string, accessToken: string, lang: Lang, log?: Log): Promise<{ signIn?: true; source: ReferenceSource | null }> {
    const query = new URLSearchParams({ q, limit: String(SEARCH_LIMIT) });
    const res = await this.calls.call(`${base}${PATHS[this.kind]}?${query.toString()}`, { method: 'GET', accessToken, lang }, log);
    if (res.state === 'sign_in') return { signIn: true, source: null };
    const fallback = { app: null, name: nameForUrl(base, lang), items: [] };
    if (res.state !== 'ok') return { source: { ...fallback, state: res.state } };
    const parsed = readReferences(this.kind, res.body, (app, url) => itemLink(url, appOrigins(base, app, this.publicUrl)));
    if (!parsed) {
      log?.warn({ url: base, kind: this.kind }, 'Business Suite app sent an answer of the wrong shape');
      return { source: { ...fallback, state: 'unavailable' } };
    }
    if (parsed.app === APP_ID) return { source: null };
    return { source: { app: parsed.app, name: suiteAppName(parsed.app, lang), state: 'ok', items: parsed.items } };
  }

  /**
   * The records that match `q` in every configured app, asked in parallel with the person's token and in the order of
   * the setting. One app failing hides nothing else; a second address that answers as an app already listed is left out.
   */
  async search(q: string, accessToken: string, lang: Lang, log?: Log): Promise<ReferenceAnswer> {
    const asked = await Promise.all(this.urls.map((base) => this.ask(base, q, accessToken, lang, log)));
    const listed = new Set<string>();
    const sources: ReferenceSource[] = [];
    let signIn = false;
    for (const { signIn: again, source } of asked) {
      if (again) signIn = true;
      if (!source || (source.app && listed.has(source.app))) continue;
      if (source.app) listed.add(source.app);
      sources.push(source);
    }
    return { signIn, sources };
  }

  /**
   * Makes the record `pick`, found with the search `q`, the project or the customer of the meeting. The apps are asked
   * again, so the meeting gets only what the app gives the person now, never what the browser sends.
   */
  async choose(
    meetingId: number,
    pick: { app: string; id: string; q: string },
    accessToken: string,
    lang: Lang,
    log?: Log,
  ): Promise<{ state: 'ok'; meeting: MeetingDetail } | { state: 'not_found' | Exclude<CallState, 'ok'> }> {
    const answer = await this.search(pick.q, accessToken, lang, log);
    const source = answer.sources.find((s) => s.app === pick.app);
    if (!source) {
      // The app did not answer with its id: the state of the one that failed tells why.
      const failed = answer.sources.find((s) => s.app === null)?.state;
      return { state: answer.signIn ? 'sign_in' : failed && failed !== 'ok' ? failed : 'unavailable' };
    }
    const item = source.items.find((i) => i.id === pick.id);
    if (!item) return { state: 'not_found' };
    const reference: SuiteReference = { app: pick.app, id: item.id, name: item.name, url: item.url };
    return { state: 'ok', meeting: this.meetings.setReference(meetingId, this.kind, reference, item.businessId) };
  }
}
