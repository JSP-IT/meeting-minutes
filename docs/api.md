# API reference

All endpoints are under `/api` and use JSON. Except for `/api/health`, `/api/auth/status`, `/api/auth/setup` and
`/api/auth/login`, they require a signed-in session (cookie `mm_session`).

Every `POST`, `PUT`, `PATCH` and `DELETE` request must send the header `X-Requested-With: meeting-minutes`;
otherwise the server answers `403` with `{"error":"csrf"}`. The Business Suite endpoints under `/api/suite/`
are the exception: they take only a bearer access token, never the session cookie.

Errors have the form `{"error": "<code>", "message": "<text>"}`. Validation errors (`400`) also include
`issues: [{ "path": "field.name", "message": "…" }]`.

Roles: **V** viewer, **E** editor, **A** administrator. Editors can do everything viewers can, and administrators
everything editors can.

## Authentication

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/health` | – | `{"status":"ok"}` |
| GET | `/api/auth/status` | – | `{ setupRequired, user, organizationName, localLogin, sso, suiteUrl, suiteTasks, suiteBooking, suiteAgenda, suiteBar, canChangePassword }`. `suiteTasks` is `true` when action items can be sent as tasks to other apps (see [Action items as tasks](#action-items-as-tasks-in-other-apps)), `suiteBooking` when meeting rooms can be booked from Office Booking (see [Meeting rooms](#meeting-rooms-from-office-booking)), `suiteAgenda` when agenda topics can be taken from other apps (see [Agenda topics](#agenda-topics-from-other-apps)), `suiteBar` when the suite bar may be shown (see [Suite bar](#suite-bar)). `sso` is `{ providerName }` when single sign-on is on, otherwise `null`. With single sign-on only (`AUTH_LOCAL_LOGIN=false`) also `ssoAuto` and `signedOut`: `ssoAuto` is `true` when nobody is signed in and the sign-in page should go straight to `/auth/oidc/login`; the response then sets the 60-second cookie `mm_sso_auto`, and while it lasts `ssoAuto` is `false` (loop guard). `signedOut` is `true` after sign-out (cookie `mm_signed_out`, 10 minutes, cleared at the next signed-in status), and then `ssoAuto` is `false`. `setupCode` is `true` when setup asks for a code from the server's log, and `isolated` is `true` for administrators in isolated mode; otherwise they are left out. |
| POST | `/api/auth/setup` | – | First administrator: `{ name, email, password, organizationName?, locale? }`. Only while no users exist. `404` with `AUTH_LOCAL_LOGIN=false`. In isolated mode, when there are users but no administrator has a password, it needs `code` from the server's log (`400` with `wrong_setup_code` otherwise); if the email address is an existing user's, that user gets the password. |
| POST | `/api/auth/login` | – | `{ email, password }`. Sets the session cookie. `401` on bad credentials, `429` when rate-limited. `404` with `AUTH_LOCAL_LOGIN=false`. |
| POST | `/api/auth/logout` | – | Ends the session. For a single sign-on session the response has `logoutUrl`, the provider's sign-out address, where the client goes next. With single sign-on only it sets the `mm_signed_out` cookie, so the sign-in page shows a notice instead of going to the provider again. |
| GET | `/api/me` | V | Current user. |
| PATCH | `/api/me` | V | `{ name?, locale?, fromSuite? }`. `locale` is `en` or `fi`; with a [suite bar](#suite-bar) a new one is also told to the dashboard, unless `fromSuite` is `true` (the page got it from the bar). |
| POST | `/api/me/password` | V | `{ currentPassword, newPassword }`. Signs out other sessions. `404` for users without a password and with `AUTH_LOCAL_LOGIN=false`. |

## Single sign-on

These are outside `/api` and available when `OIDC_ISSUER` is set (otherwise `404`). The first two are browser navigations.

| Method | Path | Description |
|---|---|---|
| GET | `/auth/oidc/login?next=<path>&lang=<fi or en>` | Starts sign-in at the provider (authorization code flow with PKCE). `next` is a local path to return to. `lang`, optional, is the language chosen in the suite: it goes to the provider as `ui_locales` and is saved for the person before the first page. Another value is ignored. |
| GET | `/auth/oidc/callback` | The provider returns here (`PUBLIC_URL/auth/oidc/callback`). Starts a session and redirects to `next`, or shows why sign-in failed (`400`, `403` or `503`). |
| POST | `/auth/oidc/backchannel-logout` | The provider tells that a session has ended there (OpenID Connect Back-Channel Logout 1.0): a form with `logout_token`. Ends the app's sessions of the token's `sid`, or without it all the single sign-on sessions of its `sub`. `200` with an empty body, also when there were none; `400` with `error: "invalid_request"` for a token that is not valid; `503` with `error: "unavailable"` when the provider's keys cannot be read. |

The first two are rate-limited to 120 requests a minute per client address, the last one to 6,000 (every sign-out comes
from the provider's address), and each `/api/suite/` endpoint to 600; too many requests get `429` with
`error: "rate_limited"` and `Retry-After`.

## Business Suite summary

`GET /api/suite/summary` gives the [Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard the
person's numbers (integration contract version 1). It needs single sign-on (`404` otherwise) and a bearer access
token of the provider whose audience includes the app's client; it uses no session cookie or CSRF header. The
role comes from the token. `Accept-Language` chooses Finnish or English labels.

```
GET /api/suite/summary
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "items": [
    { "id": "upcoming_meetings", "label": "Meetings in the next 7 days", "value": 3, "tone": "neutral", "url": "https://meetings.example.com/meetings?status=planned&from=2026-12-06&to=2026-12-13" },
    { "id": "my_open_actions", "label": "My open action items", "value": 4, "tone": "neutral", "url": "https://meetings.example.com/actions?mine=1" },
    { "id": "my_overdue_actions", "label": "My overdue action items", "value": 1, "tone": "warning", "url": "https://meetings.example.com/actions?status=overdue&mine=1" },
    { "id": "overdue_actions", "label": "Overdue action items", "value": 2, "tone": "danger", "url": "https://meetings.example.com/actions?status=overdue" }
  ]
}
```

`upcoming_meetings` counts planned, non-archived meetings from today to 7 days ahead. Open action items are those
not done; `my_overdue_actions` and `overdue_actions` are `neutral` when zero. Errors: `401` with
`WWW-Authenticate: Bearer` for a missing or invalid token, `403` for a person without a role in the app or a
disabled user, `503` when the provider cannot be reached.

## Business Suite feed

`GET /api/suite/feed` gives the suite dashboard's "Today" feed the person's meetings and action items for a day. It
is authenticated like the summary above, with the same errors. `date` (`YYYY-MM-DD`) and `tz` (an IANA time zone
such as `Europe/Helsinki`) choose the day; without them it is today in the server's time zone (`TZ`). An invalid
`date` or `tz` gives `400` with `error: "validation"`.

```
GET /api/suite/feed?date=2026-12-07&tz=Europe/Helsinki
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "date": "2026-12-07",
  "items": [
    { "id": "action:31:due", "kind": "agenda", "time": "2026-12-07T00:00:00+02:00", "allDay": true, "title": "Action item due: Send the offer", "detail": "Meeting: Sales meeting", "tone": "warning", "url": "https://meetings.example.com/meetings/11?tab=actions", "mine": true },
    { "id": "action:28:done", "kind": "activity", "time": "2026-12-07T09:12:40+02:00", "allDay": false, "title": "Action item done: Book the room", "detail": "Meeting: Weekly team meeting", "tone": "good", "url": "https://meetings.example.com/meetings/12?tab=actions", "mine": false },
    { "id": "meeting:12", "kind": "agenda", "time": "2026-12-07T10:00:00+02:00", "end": "2026-12-07T11:00:00+02:00", "allDay": false, "title": "Weekly team meeting", "detail": "Meeting room 2", "tone": "neutral", "url": "https://meetings.example.com/meetings/12", "mine": true }
  ]
}
```

- `agenda`: the planned meetings of the day, and those already held that the person takes part in (a participant linked
  to the person's user or with their email address); not archived or cancelled ones, `neutral`. Meeting times are read in the server's time zone and given
  in `tz`; `end` comes from the end time. A meeting without a start time is `allDay` on its date. Also
  everyone's action items that are not done and are due on the date (`allDay`), the person's own first: `warning`, or
  `danger` and a title that says so when the date has passed.
- `activity` (`good`): action items marked done during the day, up to now, that are the person's own or come from
  a meeting the person takes part in (not of an archived meeting, like the action item list).
- `mine` is `true` for a meeting the person takes part in and for an action item whose responsible person is their user,
  otherwise `false`. A name that was only typed does not make it theirs.
- At most 50 items, sorted by `time`. Titles are cut to 160 characters.

## Business Suite agenda

`GET /api/suite/agenda` gives the suite the person's agenda over a range of days, for its calendar views. It is
authenticated like the summary, with the same errors, and every role may use it. `from` and `to` (`YYYY-MM-DD`,
both required, `to` not before `from`, at most 92 days including both) choose the days and `tz` (optional, default
the server's time zone) the time zone that defines them. Anything else gives `400` with `error: "validation"`.

```
GET /api/suite/agenda?from=2026-12-07&to=2026-12-13&tz=Europe/Helsinki
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "from": "2026-12-07",
  "to": "2026-12-13",
  "items": [
    { "id": "meeting:12", "kind": "agenda", "time": "2026-12-07T10:00:00+02:00", "end": "2026-12-07T11:00:00+02:00", "allDay": false, "title": "Weekly team meeting", "detail": "Meeting room 2", "tone": "neutral", "url": "https://meetings.example.com/meetings/12", "mine": true },
    { "id": "action:31:due", "kind": "agenda", "time": "2026-12-09T00:00:00+02:00", "allDay": true, "title": "Action item due: Send the offer", "detail": "Meeting: Sales meeting", "tone": "warning", "url": "https://meetings.example.com/meetings/11?tab=actions", "mine": true }
  ]
}
```

The items are as the feed's `agenda` items (see above) of every day in the range, with the same fields and ids, so the
same meeting or action item has the same id in both. Meetings happen once; nothing repeats.

- `scope` (optional) chooses whose items. Without it there are the meetings the person takes part in and their own action
  items, for a personal calendar. `scope=all`, which the dashboard's Today uses, gives the same as the feed: also the
  planned meetings and the action items of others, which every user sees in the app. Any other value is ignored.
- With `scope=all` the action items before today are as many as the summary's `overdue_actions`, those that are `mine` as
  many as `my_overdue_actions`, and the planned meetings from today to 7 days ahead as many as `upcoming_meetings`, as long
  as the range covers them.
- An open action item stays on its due date with the tone `danger` until it is done. With `scope=all` its title says that
  it is overdue; without it the title stays the same, as calendars keep it.
- At most 500 items, sorted by `time` and then `id`: the first ones, or with `scope=all` the ones nearest to now.

## Business Suite notifications

`GET /api/suite/notifications` gives the suite dashboard's bell and notification panel what the person must do or
know in this app. It is authenticated like the summary, with the same errors, and every role may use it. `since`
(optional, an RFC 3339 time with an offset, default 30 days back) is the oldest time wanted; anything else gives
`400` with `error: "validation"`. The app does not keep what the person has read: the dashboard does.

```
GET /api/suite/notifications?since=2026-11-12T08:00:00Z
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "kinds": [
    { "id": "action_item_due", "label": "Your action items due within 3 days" },
    { "id": "action_item_overdue", "label": "Your overdue action items" },
    { "id": "sent_task_done", "label": "Tasks you sent that were done in another app" }
  ],
  "items": [
    { "id": "action_item_due:31", "kind": "action_item_due", "severity": "warning", "title": "Action item due 9 Dec 2026: Send the offer", "detail": "Meeting: Sales meeting", "time": "2026-12-06T00:00:00+02:00", "url": "https://meetings.example.com/meetings/11?tab=actions" },
    { "id": "sent_task_done:28:business-checklists", "kind": "sent_task_done", "severity": "info", "title": "Task done in Business Checklists: Order the inventory list", "detail": "Meeting: Weekly team meeting", "time": "2026-12-05T14:20:00+02:00", "url": "https://meetings.example.com/meetings/12?tab=actions" },
    { "id": "action_item_overdue:25", "kind": "action_item_overdue", "severity": "danger", "title": "Action item overdue since 1 Dec 2026: Call the bank", "detail": "Meeting: Weekly team meeting", "time": "2026-12-02T00:00:00+02:00", "url": "https://meetings.example.com/meetings/12?tab=actions" }
  ]
}
```

- `action_item_due` (`warning`): the person's own action item that is not done and is due within 3 days. `time` is
  the start of the day it became due soon (3 days before the due date, or the day it was made if that is later) in
  the server's time zone (`TZ`).
- `action_item_overdue` (`danger`): the person's own action item that is not done and is past its due date. `time`
  is the start of the day after the due date, so it is a new notification, with its own `id`, after the "due soon"
  one. A due date moved later gives either kind a later `time`, which makes it new again in the dashboard.
- `sent_task_done` (`info`): a task the person sent from an action item to another app (see
  [Action items as tasks](#action-items-as-tasks-in-other-apps)) is done there, at the time that app gave. Not for an
  action item that is the person's own (then the person did it). Only for editors and administrators, and only with
  `SUITE_TASK_URLS`; it is then also in `kinds`.
- `kinds` lists every kind the app can send to the person. Items are newest first, at most 100, never before `since`
  or in the future.

## Suite bar

With `SUITE_URL` and single sign-on, the web client shows the suite's notification bell and the administrators'
messages. It asks these routes with the session cookie; the server asks the dashboard
(`SUITE_INTERNAL_URL`, else `SUITE_URL`) with the person's own access token, which never reaches the browser.
`/api/auth/status` has `suiteBar: true` when the bar may be shown.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/suite-bar` | V | `{ unread, unreadText, complete, panelUrl, messages: [{ id, severity, text, link }], language? }`, checked and cleaned from the dashboard's answer: `unread` a whole number, `unreadText` at most 40 characters, `panelUrl` only under `SUITE_URL` (else `SUITE_URL/notifications`), at most 10 messages with `severity` `info` or `warning`, `text` 1 to 500 characters and `link` an `http(s)` address or `null`. `language` is `fi` or `en`, and missing when the person has not chosen one in the suite. `204` when there is no bar: no `SUITE_URL` or single sign-on, no token in the session (a password session or one from before 0.8.0, or a failed refresh), or the dashboard refused, did not answer within 3 seconds or answered something else. The answer is kept for a minute per session. `Cache-Control: no-store`. |
| POST | `/api/suite-bar/messages/:id/dismiss` | V | Dismisses the message at the dashboard (and so in every app) and forgets the kept answer. Always `204`, also when the dashboard cannot be reached. |

