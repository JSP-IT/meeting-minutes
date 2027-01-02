# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.13.1] - 2027-01-02

### Fixed

- Links to the other apps also work when the addresses of the apps have a common beginning, such as
  `acme-meetings.example.com` and `acme-contracts.example.com`. They were left out before.

## [0.13.0] - 2027-01-01

### Added

- **A meeting from draft minutes**: *Meetings → Import a draft* reads a file of draft minutes that AI Workflow Toolkit has
  saved. Editors see the topics, decisions and action items first, correct them or leave some out, set the date if the file
  has none, and get a planned meeting. Names are only texts: the page proposes a person with exactly the same name, and
  nobody is connected without your choice. A draft becomes a meeting only once. No message is sent to anyone. The file is
  described in [docs/minutes-draft.md](docs/minutes-draft.md).
- The suite's export and import keep which draft a meeting was made from. Older files are read as before.

### Fixed

- `npm run seed -- --lang fi` gives the Finnish sample data again: npm took the option for itself.

## [0.12.0] - 2027-01-01

### Added

- **The project of a meeting**: with `SUITE_PROJECTS_URL` and single sign-on, editors choose the project in Project
  Management that a meeting is about. The meeting shows its name with a link, also in the exported minutes, and the search
  of the meetings finds it.
- **The customer of a meeting**: with `SUITE_DIRECTORY_URL` and single sign-on, editors choose the customer from
  Customer Management, Quotation Calculator or another app with a customer directory. Several addresses are separated by
  commas, and an app that does not answer does not hide the others.
- `GET /api/suite/customer-records` gives the meetings of a customer to Customer Management, also those that refer to the
  same customer in another app.
- The suite's export and import keep the project and the customer. Older files are read as before.
- Customer Management, Project Management and Invoicing have their Finnish names in Finnish.

### Security

- The library that finds the files of the web pages (glob 15.0.20) is updated to a version without a known fault.

## [0.11.0] - 2026-12-26

### Added

- **Isolated mode** (`ISOLATED_MODE=true`) for an installation without internet or one that is kept apart from every
  other system: the app makes no connections to other servers, whatever the other settings say. Single sign-on and the
  suite features (also tasks in other apps, room bookings and agenda topics from other apps) are off, people sign in
  with passwords, and administrators see a badge on every page and a notice under *Settings*. When everyone has used
  single sign-on, the setup page gives an administrator a password with a code from the server's log.
- In the example data that Business Suite adds, the agenda topic from Contract Reminder can link to the example
  contract there. The suite gives the address.
- Today on the Business Suite dashboard can tell your own meetings and action items from those of others.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this app stayed signed
  in, also for the next person at a shared computer. Those who run single sign-on without the suite set the back-channel
  logout address at their provider. It works for sign-ins made after the update.

### Changed

- In Finnish, this app and the others of Business Suite are called by their Finnish names everywhere, as here
  *Kokousmuistio*. Earlier the names were partly in English.
- In the lists of other apps, the names of Staff Manager and Timesheet no longer have *JSP-* in front of them.
- The link back to Business Suite is always in the header and says **Business Suite**, also on a phone, where it was
  only in the menu. The other texts of the app call the suite by the same name.

### Fixed

- The app follows the language chosen in Business Suite. It opened in its own older language. The language you
  choose here now also holds on the dashboard and in the other apps.
- Today on the Business Suite dashboard gets the same overdue action items and the same coming meetings that this
  app counts. It had only your own, although the numbers beside it were everyone's. Overdue action items are now marked as
  overdue and not only as due. Calendar subscriptions have the same items as before.
- On small screens the ends of the rows on the *Users* and *Meetings* pages, such as the buttons, could be outside the
  screen, and the page could scroll sideways. Everything now fits, or the table scrolls by itself.
- On the narrowest phones the date and the time of a new meeting were on top of each other.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## [0.10.3] - 2026-12-26

### Changed

- The example data that JSP-IT Business Suite adds is now that of the example company the suite's apps share: the
  meetings are in the same rooms as in Office Booking, and the customer project is the club room renovation that
  Quotation Calculator and Contract Reminder also have.

### Fixed

- A new action item sent as a task could be linked to the old, perhaps already completed task of a deleted action item,
  because the database gives a deleted number again. The same could happen to a meeting's room booking. Every action
  item and meeting now has an identifier of its own in what is sent. Those sent earlier keep theirs, so sending them
  again still gives the same task.

## [0.10.2] - 2026-12-25

### Changed

- The new apps of JSP-IT Business Suite are shown by their names, JSP-StaffManager and JSP-Timesheet, and not by their
  ids.
- Updated fastify to 5.12.10 (the server), lucide-react to 1.92.0 (the icons) and react-router to 8.5.4, and the development
  and test tools (Vite, ESLint, jsdom, Playwright, Testing Library, type packages).

