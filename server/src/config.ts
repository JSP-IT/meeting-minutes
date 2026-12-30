import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  databasePath: string;
  /** Directory with the built web client, or null to serve the API only. */
  clientDir: string | null;
  /** Mark session cookies Secure. Turn on whenever the app is served over HTTPS. */
  cookieSecure: boolean;
  /** Session lifetime without activity, in minutes. */
  sessionIdleMinutes: number;
  /** Maximum session lifetime, in hours. */
  sessionMaxHours: number;
  /** Optional first administrator created on start when the database has no users. */
  bootstrapAdmin: { email: string; password: string; name: string } | null;
  trustProxy: boolean;
  logLevel: string;
  /** The app's public base URL without a trailing slash, e.g. https://meetings.example.com. Required with OIDC. */
  publicUrl: string | null;
  /** Single sign-on (OpenID Connect); null when OIDC_ISSUER is not set. */
  oidc: OidcConfig | null;
  /** Password sign-in, first-run setup and password management. Always true without single sign-on. */
  localLogin: boolean;
  /** Address of the Business Suite dashboard, linked from the app; null hides the link. */
  suiteUrl: string | null;
  /**
   * Address of the dashboard for calls from this server (the suite bar: notification count and messages):
   * `SUITE_INTERNAL_URL`, else `SUITE_URL`. Null without `SUITE_URL` or without single sign-on: there is then no bar.
   */
  suiteInternalUrl: string | null;
  /**
   * Internal base URLs (without a trailing slash) of the Business Suite apps that take action items as tasks
   * (`SUITE_TASK_URLS`). Empty when not set or when single sign-on is off: the feature is then hidden.
   */
  suiteTaskUrls: string[];
  /**
   * Internal base URL (without a trailing slash) of Office Booking, which books meeting rooms (`SUITE_BOOKING_URL`).
   * Null when not set or when single sign-on is off: the feature is then hidden.
   */
  suiteBookingUrl: string | null;
  /**
   * Internal base URLs (without a trailing slash) of the Business Suite apps whose agenda (upcoming items) can
   * be added to a meeting's agenda (`SUITE_AGENDA_URLS`), without this app itself. Empty when not set or when single
   * sign-on is off: the feature is then hidden.
   */
  suiteAgendaUrls: string[];
  /**
   * Internal base URL (without a trailing slash) of Project Management, whose projects a meeting can be about
   * (`SUITE_PROJECTS_URL`). Null when not set or when single sign-on is off: the feature is then hidden.
   */
  suiteProjectsUrl: string | null;
  /**
   * Internal base URLs (without a trailing slash) of the Business Suite apps whose customers a meeting can be about
   * (`SUITE_DIRECTORY_URL`, one or more). Empty when not set or when single sign-on is off: the feature is then hidden.
   */
  suiteDirectoryUrls: string[];
  /** ISOLATED_MODE: no connections to other servers at all, whatever the other settings say. */
  isolated: boolean;
  /** Names of the settings that isolated mode ignores. */
  ignoredSettings: string[];
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Name on the sign-in button; null gives a generic translated text. */
  providerName: string | null;
  /** publicUrl + /auth/oidc/callback */
  redirectUri: string;
  /** publicUrl + / */
  postLogoutRedirectUri: string;
}

/** The client id at the provider when OIDC_CLIENT_ID is not set. */
export const DEFAULT_CLIENT_ID = 'meeting-minutes';

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid configuration value "${value}": expected an integer between ${min} and ${max}`);
  }
  return n;
}

/** An http(s) URL without a trailing slash, or null when empty. */
function baseUrl(name: string, value: string | undefined, errors: string[]): string | null {
  const v = value?.trim().replace(/\/+$/, '');
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    errors.push(`${name} must be an absolute http:// or https:// URL`);
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') errors.push(`${name} must start with https:// or http://`);
  else if (url.search || url.hash || url.username || url.password) errors.push(`${name} must not have a query, fragment or user name`);
  return v;
}