Both routes are rate-limited (600 requests a minute per client address and route).

## Business Suite demo data

The suite's administrators can fill the app with an example company's data and remove it again without touching
real data. Authenticated like the summary; `GET` is open to every role, the others need the `admin` role
in the token (`403` otherwise). All of them answer with the state after the request:

```json
{ "contract": 1, "app": "meeting-minutes", "demo": { "present": true, "items": 187 } }
```

`items` is the number of demo rows in the database (users, templates and their agenda, meetings with their
participants, agenda, decisions and action items, and a filled-in organization name), `0` without demo data.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/suite/demo` | V | Whether demo data is there. |
| POST | `/api/suite/demo?tz=<IANA zone>` | A | Adds the demo data, replacing any that is there, in the language of `Accept-Language`. Dates are relative to today in `tz` (default: the server's time zone); an invalid `tz` gives `400`. |
| PUT | `/api/suite/demo/links` | A | Gives the demo data links to the demo records of other apps: `{ "links": { "contract-maintenance": "https://contracts.example.com/contracts/12" } }`. |
| DELETE | `/api/suite/demo` | A | Removes every demo row and nothing else. |

Only the suite knows the other apps' addresses, so it sends the links after adding the demo data. This app knows the key
`contract-maintenance`, the agenda topic from Contract Reminder, and ignores others. Only demo rows change, and
repeating the request is harmless. A body of another shape, more than 100 links, or an address that is not an absolute
`http` or `https` address of at most 2000 characters gives `400`. A topic keeps an address of at most 500 characters; a
longer one is not used.

The demo is "Example Ltd" (in Finnish "Esimerkki Oy"): five disabled demo users with `@demo.invalid` addresses, three
meeting templates, 16 meetings from three months ago to two months ahead (held ones with minutes, decisions and
action items, one cancelled, one archived, planned ones with agendas) and 21 action items, some overdue, some due
today and some done earlier today. The administrator who adds it is a participant and has action items of their
own, so the suite's summary, feed and agenda have something to show for them.

- Every row the demo adds has `demo = 1` in its table, and only those rows are removed. A real meeting made from a
  demo template keeps its agenda and loses the link to the template; a real participant entry or action item that
  names a demo user keeps the name and loses the link to the user; items someone added inside a demo meeting go with
  it, as when a meeting is deleted.
- Demo users have no single sign-on subject and no password and are disabled. They cannot sign in with a password,
  even if enabled later, and single sign-on never links a person to them.
- An empty organization name is set to the example company's and emptied again when the demo is removed, unless
  someone has changed it in the meantime.
- Demo data never triggers a notification: the app sends no email, reminders or webhooks at all.

## Business Suite export and import

The suite moves an organization's data from one installation to another (for example from a hosted suite to its own
server) with these endpoints: its dashboard gathers every app's export into one package and later feeds it to the
apps of an empty installation. They are authenticated like the summary, with the same errors (`401`, `403` for no
role or a deactivated user, `404` without single sign-on), and need the `admin` role in the token (`403`
otherwise).

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/suite/export` | A | The whole export document, `application/json`. |
| GET | `/api/suite/import` | A | Whether the app can take an import. |
| POST | `/api/suite/import` | A | Loads an export document into the empty app. Body up to 64 MB; the token is checked before the body is read. |

