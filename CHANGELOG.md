# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-08

### Added

- `GET /api/suite/agenda`: the person's meetings and due action items over a range of days, with the feed's ids.
- `GET`, `POST` and `DELETE /api/suite/demo`: example data for JSP Business Suite, marked and removable.

## [0.3.0] - 2026-12-07

### Added

- `GET /api/suite/feed`: the day's items and today's activity for the JSP Business Suite dashboard feed.
- The feed shows the meetings of the day that the person takes part in (with start and end time), the person's own
  action items due on the day, and the action items marked done during the day that are the person's own or come
  from the person's meetings. `?date=YYYY-MM-DD&tz=<IANA zone>` chooses the day; without them it is today in the
  server's time zone, which is also the time zone of meeting times.

## [0.2.1] - 2026-12-06

### Changed

- With single sign-on on and password sign-in off (`AUTH_LOCAL_LOGIN=false`), the sign-in page goes straight to
  single sign-on and back to the page the person wanted, so a person already signed in to JSP Business Suite gets in
  without a click. After signing out the page stays, with a notice. It also stays, with its button, when the session
  has ended or when it already went to single sign-on in the last minute.

## [0.2.0] - 2026-12-06

Single sign-on and JSP Business Suite integration.

### Added

- Single sign-on with any OpenID Connect provider (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
  `PUBLIC_URL`): the authorization code flow with PKCE, a single sign-on button on the sign-in page and sign-out at
  the provider. People are linked to users by the provider's subject or by a verified email address, or created at
  their first sign-in, and get their role (`viewer`, `editor` or `admin`) from the provider's client roles.
- `AUTH_LOCAL_LOGIN=false` for single sign-on only: no password sign-in, first-run setup, password changes or
  adding users in the app, and no `ADMIN_EMAIL` needed.
- `GET /api/suite/summary` for the JSP Business Suite dashboard: planned meetings in the next 7 days, the
  person's own open and overdue action items and all overdue action items.
- `SUITE_URL` shows a link back to the suite dashboard.
- Container images for `linux/amd64` and `linux/arm64` on GitHub Container Registry
  (`ghcr.io/jsp-it/meeting-minutes`).

### Changed

- The database gets a column for the single sign-on subject of users and the ID token of sessions (migration 2,
  applied automatically).
- The Docker image builds on the build machine's platform and needs no emulation for other platforms.

## [0.1.0] - 2026-12-05

First release.

### Added

- Meetings with date, time, location, purpose, general notes and status (planned, held, cancelled); create, edit,
  duplicate, archive, restore and delete.
- Agenda items with presenter, duration and minutes, reorderable.
- Participants (users or external guests) with role and attendance.
- Decisions, optionally linked to an agenda item.
- Action items with responsible person, deadline, status and details; automatic overdue state; completion time.
- Action item list across meetings with pending, overdue, completed and "only mine" filters and search.
- Meeting search across titles, locations, agendas, minutes, decisions and participants, with status, date range
  and archive filters.
- Reusable meeting templates with default title, location, duration and agenda.
- PDF and Markdown export of meeting minutes in Finnish or English.
- Dashboard with upcoming meetings, action item statistics, overdue and own action items and recent decisions.
- Finnish and English user interface; light, dark and system themes; responsive layout.
- Sign-in with roles (viewer, editor, administrator), first-run setup, user management, profile and password
  change, organization name setting.
- SQLite storage with automatic migrations, sample data (`npm run seed`), Docker image and Compose example.
- Unit, integration and component tests; GitHub Actions CI with lint, type check, tests, build, license check,
  dependency audit and Docker smoke test; tag-triggered release workflow.

[Unreleased]: https://github.com/JSP-IT/meeting-minutes/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/JSP-IT/meeting-minutes/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JSP-IT/meeting-minutes/releases/tag/v0.1.0
