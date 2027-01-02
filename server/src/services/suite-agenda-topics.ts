// Agenda topics from the upcoming items of the other Business Suite apps (SUITE_AGENDA_URLS): this server asks
// their agenda endpoints (GET /api/suite/agenda, integration contract version 1) with the signed-in person's own access
// token, so each app shows only what the person may see there, and an editor picks items to become topics of a
// meeting. A topic keeps the app and the item's id, so the same item is never on a meeting's agenda twice, and a link
// to the item. Nothing else of the other apps is stored.
//
// Answers from the other apps are untrusted: their shape, types and lengths are checked, text is cleaned of control
// characters (the web client shows it escaped, as all text), and a link is kept only when it is http(s) and points to
// the app's own address (see appOrigins).
import type { Lang } from '../export/labels.ts';
import { MAX_AGENDA_DAYS } from '../validation.ts';
import { addDays, daysBetween, formatInZone, serverTimeZone } from './dates.ts';
import type { MeetingDetail, MeetingService } from './meetings.ts';
import { suiteAppName } from './suite-apps.ts';
import { isHttpUrl, nameForUrl, SUITE_HOSTS, type CallState, type SuiteCalls } from './suite-calls.ts';
import { APP_ID, type Tone } from './suite-summary.ts';

/** The picker shows the other apps' items up to this many days after the meeting. */
export const DAYS_AFTER_MEETING = 14;
/** At most this many items of one app (the contract's limit of an agenda answer). */
export const MAX_ITEMS_PER_APP = 500;
/** At most this many items are added in one request. */
export const MAX_PICKS = 50;
/** The longest link kept, as the export document allows. */
const MAX_LINK = 500;

const APP_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
export const ITEM_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/i;
const TONES: readonly Tone[] = ['neutral', 'good', 'warning', 'danger'];

type Log = Parameters<SuiteCalls['call']>[2];

/** An upcoming item of another app, as the picker shows it. */
export interface UpcomingItem {
  id: string;
  /** The item's day in the server's time zone (YYYY-MM-DD). */
  date: string;
  /** RFC 3339 in the server's time zone. */
  time: string;
  allDay: boolean;
  title: string;
  detail: string;
  tone: Tone;
  /** The item's page in its app (http(s) under the app's address), or null. */
  url: string | null;
  /** The meeting already has this item as a topic. */
  added: boolean;
}

/** One configured app in the picker. `app` is null when the app did not answer with its id. */
export interface UpcomingSource {
  app: string | null;
  name: string;
  state: Exclude<CallState, 'sign_in'>;
  items: UpcomingItem[];
}

export interface UpcomingAnswer {
  /** The person must sign in again before the other apps can be asked (or an app did not accept the token). */
  signIn: boolean;
  /** The days asked about, both included. */
  from: string;
  to: string;
  sources: UpcomingSource[];
}

/** What happened to one picked item: added, on the agenda already, gone from its app, or its app's call state. */
export type PickState = 'added' | 'already' | 'not_found' | Exclude<CallState, 'ok'>;

