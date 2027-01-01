# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/JSP-IT/meeting-minutes/security/advisories/new) for this
repository. Include the affected version, a description and, if possible, steps to reproduce.

We aim to acknowledge reports within 5 business days and will agree on a fix and disclosure timeline with you.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.10.x | Yes |
| < 0.10 | No |

## Scope

Of particular interest: authentication or authorization bypass (including role escalation and access to meetings
without signing in), session fixation or theft, cross-site request forgery, cross-site scripting (including
through exported Markdown or PDF), SQL injection, information disclosure in error messages or logs, and denial of
service through a single request.

## How the application protects meeting data

- **Authentication:** every API endpoint except health, sign-in and first-run setup requires a session.
  Passwords are hashed with scrypt and a per-password salt. Failed sign-ins are rate-limited per IP and per
  account. The Business Suite summary, feed, agenda, notifications, demo data, export and import endpoints accept only a
  bearer access token of the configured provider (and so need no CSRF header); adding and removing demo data,
  exporting and importing need the `admin` role. Demo users cannot sign in. The export holds no passwords,
  sessions, provider tokens or single sign-on subjects, and users created by an import have no password; an import
  is checked completely before anything is written, and only into an app without records of its own.
- **Single sign-on (optional):** the authorization code flow with PKCE, `state` and `nonce`. The pending state is
  kept on the server and bound to the browser with a short-lived (10 minutes) `HttpOnly`, `SameSite=Lax` cookie;
  each state works once. ID tokens and access tokens are checked for their signature against the provider's key
  set, issuer, audience and expiry. Users created by single sign-on have no usable password.
- **Calls to other suite apps and the dashboard (optional, `SUITE_TASK_URLS`, `SUITE_BOOKING_URL`, `SUITE_AGENDA_URLS`, `SUITE_URL`):** the server calls other Business Suite apps
  and, for the suite bar, the dashboard with the signed-in person's own access token, so the person's own role applies there. The access token, refresh
  token and expiry are kept with the session, encrypted with AES-256-GCM under a key derived from the session
  cookie's random token (the database holds only that token's hash), never sent to the browser or logged, and
  deleted with the session. Refreshes run once per session at a time. Answers from the other apps are checked for
  their shape, shown as plain text, and only `http`/`https` links are followed; redirects are not followed. The
  suite bar's notification panel link is used only under `SUITE_URL`. Agenda topics taken from other apps keep a
  link only when it is under that app's own address; titles and links are always taken from the app's answer on
  the server, never from the browser.
- **Isolated mode (`ISOLATED_MODE=true`):** every connection to another server goes through one function
  (`server/src/outbound.ts`), which then refuses before anything is opened; the linter keeps other code from connecting.
  Single sign-on and the suite endpoints are off. When no administrator has a password, the setup page opens again for one,
  only with a code from the server's log that changes at every start; wrong codes are rate-limited per IP.
- **Rate limits:** starting single sign-on and its callback, each suite endpoint and the suite bar's routes are
  rate-limited per client address (429 with `Retry-After`).
- **Sessions:** 256-bit random tokens in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` when
  `COOKIE_SECURE=true`, the default in production). The database stores only a SHA-256 hash of the token.
  Sessions expire after inactivity (`SESSION_IDLE_MINUTES`) and a maximum age (`SESSION_MAX_HOURS`), and are
  revoked when a user is disabled, their role changes or their password is reset. Single sign-on sessions also end when
  the provider sends a logout token (`POST /auth/oidc/backchannel-logout`), checked like an ID token. The request takes no
  cookie and needs no CSRF header, because the provider's signature is the authorization.
- **Authorization:** roles (viewer, editor, administrator) are checked on the server for every request. There is
  always at least one active administrator.
- **CSRF:** state-changing requests must carry `X-Requested-With: meeting-minutes`. Browsers cannot add this header
  to cross-site requests without a CORS preflight, which the server does not allow.
- **Input validation:** all request bodies, query strings and route parameters are validated with Zod (types,
  lengths, real calendar dates, times, ids, no control characters). SQL uses bound parameters only.
- **Imported files:** the app imports one file, the [draft minutes](docs/minutes-draft.md) of AI Workflow Toolkit, for
  editors and administrators. The server checks the size, the number of rows and every field both in the preview and in the
  import, and makes the whole meeting or nothing. Texts of the file are shown as plain text. A name in the
  file is never connected to a user automatically, only by the choice of the person who imports it.
- **Output:** React escapes all text; the Markdown export escapes Markdown and HTML syntax in user text. A strict
  Content-Security-Policy forbids inline scripts and styles, framing and third-party resources.
- **Storage:** the SQLite file is created with `0600` permissions. The only outgoing calls are to the configured single
  sign-on provider, suite dashboard and suite apps.

## Deployment recommendations

- Serve the application only over HTTPS (for example behind Caddy, nginx or Traefik) and set
  `COOKIE_SECURE=true`. Set `TRUST_PROXY=true` only when a trusted proxy sets `X-Forwarded-For`.
- Do not expose the container port directly to the internet; the example `docker-compose.yml` binds to
  `127.0.0.1`.
- Complete the first-run setup immediately after deployment, or set `ADMIN_EMAIL` and `ADMIN_PASSWORD` so that
  no one else can claim the administrator account. Remove the variables after the first start.
- Never use the sample data accounts (`*@example.com`) in production.
- Keep the database and its backups on encrypted storage and restrict who can read them. SQLite does not encrypt
  the file itself.
- Keep Node.js and the container base image up to date.

## Known limitations

- The login rate limiter is in memory and per process; it resets on restart and is not shared between instances.
  The application is designed to run as a single instance.
- The app has no multi-factor authentication of its own; use single sign-on with a provider that has it.
- Pending single sign-on sign-ins are kept in memory; a restart during sign-in makes the person start again.
- There is no per-meeting access control: every signed-in user can read every meeting.