## [0.10.1] - 2026-12-14

### Fixed

- The English sample data is now English throughout: the management team's monthly meeting and its template,
  agenda, notes, decision and action items were in Finnish in both languages. The Finnish sample data is unchanged,
  and both are still the same data with the same dates, people and states. The README screenshots that showed the
  Finnish meeting with the English sample data are retaken.

## [0.10.0] - 2026-12-14

### Added

- Finnish sample data: `seed-cli --lang fi` (or `SEED_LANG=fi`; `npm run seed -- --lang fi` from source) loads the
  same templates, meetings, agenda items, decisions and action items as the English sample data, with the same
  dates, people and states, in Finnish, and gives the sample accounts the Finnish interface. Without the option the
  sample data stays English.
- Finnish versions of the screenshots in `docs/screenshots/fi/`, taken by the screenshot script from an instance
  with the Finnish sample data.

### Changed

- The README's Finnish screenshots (dark theme) show the Finnish sample data instead of the English one.

### Fixed

- The other apps of JSP-IT Business Suite are named by their English product names in every language, as in the
  suite and the other apps: in Finnish the "Lähetä tehtäväksi" dialog no longer named Employee Onboarding
  "Perehdytys" (the name the app answered with in Finnish). The same applies to where an action item was sent, the
  sources of agenda topics and the suite notifications about tasks done in other apps, also for names stored by
  earlier versions.

## [0.9.0] - 2026-12-13

### Added

- **Agenda topics from other apps**: with `SUITE_AGENDA_URLS` and single sign-on, editors open "Add from other apps"
  on a meeting's agenda and pick from the other JSP-IT Business Suite apps' upcoming items (contract deadlines,
  document renewals, loans, handover follow-ups and so on) from today to two weeks after the meeting, grouped by app
  with each item's date and detail. The picked items become topics at the end of the agenda with their title and a
  link "From <app>" to the item. Finnish and English, both themes meet WCAG AA.
- The server asks the other apps' `GET /api/suite/agenda` in parallel with the person's own access token (5 seconds
  each), checks every answer (contract 1, ids, times in the range, lengths, plain text) and keeps a link only when it
  is `http(s)` under that app's own address. An app that is down, refuses or has no agenda endpoint never hides the
  others; the picker names the apps it could not reach and asks the person to sign in again when needed. This app's
  own agenda is left out.
- A meeting has the same item at most once: a topic keeps the app and the item's id, the picker shows items already
  on the agenda as added, and adding is checked again on the server, which takes the title and link from the app's
  answer, never from the browser.
- `GET`/`POST /api/meetings/:id/agenda/suite-items` for the web client, `suiteAgenda` in `/api/auth/status` and
  `source` on agenda items. Duplicating a meeting copies the sources.
- The suite export and import keep a topic's source (`sourceApp`, `sourceAppName`, `sourceItemId`, `sourceUrl`, the
  link rewritten by `urlRewrites`). Documents from version 0.8.0 or earlier import as before.
- The demo data has one topic from Contract Reminder, without a link, so that it works without the other app.
- Database migration 007 adds the source columns to agenda items.

## [0.8.0] - 2026-12-13

### Added

- `GET /api/suite/notifications?since=` for the JSP-IT Business Suite dashboard's bell and notification panel: the
  person's own open action items due within 3 days (`action_item_due`, warning) and late (`action_item_overdue`,
  danger, from the day after the due date), and, for editors and administrators with `SUITE_TASK_URLS`, tasks they
  sent to another app that were done there (`sent_task_done`, not for their own action items). Stable ids, a later
  time when a due date moves, at most 100 items newest first, labels and titles in Finnish and English, `kinds` per
  role. Authenticated like the summary; 400 for a `since` that is not an RFC 3339 time.
- **Suite bar**: with `SUITE_URL` and single sign-on, a bell next to the link back to the dashboard (in the top bar on
  small screens) shows the person's unread notifications in the suite and opens the dashboard's notification panel,
  and the suite administrators' messages appear as banners at the top of the page, with the severity in words, "Read
  more" and "Dismiss". A polite live region tells when the count grows. Both themes meet WCAG AA.
- `GET /api/suite-bar` and `POST /api/suite-bar/messages/:id/dismiss` for the web client (session cookie, CSRF header
  for the dismissal); `suiteBar` in `/api/auth/status`. The server asks the dashboard with the person's own access
  token, waits at most 3 seconds, keeps the answer for a minute per session, checks it (counts, lengths, `http(s)`
  links, the panel address only under `SUITE_URL`) and answers 204 when there is no bar; the page then shows only the
  link back to the dashboard, as before.
- `SUITE_INTERNAL_URL`: the dashboard's address for calls from the server (default `SUITE_URL`).

### Changed