### Export document

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "format": "meeting-minutes-suite-export",
  "formatVersion": 1,
  "appVersion": "0.13.0",
  "exportedAt": "2026-12-08T10:15:00.000Z",
  "users": [
    { "ref": "u1", "email": "maija@example.com", "name": "Maija Virtanen", "active": true, "prefs": { "locale": "fi" } }
  ],
  "data": {
    "settings": { "organizationName": "Example Ltd" },
    "templates": [], "templateAgendaItems": [], "meetings": [], "participants": [], "agendaItems": [],
    "decisions": [], "actionItems": [], "actionItemTasks": [], "meetingBookings": []
  },
  "counts": { "templates": 3, "meetings": 42, "decisions": 57, "actionItems": 88 }
}
```

- `users` lists every user of the app except demo users, sorted by email address (in lower case, the identity
  across installations); `ref` (`u1`, `u2`, ...) follows that order. `active` is `false` for a deactivated user and
  `prefs` holds the user's language. Roles, passwords, sessions, provider tokens and single sign-on subjects are
  never exported: the role comes from single sign-on.
- `data` has the organization name and one array per table with the records' own ids, sorted by `id`
  (`actionItemTasks` by action item and app, `meetingBookings` by meeting). Fields are the table's columns in camelCase; a user is given by `ref`
  (or `null`), and the names and email addresses kept with the minutes (`assigneeName`, a participant's `name` and
  `email`) stay as they are:

| Array | Fields |
|---|---|
| `templates` | `id`, `name`, `description`, `defaultTitle`, `defaultLocation`, `durationMinutes`, `createdAt`, `updatedAt` |
| `templateAgendaItems` | `id`, `templateId`, `position`, `title`, `durationMinutes` |
| `meetings` | `id`, `title`, `meetingDate`, `startTime`, `endTime`, `location`, `description`, `notes`, `status`, `archivedAt`, `templateId`, `createdBy`, `createdAt`, `updatedAt`, `projectApp`, `projectId`, `projectName`, `projectUrl`, `customerApp`, `customerId`, `customerName`, `customerBusinessId`, `customerUrl`, `sourceApp`, `sourceId`: the project and customer fields are `""` when there is none (see [The project and the customer of a meeting](#the-project-and-the-customer-of-a-meeting)); a document from version 0.11.0 or earlier has none of them; the source is the application and the id of the [draft](#a-meeting-from-draft-minutes) the meeting was made from, `""` for other meetings, and older documents do not have it |
| `participants` | `id`, `meetingId`, `position`, `name`, `email`, `role`, `attendance`, `user` |
| `agendaItems` | `id`, `meetingId`, `position`, `title`, `presenter`, `durationMinutes`, `notes`, `sourceApp`, `sourceAppName`, `sourceItemId`, `sourceUrl`: the source fields are `""` for a topic not taken from another app (see [Agenda topics](#agenda-topics-from-other-apps)); a document from version 0.8.0 or earlier has none of them |
| `decisions` | `id`, `meetingId`, `agendaItemId`, `position`, `text`, `createdAt` |
| `actionItems` | `id`, `meetingId`, `agendaItemId`, `title`, `description`, `assigneeName`, `assignee`, `dueDate`, `status`, `completedAt`, `createdAt`, `updatedAt` |
| `actionItemTasks` | `actionItemId`, `app`, `appName`, `taskId`, `taskUrl`, `sentAt`, `sentBy`, `taskStatus`, `taskDoneAt`: the action items sent as tasks to other apps of the suite and their status there (documents from version 0.6.0 or earlier have no status) |
| `meetingBookings` | `meetingId`, `bookingId`, `bookingUrl`, `resourceId`, `resourceName`, `resourceLocation`, `startAt`, `endAt`, `status`, `attempt`, `sync`, `syncError`, `syncMessage`, `bookedAt`, `bookedBy`: the meeting rooms booked from Office Booking (see below); a document without it (from version 0.6.0 or earlier) imports as none |

- Demo data is never exported. Real records are exported as `DELETE /api/suite/demo` would leave them: a reference
  to a demo record is `null` (a meeting made from a demo template, an action item of a demo user), and what removing
  the demo would delete with it (an action item added to a demo meeting) is left out. An organization name the demo
  filled in is `""`.
- The same database gives the same document apart from `exportedAt`. `counts` are the numbers of exported records
  of the main kinds.

### Import status

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "empty": true,
  "blocking": {},
  "demo": false,
  "accepts": [{ "format": "meeting-minutes-suite-export", "formatVersions": [1] }],
  "importedFrom": null
}
```