export interface AddAnswer {
  state: 'ok';
  signIn: boolean;
  results: { app: string; id: string; state: PickState }[];
  meeting: MeetingDetail;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The days the picker asks the other apps about: from today (or from the meeting's day, for a meeting in the past) to
 * two weeks after the meeting, at most the contract's 92 days (then the days nearest the meeting).
 */
export function agendaRange(meetingDate: string, today: string): { from: string; to: string } {
  const to = addDays(meetingDate, DAYS_AFTER_MEETING);
  let from = today < meetingDate ? today : meetingDate;
  if (daysBetween(from, to) >= MAX_AGENDA_DAYS) from = addDays(to, -(MAX_AGENDA_DAYS - 1));
  return { from, to };
}

/** Plain text: control characters and line separators become spaces, surrounding white space goes. Null when not text or too long. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.length > max * 2) return null;
  const clean = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return clean.length <= max ? clean : null;
}

function instant(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 40 || !RFC3339.test(value)) return null;
  const ms = Date.parse(value.toUpperCase());
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The addresses an app's links may point to: its address in SUITE_AGENDA_URLS and, for a JSP-IT app, its host name in
 * the suite next to this app's public address (contracts.example.com next to meetings.example.com, and also
 * acme-contracts.example.com next to acme-meetings.example.com).
 */
export function appOrigins(base: string, app: string, publicUrl: string): string[] {
  const origins = [new URL(base).origin];
  const host = SUITE_HOSTS[app];
  if (host && publicUrl) {
    const own = new URL(publicUrl);
    const dot = own.hostname.indexOf('.');
    if (dot > 0) {
      const domain = `${own.hostname.slice(dot)}${own.port ? `:${own.port}` : ''}`;
      // When this app is at acme-meetings.example.com, the others are at acme-contracts.example.com.
      const mine = `-${SUITE_HOSTS[APP_ID]}`;
      const first = own.hostname.slice(0, dot);
      const prefix = first.endsWith(mine) ? first.slice(0, 1 - mine.length) : '';
      for (const name of new Set([host, prefix + host])) origins.push(new URL(`${own.protocol}//${name}${domain}`).origin);
    }
  }
  return origins;
}

/** An http(s) link under one of `origins`, without a user name, or null. */
export function itemLink(value: unknown, origins: string[]): string | null {
  if (!isHttpUrl(value, MAX_LINK)) return null;
  const url = new URL(value);
  if (url.username || url.password || !origins.includes(url.origin) || url.href.length > MAX_LINK) return null;
  return url.href;
}

/**
 * Checks an app's agenda answer. Returns the app's id and its valid items in the range, the times put in the zone
 * `tz`; null when the answer is not a contract 1 agenda at all. Items that are not valid, are not agenda items, repeat
 * an id or fall outside the range are left out one by one. `link` checks an item's URL.
 */
export function readAgenda(
  body: unknown,
  range: { from: string; to: string },
  tz: string,
  link: (app: string, url: unknown) => string | null,
): { app: string; items: Omit<UpcomingItem, 'added'>[] } | null {
  if (!isRecord(body) || body.contract !== 1 || typeof body.app !== 'string' || !APP_ID_PATTERN.test(body.app) || !Array.isArray(body.items)) return null;
  const app = body.app;
  const items: Omit<UpcomingItem, 'added'>[] = [];
  const seen = new Set<string>();
  for (const raw of body.items.slice(0, MAX_ITEMS_PER_APP * 2)) {
    if (items.length >= MAX_ITEMS_PER_APP) break;
    if (!isRecord(raw) || raw.kind !== 'agenda' || typeof raw.id !== 'string' || !ITEM_ID_PATTERN.test(raw.id) || seen.has(raw.id)) continue;
    if (typeof raw.allDay !== 'boolean') continue;
    const start = instant(raw.time);
    const title = cleanText(raw.title, 160);
    const detail = raw.detail === undefined || raw.detail === null ? '' : cleanText(raw.detail, 200);
    if (start === null || !title || detail === null) continue;
    const time = formatInZone(start, tz);
    const date = time.slice(0, 10);
    if (date < range.from || date > range.to) continue;
    seen.add(raw.id);
    items.push({
      id: raw.id,
      date,
      time,
      allDay: raw.allDay,
      title,
      detail,
      tone: TONES.includes(raw.tone as Tone) ? (raw.tone as Tone) : 'neutral',
      url: link(app, raw.url),
    });
  }
  items.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.title.localeCompare(b.title));
  return { app, items };
}

export class SuiteAgendaTopics {
  private readonly meetings: MeetingService;
  private readonly calls: SuiteCalls;
  readonly urls: string[];
  private readonly publicUrl: string;
  private readonly today: () => string;
  /** The app each configured URL answered as, learned from its answers. */
  private readonly appOf = new Map<string, string>();

  constructor(deps: { meetings: MeetingService; calls: SuiteCalls; urls: string[]; publicUrl: string; today: () => string }) {
    this.meetings = deps.meetings;
    this.calls = deps.calls;
    this.urls = deps.urls;
    this.publicUrl = deps.publicUrl;
    this.today = deps.today;
  }

  /** The days the picker of the meeting `meetingId` asks about. */
  range(meetingId: number): { from: string; to: string } {
    return agendaRange(this.meetings.get(meetingId).meetingDate, this.today());
  }

  private nameOf(base: string, lang: Lang): string {
    const app = this.appOf.get(base);
    return app ? suiteAppName(app, lang) : nameForUrl(base, lang);
  }