- The person's provider tokens are now kept with a single sign-on session also when only `SUITE_URL` is set (they
  were kept with `SUITE_TASK_URLS` or `SUITE_BOOKING_URL`), encrypted as before and discarded at sign-out.
- Starting single sign-on and its callback (120 requests a minute), each suite endpoint (600 a minute) and the suite
  bar's routes (600 a minute) are rate-limited per client address with @fastify/rate-limit (MIT): 429 with
  `Retry-After` and the API's usual error body. Password sign-in keeps its own limiter of failed attempts.

## [0.7.0] - 2026-12-12

### Added

- **Book a meeting room**: with `SUITE_BOOKING_URL` and single sign-on, editors book a room from Office Booking for
  the meeting's time (widened to Office Booking's 15-minute steps), choosing from the rooms with whether each is
  free and why not. The booking is the person's own in Office Booking, made with their own access token under its
  rules. The meeting shows the room in its header and details with a link to the booking, and Office Booking links
  back to the meeting.
- The room booking follows the meeting: a new date, time or title changes it, and cancelling the meeting, removing
  its time or deleting it cancels it. When Office Booking cannot be reached or refuses, the meeting keeps its change
  and the booking shows that it is out of step, with the reason and Try again. Repeated requests never book twice.
- **Status of sent tasks**: an action item sent as a task shows the task's status in the other app (not done yet,
  done with the date, cancelled) next to its link, from the app's `GET /api/suite/tasks?ids=`. When the task is
  done there, the action item becomes done too, once. Editors' pages ask at most once a minute per task, and only
  until it is done or cancelled.
- `GET`/`POST /api/meetings/:id/room-booking...` and `POST /api/suite-tasks/status` for the web client; `suiteBooking`
  in `/api/auth/status`; `roomBooking` on a meeting and `status` and `doneAt` on its sent tasks.
- The suite export and import keep the room bookings (`meetingBookings`, with `bookingUrl` rewritten by `urlRewrites`)
  and the status of sent tasks. Documents from version 0.6.0 import as before.

## [0.6.0] - 2026-12-08

### Added

- `GET /api/suite/export`: everything of the organization's own as one JSON document for moving it to another
  JSP-IT Business Suite installation: templates, meetings with their agenda, participants, decisions and action
  items, the action items sent as tasks to other apps, the organization name and the users they refer to
  (administrators). Records keep their ids; demo data, passwords, sessions, provider tokens and single sign-on
  subjects are never exported.
- `GET /api/suite/import` tells whether the app can take an import, and `POST /api/suite/import` loads an export
  document into an app without records of its own, all or nothing (administrators). Users are matched by email
  address or created without a password; demo data is removed first; the stored addresses of tasks in other suite
  apps are rewritten with `urlRewrites`.

## [0.5.0] - 2026-12-08

The suite is now called JSP-IT Business Suite (it was JSP Business Suite).

### Added

- **Send as a task**: with `SUITE_TASK_URLS` and single sign-on, editors send an action item as a task to another
  JSP-IT Business Suite app, such as a new one-off checklist in Business Checklists or an onboarding plan in
  Employee Onboarding. The task gets the action item's title (shortened to 160 characters, the full text in its
  details), deadline, the responsible person's email and a link back to the meeting. The action item shows "Sent to
  <app>" with a link to the task, on the meeting and in the action item list. Sending again to the same app gives
  the same task (`Idempotency-Key: meeting-minutes:action:<id>:<app>`); the action item's own status stays
  independent.
- `GET /api/suite-tasks/targets` and `POST /api/actions/:id/suite-task` for the web client; `suiteTasks` in
  `/api/auth/status`.
- The app calls the other apps with the person's own access token: at single sign-on it keeps the access token,
  refresh token and expiry with the session, encrypted with a key derived from the session cookie, and refreshes
  the access token at the provider when it expires within 30 seconds, once per session at a time. A session without
  tokens or with a failed refresh gets a "sign in again" link. Calls have a 5-second time limit, run in parallel,
  and one app failing never hides the others.

### Changed

- The database gets a column for the session's encrypted provider tokens and a table for the action items sent as
  tasks (migration 4, applied automatically). Sessions from before this version need to sign in again to send tasks.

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

[Unreleased]: https://github.com/JSP-IT/meeting-minutes/compare/v0.13.1...HEAD
[0.13.1]: https://github.com/JSP-IT/meeting-minutes/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.10.3...v0.11.0
[0.10.3]: https://github.com/JSP-IT/meeting-minutes/compare/v0.10.2...v0.10.3
[0.10.2]: https://github.com/JSP-IT/meeting-minutes/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/JSP-IT/meeting-minutes/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/JSP-IT/meeting-minutes/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/JSP-IT/meeting-minutes/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JSP-IT/meeting-minutes/releases/tag/v0.1.0