`empty` is `true` when the app has no templates, meetings, decisions or action items of its own; users, the
organization name and demo data do not count. `blocking` gives the counts of the own records that make it
non-empty. `demo` tells whether demo data is there, and `importedFrom` is the `exportId` of the last successful
import.

### Import

```json
{
  "contract": 1,
  "exportId": "5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e11",
  "document": { "...": "the export document" },
  "urlRewrites": [{ "from": "https://checklists.old.example", "to": "https://checklists.new.example" }]
}
```

- The whole document is checked before anything is written, and the import is one transaction: on any error
  nothing changes.
- `400 { "error": "unsupported_format" }`: `format` is not `meeting-minutes-suite-export` or `formatVersion` is
  newer than the app knows. `400 { "error": "invalid_document", "detail": "..." }`: wrong types, values the app
  would refuse, duplicate ids, references to records or users that are not in the document, a decision or action
  item under another meeting's agenda item, or an invalid `exportId` or `urlRewrites`.
  `409 { "error": "not_empty", "blocking": { ... } }`: the app has records of its own.
- Demo data does not block: the import removes it first, as `DELETE /api/suite/demo` does.
- Users are matched by email address without regard to case (for example the administrator who runs the import).
  Others are created with the exported name, language and active state, the `viewer` role, no password and no
  single sign-on subject; their first single sign-on links them by their verified email address and gives them their
  role.