/** A secret from NAME, or from the file named by NAME_FILE. */
function secret(env: NodeJS.ProcessEnv, name: string, errors: string[]): string {
  const direct = env[name]?.trim();
  if (direct) return direct;
  const file = env[`${name}_FILE`]?.trim();
  if (!file) return '';
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    errors.push(`${name}_FILE: cannot read ${file}`);
    return '';
  }
}

/** A comma-separated list of base URLs, each checked like baseUrl; duplicates are dropped. */
function baseUrls(name: string, value: string | undefined, errors: string[]): string[] {
  const urls: string[] = [];
  for (const part of (value ?? '').split(',')) {
    if (!part.trim()) continue;
    const url = baseUrl(name, part, errors);
    if (url && !urls.includes(url)) urls.push(url);
  }
  return urls;
}

/** At most this many apps in SUITE_AGENDA_URLS. */
export const MAX_SUITE_AGENDA_URLS = 20;

/**
 * SUITE_AGENDA_URLS: base URLs like SUITE_TASK_URLS, without the ones that point to this app itself (a host named
 * meeting-minutes or meetings, or the host and path of PUBLIC_URL), since the suite may hand every app the same list.
 */
function agendaUrls(value: string | undefined, publicUrl: string | null, errors: string[]): string[] {
  const own = publicUrl ? new URL(publicUrl) : null;
  const urls = baseUrls('SUITE_AGENDA_URLS', value, errors).filter((u) => {
    const url = new URL(u);
    const first = url.hostname.split('.')[0];
    const self = first === DEFAULT_CLIENT_ID || first === 'meetings' || (own !== null && url.host === own.host && url.pathname.replace(/\/+$/, '') === own.pathname.replace(/\/+$/, ''));
    return !self;
  });
  if (urls.length > MAX_SUITE_AGENDA_URLS) errors.push(`SUITE_AGENDA_URLS may list at most ${MAX_SUITE_AGENDA_URLS} apps`);
  return urls;
}

/** Settings that make the app connect to another server. */
const OUTBOUND_SETTINGS = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_CLIENT_SECRET_FILE',
  'OIDC_PROVIDER_NAME',
  'SUITE_URL',
  'SUITE_INTERNAL_URL',
  'SUITE_TASK_URLS',
  'SUITE_BOOKING_URL',
  'SUITE_AGENDA_URLS',
  'SUITE_PROJECTS_URL',
  'SUITE_DIRECTORY_URL',
];

type Connections = Pick<
  Config,
  'publicUrl' | 'oidc' | 'localLogin' | 'suiteUrl' | 'suiteInternalUrl' | 'suiteTaskUrls' | 'suiteBookingUrl' | 'suiteAgendaUrls' | 'suiteProjectsUrl' | 'suiteDirectoryUrls' | 'isolated' | 'ignoredSettings'
>;

/** ISOLATED_MODE. A typing error stops the start: it must not leave an installation connecting out. */
function isolatedMode(value: string | undefined): boolean {
  if (value === 'true') return true;
  if (value === undefined || value === '' || value === 'false') return false;
  throw new Error('Invalid configuration: ISOLATED_MODE must be true or false');
}