  /** One app's agenda for the range; `source` null for this app's own agenda, which is left out. */
  private async ask(
    base: string,
    range: { from: string; to: string },
    tz: string,
    accessToken: string,
    lang: Lang,
    log?: Log,
  ): Promise<{ signIn?: true; source: UpcomingSource | null }> {
    const query = new URLSearchParams({ from: range.from, to: range.to, tz });
    const res = await this.calls.call(`${base}/api/suite/agenda?${query.toString()}`, { method: 'GET', accessToken, lang }, log);
    if (res.state === 'sign_in') return { signIn: true, source: null };
    const fallback = { app: null, name: this.nameOf(base, lang), items: [] };
    if (res.state !== 'ok') return { source: { ...fallback, state: res.state } };
    const parsed = readAgenda(res.body, range, tz, (app, url) => itemLink(url, appOrigins(base, app, this.publicUrl)));
    if (!parsed) {
      log?.warn({ url: base }, 'Business Suite app sent an agenda of the wrong shape');
      return { source: { ...fallback, state: 'unavailable' } };
    }
    // This app's own meetings and action items are its own: they are not topics from another app.
    if (parsed.app === APP_ID) return { source: null };
    this.appOf.set(base, parsed.app);
    return { source: { app: parsed.app, name: suiteAppName(parsed.app, lang), state: 'ok', items: parsed.items.map((i) => ({ ...i, added: false })) } };
  }

  /**
   * The upcoming items of every configured app (or of the apps `apps` and those not known yet) for the meeting, asked
   * in parallel with the person's token. One app failing hides nothing else; a second address that answers as an app
   * already listed is left out. Items the meeting has as topics already are marked `added`.
   */
  async upcoming(meetingId: number, accessToken: string, lang: Lang, log?: Log, apps?: Set<string>): Promise<UpcomingAnswer> {
    const range = this.range(meetingId);
    const tz = serverTimeZone();
    const bases = apps
      ? this.urls.filter((b) => {
          const app = this.appOf.get(b);
          return app === undefined || apps.has(app);
        })
      : this.urls;
    const asked = await Promise.all(bases.map((base) => this.ask(base, range, tz, accessToken, lang, log)));
    const have = this.meetings.agendaSourceKeys(meetingId);
    const listed = new Set<string>();
    const sources: UpcomingSource[] = [];
    let signIn = false;
    for (const { signIn: again, source } of asked) {
      if (again) signIn = true;
      if (!source) continue;
      if (source.app) {
        if (listed.has(source.app)) continue;
        listed.add(source.app);
      }
      sources.push({ ...source, items: source.items.map((i) => ({ ...i, added: have.has(`${source.app}\n${i.id}`) })) });
    }
    return { signIn, ...range, sources };
  }

  /**
   * Adds the picked items to the meeting's agenda, at its end, as topics with the item's title and link. The apps are
   * asked again, so a topic is made only of what the app gives the person now, never of what the browser sends. An
   * item the meeting already has is not added again.
   */
  async add(meetingId: number, picks: { app: string; id: string }[], accessToken: string, lang: Lang, log?: Log): Promise<AddAnswer> {
    const answer = await this.upcoming(meetingId, accessToken, lang, log, new Set(picks.map((p) => p.app)));
    const byApp = new Map(answer.sources.filter((s) => s.app !== null).map((s) => [s.app!, s]));
    // An app that did not answer (it may be the one asked for) says why its items could not be added.
    const failed = answer.sources.find((s) => s.app === null)?.state;
    const silent: PickState = answer.signIn ? 'sign_in' : failed && failed !== 'ok' ? failed : 'unavailable';
    const topics: { index: number; title: string; source: { app: string; appName: string; itemId: string; url: string } }[] = [];
    const results = picks.map((p, index): AddAnswer['results'][number] => {
      const source = byApp.get(p.app);
      if (!source) return { ...p, state: silent };
      const item = source.items.find((i) => i.id === p.id);
      if (!item) return { ...p, state: 'not_found' };
      if (item.added) return { ...p, state: 'already' };
      topics.push({ index, title: item.title, source: { app: p.app, appName: source.name, itemId: item.id, url: item.url ?? '' } });
      return { ...p, state: 'added' };
    });
    if (topics.length > 0) {
      const added = this.meetings.addSourcedTopics(meetingId, topics);
      // Picked twice, or added by someone else meanwhile.
      topics.forEach((t, k) => {
        if (!added[k]) results[t.index]!.state = 'already';
      });
    }
    return { state: 'ok', signIn: answer.signIn, results, meeting: this.meetings.get(meetingId) };
  }
}