- Records keep their ids; new records get ids after them. The organization name is replaced by the imported one.
- `urlRewrites` change the start of the stored addresses of other apps: the task addresses (`taskUrl`) of action
  items sent to other apps, the room booking addresses (`bookingUrl`), the links of agenda topics (`sourceUrl`) and those of
  the meetings' projects and customers (`projectUrl`, `customerUrl`). A leading `from` is replaced with `to`, the
  longest `from` first. Other text, such as links in the minutes, is left alone.
- The import sends nothing: the app has no email, reminders or webhooks, and it does not send action items or room
  bookings to other apps again.

Response `200`:

```json
{
  "contract": 1,
  "app": "meeting-minutes",
  "imported": { "templates": 3, "meetings": 42, "decisions": 57, "actionItems": 88 },
  "users": { "matched": 1, "created": 6 }
}
```

## Meetings

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/dashboard` | V | Upcoming meetings, action statistics, overdue and own action items, recent decisions. |
| GET | `/api/meetings` | V | Query: `q`, `status` (`any`/`planned`/`held`/`cancelled`), `from`, `to` (YYYY-MM-DD), `archived` (`exclude`/`include`/`only`), `page`, `pageSize` (≤ 100). Returns `{ items, total }`. |
| POST | `/api/meetings` | E | `{ title, meetingDate, startTime?, endTime?, location?, description?, notes?, status?, templateId? }`. A template copies its agenda. |
| GET | `/api/meetings/:id` | V | Meeting with `agenda`, `participants`, `decisions`, `actions`, `roomBooking` (see "Meeting rooms from Office Booking"), and `project` and `customer` (see "The project and the customer of a meeting"). |
| PUT | `/api/meetings/:id` | E | Same fields as create (without `templateId`). A room booking follows the change. |
| DELETE | `/api/meetings/:id` | A | Deletes the meeting and everything in it. `204`, or `200 { "roomBookingKept": { "url" } }` when its room booking could not be cancelled in Office Booking. |
| POST | `/api/meetings/:id/duplicate` | E | `{ meetingDate? }`. Copies details, project and customer, agenda and participants. |
| POST | `/api/meetings/:id/archive` | E | Archives. |
| POST | `/api/meetings/:id/unarchive` | E | Restores. |
| PUT | `/api/meetings/:id/agenda` | E | `{ items: [{ id?, title, presenter?, durationMinutes?, notes? }] }` |
| PUT | `/api/meetings/:id/participants` | E | `{ items: [{ id?, name, email?, role?, attendance?, userId? }] }` |
| PUT | `/api/meetings/:id/decisions` | E | `{ items: [{ id?, text, agendaItemId? }] }` |
| GET | `/api/meetings/:id/export.pdf` | V | Query `lang=en\|fi` (default: the user's language). |
| GET | `/api/meetings/:id/export.md` | V | Same. |

The list endpoints for agenda items, participants and decisions replace the whole list in the given order:
items with an `id` are updated, items without are added, and missing ones are deleted.

`attendance` is one of `invited`, `present`, `absent`, `excused`.

### A meeting from draft minutes

Reads the [file of draft minutes](minutes-draft.md) that AI Workflow Toolkit saves. No setting is needed, and the routes work
in isolated mode.

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/minutes-draft/preview` | E | `{ file, lang? }`, where `file` is the content of the file as JSON and `lang` (`en` or `fi`, default the user's) the language of the refusals. Saves nothing. Returns `{ draft, imported }`. |
| POST | `/api/minutes-draft/import` | E | `{ file, lang?, meeting }`. Makes one planned meeting of `meeting`, all or nothing. `201` with the meeting, as `GET /api/meetings/:id` gives it. |

`draft` has `title`, `date` (or `null`), `summary`, `participants` (names), `topics` (`{ title, notes }`), `decisions` (texts) and
`actions` (`{ title, assignee, dueOn }`) from the file. `imported` is `{ id, title, meetingDate }` of the meeting that was made of the
same draft earlier, or `null`.

`meeting` is what the person has left of the draft, with the same limits as the file:

```json
{
  "title": "Production meeting",
  "meetingDate": "2027-01-14",
  "summary": "The new packing line was taken into use.",
  "participants": [{ "name": "Aino Example", "userId": null }, { "name": "Mikko Example", "userId": 4 }],
  "topics": [{ "title": "New packing line", "notes": "It handled 1,200 parcels on the first day." }],
  "decisions": [{ "text": "The evening shift is decided next week." }],
  "actions": [{ "title": "Ask for the order numbers", "assigneeName": "Mikko Example", "assigneeUserId": 4, "dueDate": "2027-01-20" }]
}
```

A name is connected to a user only by `userId` or `assigneeUserId`, and the user's own name and email address are then used. The
same user is a participant only once.

| Status | `error` | When |
|---|---|---|
| `400` | `unsupported_format` | Another kind of file, or from another application |
| `400` | `unsupported_version` | The file's `version` is newer than this app knows |
| `400` | `invalid_file` | There is no valid `version` |
| `400` | `invalid_draft` | Something is wrong in the file; `message` tells what, in the language `lang` |
| `400` | `validation` | Something is wrong in `meeting`, with `issues` such as `meeting.topics.0.title` |
| `409` | `already_imported` | The draft is a meeting already (import only) |
| `409` | `conflict` | A chosen user does not exist or is disabled |
| `413` | `bad_request` | The file is larger than 1 MB, or the import larger than 4 MB |

## Action items

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/actions` | V | Query: `status` (`pending` default, `open`, `in_progress`, `done`, `overdue`, `all`), `assignee` (`any`/`me`), `q`, `meetingId`. |
| POST | `/api/meetings/:id/actions` | E | `{ title, description?, assigneeName?, assigneeUserId?, dueDate?, status?, agendaItemId? }` |
| PATCH | `/api/actions/:id` | E | Any subset of the fields above. Setting `status: "done"` records `completedAt`. |
| DELETE | `/api/actions/:id` | E | |

Each action item has a stored `status` (`open`, `in_progress`, `done`) and a computed `state`, which is
`overdue` when it is not done and its `dueDate` is before today in the server's time zone. `sentTasks` lists where
the action item was sent as a task (see below), `[]` if nowhere.

## Action items as tasks in other apps

With `SUITE_TASK_URLS` and single sign-on set, editors can send an action item as a task to the Business
Suite apps that take tasks, such as Business Checklists and Employee Onboarding. Without either setting these
routes answer `404` and `suiteTasks` in `/api/auth/status` is `false`.

The web client uses only the two routes below (session cookie and CSRF header, like every other route). The
server calls the other apps' `GET /api/suite/tasks/targets` and `POST /api/suite/tasks` with the person's own
access token from single sign-on, which it keeps, encrypted, with the session and refreshes when it expires within
30 seconds. The token never reaches the browser. Each call to another app has a time limit of 5 seconds; the apps
are asked in parallel, and one app failing never hides the others.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/suite-tasks/targets` | E | Where the person can send a task, per app. |
| POST | `/api/actions/:id/suite-task` | E | `{ app, target }`: sends the action item to the target `target` of the app `app` and records it. |

`GET /api/suite-tasks/targets`:

```json
{
  "signIn": false,
  "sources": [
    { "app": "business-checklists", "name": "Business Checklists", "state": "ok", "targets": [{ "id": "new", "title": "New one-off checklist", "detail": "" }] },
    { "app": null, "name": "Employee Onboarding", "state": "unavailable", "targets": [] }
  ]
}
```

- `signIn: true` means the person must sign in again (`/auth/oidc/login?next=<page>`) before tasks can be sent: the
  session has no tokens (password sign-in, or a session from before version 0.5.0), the refresh failed, or an app
  did not accept the token (`401`); that app is then left out of `sources`.
- `state` per app: `ok`; `forbidden` when the person has no role in the app (`403`); `unsupported` when that app's
  version has no task endpoint (`404`, `405`); `unavailable` for any other answer, a network error, a timeout or an
  answer of the wrong shape. The web client names only `unavailable` apps and leaves the others out, as well as
  apps that answer `ok` with no targets (the person may not add tasks there).
- `app` and `name` come from the app's answer (`null` and a name from the configured host name when it did not
  answer). The answers are checked: `contract` 1, an app id `^[a-z0-9-]{1,40}$`, at most 100 targets with ids
  `^[A-Za-z0-9_.:-]{1,80}$` and plain-text titles and details; other targets are left out.