/** Single sign-on settings of the Business Suite integration contract (version 1). */
function loadSso(env: NodeJS.ProcessEnv): Connections {
  if (isolatedMode(env.ISOLATED_MODE)) {
    // Passwords are the only way in, so AUTH_LOCAL_LOGIN=false does not count either.
    const ignoredSettings = OUTBOUND_SETTINGS.filter((name) => env[name]?.trim());
    if (!bool(env.AUTH_LOCAL_LOGIN, true)) ignoredSettings.push('AUTH_LOCAL_LOGIN');
    return { publicUrl: null, oidc: null, localLogin: true, suiteUrl: null, suiteInternalUrl: null, suiteTaskUrls: [], suiteBookingUrl: null, suiteAgendaUrls: [], suiteProjectsUrl: null, suiteDirectoryUrls: [], isolated: true, ignoredSettings };
  }
  const errors: string[] = [];
  const publicUrl = baseUrl('PUBLIC_URL', env.PUBLIC_URL, errors);
  const suiteUrl = baseUrl('SUITE_URL', env.SUITE_URL, errors);
  const suiteInternalUrl = baseUrl('SUITE_INTERNAL_URL', env.SUITE_INTERNAL_URL, errors);
  const issuer = baseUrl('OIDC_ISSUER', env.OIDC_ISSUER, errors);
  const clientSecret = secret(env, 'OIDC_CLIENT_SECRET', errors);
  const localLogin = bool(env.AUTH_LOCAL_LOGIN, true);
  const suiteTaskUrls = baseUrls('SUITE_TASK_URLS', env.SUITE_TASK_URLS, errors);
  const suiteBookingUrl = baseUrl('SUITE_BOOKING_URL', env.SUITE_BOOKING_URL, errors);
  const suiteAgendaUrls = agendaUrls(env.SUITE_AGENDA_URLS, publicUrl, errors);
  const suiteProjectsUrl = baseUrl('SUITE_PROJECTS_URL', env.SUITE_PROJECTS_URL, errors);
  const suiteDirectoryUrls = baseUrls('SUITE_DIRECTORY_URL', env.SUITE_DIRECTORY_URL, errors);
  let oidc: OidcConfig | null = null;
  if (issuer) {
    if (!publicUrl) errors.push('PUBLIC_URL is required with OIDC_ISSUER: the sign-in redirect address is built from it');
    if (!clientSecret) errors.push('OIDC_CLIENT_SECRET (or OIDC_CLIENT_SECRET_FILE) is required with OIDC_ISSUER');
    oidc = {
      issuer,
      clientId: env.OIDC_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID,
      clientSecret,
      providerName: env.OIDC_PROVIDER_NAME?.trim() || null,
      redirectUri: `${publicUrl ?? ''}/auth/oidc/callback`,
      postLogoutRedirectUri: `${publicUrl ?? ''}/`,
    };
  } else if (!localLogin) {
    errors.push('AUTH_LOCAL_LOGIN=false needs single sign-on: set OIDC_ISSUER');
  }
  if (errors.length) throw new Error(`Invalid configuration: ${errors.join('; ')}`);
  // Calls to other apps use the person's own access token, so they need single sign-on.
  return {
    publicUrl,
    oidc,
    localLogin: localLogin || !oidc,
    suiteUrl,
    suiteInternalUrl: oidc && suiteUrl ? (suiteInternalUrl ?? suiteUrl) : null,
    suiteTaskUrls: oidc ? suiteTaskUrls : [],
    suiteBookingUrl: oidc ? suiteBookingUrl : null,
    suiteAgendaUrls: oidc ? suiteAgendaUrls : [],
    suiteProjectsUrl: oidc ? suiteProjectsUrl : null,
    suiteDirectoryUrls: oidc ? suiteDirectoryUrls : [],
    isolated: false,
    ignoredSettings: [],
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const adminEmail = env.ADMIN_EMAIL?.trim();
  const adminPassword = env.ADMIN_PASSWORD;
  return {
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    port: int(env.PORT, 3000, 1, 65535),
    databasePath: resolve(env.DATABASE_PATH ?? './data/meeting-minutes.db'),
    clientDir: env.CLIENT_DIR === '' ? null : resolve(env.CLIENT_DIR ?? '../client/dist'),
    cookieSecure: bool(env.COOKIE_SECURE, production),
    sessionIdleMinutes: int(env.SESSION_IDLE_MINUTES, 480, 5, 60 * 24 * 30),
    sessionMaxHours: int(env.SESSION_MAX_HOURS, 24 * 7, 1, 24 * 90),
    bootstrapAdmin:
      adminEmail && adminPassword
        ? { email: adminEmail, password: adminPassword, name: env.ADMIN_NAME?.trim() || 'Administrator' }
        : null,
    trustProxy: bool(env.TRUST_PROXY, false),
    logLevel: env.LOG_LEVEL ?? (production ? 'info' : 'debug'),
    ...loadSso(env),
  };
}