`POST /api/actions/:id/suite-task` sends the app:

```json
{
  "target": "new",
  "title": "Order the year-end inventory list",
  "detail": "Agreed in the weekly meeting.",
  "due": "2026-12-15",
  "assignee": "maija.virtanen@example.com",
  "source": { "app": "meeting-minutes", "title": "Weekly meeting 7.12.2026", "url": "https://meetings.example.com/meetings/12" }
}
```

with `Idempotency-Key: meeting-minutes:action:<action item id>-<random part>:<app>`, `Authorization: Bearer <the
person's access token>` and `Accept-Language` in the person's language. The random part belongs to the action item for
good, so that a new action item never gets the task of a deleted one with the same number.

- `title` is the action item's title, shortened to 160 characters with an ellipsis; `detail` is the full title
  when it was shortened, followed by the action item's details, at most 2000 characters.
- `due` is the action item's deadline or `null`. `assignee` is the email of the responsible person: the linked
  user's, or else that of the meeting's participant with the same name, or `null`. The other app decides whom the
  task goes to.
- `source.title` is the meeting's title and date in the person's language, `source.url` the meeting's page.

The answer is always `200` with a state, so that the web client keeps the session:

```json
{ "state": "ok", "appName": "Business Checklists", "action": { "id": 3, "sentTasks": [{ "app": "business-checklists", "appName": "Business Checklists", "url": "https://checklists.example.com/checklists/981", "sentAt": "2026-12-08T10:00:00.000Z", "sentBy": "Maija Virtanen" }] } }
```

`action` is the whole action item. Other states: `sign_in`, `forbidden`, `unsupported`, `unavailable` (as above),
`not_found` (the target no longer exists there) and `unknown_app` (no configured app answers as `app`); nothing is
recorded for them. Sending again to the same app gives the same task there (the same idempotency key) and keeps one
record per action item and app; the time and person of the first sending stay unless the app created a new task
(the old one was deleted there). Only `http` and `https` task URLs are stored and linked. Sending does not change
the action item's own status. Deleting the action item deletes its records.

### The status of sent tasks

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/suite-tasks/status` | E | `{ actionIds: [3, 4] }` (at most 500): checks the status of these action items' tasks in the other apps. |

The web client calls it when an editor opens a meeting's action items or the action item list, with the action items
on the page whose tasks may still change. The server asks each app's `GET /api/suite/tasks?ids=<id>,<id>` (at most
50 ids a request, the apps in parallel, with the person's own access token) only about tasks that are not yet
`done` or `cancelled` and were not asked about in the last minute. Each entry of `sentTasks` then has `status`
(`open`, `done`, `cancelled`, or `null` when not known: not asked yet, or the app's version has no status endpoint)
and `doneAt` (an ISO time in UTC with `done`, else `null`).

- When a task becomes `done`, its action item becomes done too, once, with `completedAt` the time it was done there
  (or now, if that is in the future). A person who opens the action item again keeps it open: the same task does
  not mark it done again. A `cancelled` task changes nothing in the action item.
- A task that the app no longer shows (deleted, or the person may not see it), an app that cannot be reached, or an
  answer of the wrong shape keeps what was known. Sending the action item again and getting a new task there clears
  the status.
- The answer is `{ "signIn": false, "changed": 1 }`: `changed` is the number of action items whose task status or own
  status changed, and `signIn` is `true` when the session has no tokens or an app did not accept the token.
- The export keeps `taskStatus` (`""` when not known) and `taskDoneAt` of each sent task.

## Meeting rooms from Office Booking

With `SUITE_BOOKING_URL` and single sign-on set, editors can book a meeting room from Office Booking for a meeting's
time. Without either setting these routes answer `404` and `suiteBooking` in `/api/auth/status` is `false`.

The server calls Office Booking's booking endpoints (`GET /api/suite/bookings/availability`, `POST
/api/suite/bookings`, `PUT` and `DELETE /api/suite/bookings/{id}`) with the person's own access token, like the
task calls above: the booking is always the person's own booking in Office Booking, under its rules and with their
rights there. Each call has a time limit of 5 seconds.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/meetings/:id/room-booking/availability` | E | The meeting rooms and whether each is free for the meeting's time. |
| POST | `/api/meetings/:id/room-booking` | E | `{ resource }`: books the room with that Office Booking id for the meeting. |
| DELETE | `/api/meetings/:id/room-booking` | E | Cancels the booking. |
| POST | `/api/meetings/:id/room-booking/sync` | E | Tries again to bring a booking that is out of step in step with the meeting. |

- The time booked is the meeting's start and end time on its date in the server's time zone, widened to Office
  Booking's 15-minute steps (10:10–10:50 books 10:00–11:00). A meeting without both times answers `no_time`.
  `attendees` is the number of participants who are not absent or excused (or none).
- `GET .../availability` answers `{ "state": "ok", "start", "end", "attendees", "rooms": [{ "id", "name", "location",
  "capacity", "available", "reason", "message" }] }`; a room that cannot be booked has Office Booking's `reason`
  (such as `booked` or `over_capacity`) and `message`.
- `POST` sends `{ resource, start, end, title, attendees, private: false, source: { app: "meeting-minutes", title,
  url } }` with `Idempotency-Key: meeting-minutes:meeting:<meeting id>-<random part>:booking:<n>`, where `n` starts at 1 and grows
  when the meeting is booked again after a cancellation. A lost answer and a second request give the same booking.
  `source.title` is the meeting's title and date, `source.url` the meeting's page, so that the booking links back.
- The answers are `200` with a state, as for tasks: `ok` with the whole `meeting`; `sign_in`, `forbidden`,
  `unsupported`, `unavailable`; `not_bookable` with Office Booking's `reason` and `message` (the room is taken, the
  time is outside opening hours, too many people and so on); `not_found` (the room is gone); `invalid`; `no_time`;
  `already_booked` (one room per meeting); `not_owner` (see below); `none` (nothing to cancel).
- The meeting's `roomBooking` is `null` or `{ resourceName, location, start, end, url, status, sync, syncError,
  syncMessage, bookedAt, bookedBy, bookedByUserId }`, with the times as Office Booking gave them. Only `http` and
  `https` URLs are linked, and text from Office Booking is plain text.
- Changing the meeting's date, start or end time, or title changes the booking (`PUT`); cancelling the meeting,
  or removing its time, cancels it (`DELETE`). The meeting keeps its change even when Office Booking cannot be
  reached or refuses: the booking then has `sync` `update` or `cancel` with the reason in `syncError` (and Office
  Booking's message in `syncMessage`), the page shows it, and `POST .../sync` tries again.
- Office Booking shows a booking only to the person who made it (and its administrators). When someone else changes
  the meeting, the booking is marked `not_owner`: the person who booked the room brings it in step. A booking
  cancelled or deleted in Office Booking counts as cancelled here.
- Deleting a meeting cancels its booking first; one that cannot be cancelled is named in the answer, so that it can
  be cancelled in Office Booking.

## Agenda topics from other apps

With `SUITE_AGENDA_URLS` and single sign-on set, editors can add topics to a meeting's agenda from the upcoming items
of other Business Suite apps, such as contract deadlines, document reviews or equipment returns. Without either
setting these routes answer `404` and `suiteAgenda` in `/api/auth/status` is `false`.

The server calls the other apps' agenda endpoint (`GET /api/suite/agenda?from&to&tz`, the same endpoint this app
offers, see [Business Suite agenda](#business-suite-agenda)) with the person's own access token, like
the task calls above, so each app shows only what the person may see there. The apps are asked in parallel with a
time limit of 5 seconds each; one app failing never hides the others. This app's own agenda is left out when it is
in the list.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/meetings/:id/agenda/suite-items` | E | The other apps' upcoming items for the meeting, per app. |
| POST | `/api/meetings/:id/agenda/suite-items` | E | `{ items: [{ app, id }] }` (1 to 50): adds these items as topics at the end of the agenda. |

`GET /api/meetings/:id/agenda/suite-items`:

```json
{
  "signIn": false,
  "from": "2026-12-13",
  "to": "2027-01-01",
  "sources": [
    {
      "app": "contract-reminder", "name": "Contract Reminder", "state": "ok",
      "items": [{ "id": "deadline:5:notice", "date": "2026-12-20", "time": "2026-12-20T00:00:00+02:00", "allDay": true, "title": "Notice period ends: Cleaning services", "detail": "Northwind Facilities", "tone": "warning", "url": "https://contracts.example.com/contracts/5", "added": false }]
    },
    { "app": null, "name": "Document Expiry Tracker", "state": "unavailable", "items": [] }
  ]
}
```

- `from` and `to` (both included) run from today, or from the meeting's day for a past meeting, to 14 days after the
  meeting, at most 92 days (then the days nearest the meeting). `time` and `date` are in the server's time zone.
- `signIn` and the per-app `state` work as for tasks above. The answers are checked: `contract` 1, an app id
  `^[a-z0-9-]{1,40}$`, at most 500 items of `kind` `agenda` with ids `^[A-Za-z0-9_.:-]{1,80}$`, an RFC 3339 `time`
  in the range, a boolean `allDay`, a title of at most 160 and a detail of at most 200 characters (plain text,
  control characters become spaces); other items, and a second item with the same id, are left out.
- `url` is kept only when it is `http` or `https`, without a user name, at most 500 characters, and under the app's
  address: its address in `SUITE_AGENDA_URLS`, or for a suite app its own host name next to this app's
  `PUBLIC_URL` (`https://contracts.example.com` next to `https://meetings.example.com`, or
  `https://acme-contracts.example.com` next to `https://acme-meetings.example.com`). Otherwise it is `null`.
- `added` is `true` when the meeting has the item as a topic already.

`POST /api/meetings/:id/agenda/suite-items` asks the picked items' apps again and makes each topic of what the app
gives the person now (its title and link), never of what the browser sent. The answer is always `200`:

```json
{ "state": "ok", "signIn": false, "results": [{ "app": "contract-reminder", "id": "deadline:5:notice", "state": "added" }], "meeting": { "id": 12 } }
```

`meeting` is the whole meeting. Each result has `added`, `already` (the meeting has it as a topic already, or it was
picked twice), `not_found` (the app no longer shows it in the range) or its app's state (`sign_in`, `forbidden`,
`unsupported`, `unavailable`). Without tokens the answer is `{ "state": "sign_in" }`.

A topic from another app is an ordinary agenda item with its title, and `source` set to `{ app, appName, itemId,
url }` (`url` `""` when there is no link); other topics have `source` `null`. A meeting has the same item at most once
(the app and the item's id). Editing the agenda keeps a topic's source (`PUT /api/meetings/:id/agenda` takes no
`source`), duplicating a meeting copies it, and the export keeps it. The item's date and detail are not stored.

## The project and the customer of a meeting

With `SUITE_PROJECTS_URL` (Project Management) or `SUITE_DIRECTORY_URL` (one or more apps with a customer directory) and
single sign-on set, editors can choose what a meeting is about. Without them the `options` and `PUT` routes answer `404`,
and `suiteProjects` and `suiteCustomers` in `/api/auth/status` are `false`. Each works without the other.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/meetings/:id/project/options` | E | `?q=` (at most 100 characters): the projects that match, at most 20. |
| PUT | `/api/meetings/:id/project` | E | `{ app, id, q? }`: makes the project found with the search `q` the meeting's project. |
| DELETE | `/api/meetings/:id/project` | E | Removes the project from the meeting. Asks no other app. |
| GET, PUT, DELETE | `/api/meetings/:id/customer/options`, `/api/meetings/:id/customer` | E | The same for the customer; at most 20 from each app. |

The server asks `GET /api/suite/projects` or `GET /api/suite/directory` with `q` and `limit` and the person's own access
token, all the apps in parallel, with a time limit of 5 seconds each. `options` answers:

```json
{
  "signIn": false,
  "sources": [
    {
      "app": "project-management", "name": "Project Management", "state": "ok",
      "items": [{ "id": "project:5", "name": "Club room renovation", "detail": "P-2027-005 · Northwind Facilities Oy", "businessId": "", "url": "https://projects.example.com/projects/5" }]
    }
  ]
}
```

- `signIn` and `state` work as for agenda topics above. `detail` is the code and the customer of a project, or the
  business ID of a customer.
- The answers are checked: `contract` 1, an app id `^[a-z0-9-]{1,40}$` (for projects `project-management`), ids
  `^[A-Za-z0-9_.:-]{1,80}$`, a name of 1 to 200 characters, at most 50 records and 1 MB. Records that do not fit are left
  out one by one. `url` is `""` when it is not an address of the app itself, as for agenda topics.
- `PUT` asks the apps again and takes the name and the link from the answer. It answers `{ "state": "ok", "meeting": … }`, or
  `{ "state": … }` with `not_found`, `sign_in`, `forbidden`, `unsupported` or `unavailable`, and then nothing changes.
- The meeting's `project` and `customer` are `null` or `{ app, id, name, url }`. The other changes to a meeting keep them, and
  duplicating copies them.

## The meetings of a customer

`GET /api/suite/customer-records?customer=<id>&businessId=<business ID>&refs=<app>/<id>,…&limit=<1-50>` gives the meetings of a
customer of Customer Management, for the customer's page there. It takes a bearer access token like the summary, any role, and is there
only with single sign-on.

```json
{
  "contract": 1, "app": "meeting-minutes", "name": "Meeting Minutes", "total": 1,
  "items": [{ "id": "meeting:12", "kind": "meeting", "title": "Kick-off", "status": "held", "statusText": "Held", "date": "2026-12-14", "url": "https://meetings.example.com/meetings/12" }]
}
```

- `customer` (required) is the id in Customer Management, such as `customer:12`. A meeting belongs to the customer when it refers to
  this id in `customer-management`, or when its customer has the same `businessId` (optional, at most 50 characters), compared
  without spaces and case. A name alone is never enough.
- `refs` (optional) tells the other records that Customer Management knows to be the same customer, as `<app>/<id>` separated by
  commas, at most 50, such as `quotation-calculator/customer:3`. A meeting that refers to one of them belongs to the customer too.
- Newest first; `limit` is 20 by default, and `total` tells how many there are. `status` is `planned`, `held` or `cancelled`, and
  `statusText` the same in the language of `Accept-Language`, with a note when the meeting is archived.
- Errors are `{ error, message }` with the message in the same language: 401 `unauthorized` or `invalid_token`, 403 `forbidden`,
  400 `validation` and 503 `unavailable`.

## Templates

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/templates` | V | All templates with their agendas. |
| GET | `/api/templates/:id` | V | |
| POST | `/api/templates` | E | `{ name, description?, defaultTitle?, defaultLocation?, durationMinutes?, agenda: [{ title, durationMinutes? }] }` |
| PUT | `/api/templates/:id` | E | Same. |
| DELETE | `/api/templates/:id` | E | Meetings created from it are not changed. |

## Users and settings

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/users/directory` | V | Active users' `id`, `name`, `email` (for choosing participants and responsible persons). |
| GET | `/api/users` | A | All users. |
| POST | `/api/users` | A | `{ name, email, password, role, locale? }`. `404` with `AUTH_LOCAL_LOGIN=false`. |
| PATCH | `/api/users/:id` | A | `{ name?, role?, locale?, disabled?, password? }`. At least one active administrator always remains. With `AUTH_LOCAL_LOGIN=false` a `password` gives `400 password_not_allowed`. |
| GET | `/api/settings` | V | `{ organizationName }` |
| PUT | `/api/settings` | A | `{ organizationName }` |
