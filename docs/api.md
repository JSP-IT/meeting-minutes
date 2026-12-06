# API reference

All endpoints are under `/api` and use JSON. Except for `/api/health`, `/api/auth/status`, `/api/auth/setup` and
`/api/auth/login`, they require a signed-in session (cookie `mm_session`).

Every `POST`, `PUT`, `PATCH` and `DELETE` request must send the header `X-Requested-With: meeting-minutes`;
otherwise the server answers `403` with `{"error":"csrf"}`.

Errors have the form `{"error": "<code>", "message": "<text>"}`. Validation errors (`400`) also include
`issues: [{ "path": "field.name", "message": "…" }]`.

Roles: **V** viewer, **E** editor, **A** administrator. Editors can do everything viewers can, and administrators
everything editors can.

## Authentication

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/health` | – | `{"status":"ok"}` |
| GET | `/api/auth/status` | – | `{ setupRequired, user, organizationName, localLogin, sso, suiteUrl, canChangePassword }`. `sso` is `{ providerName }` when single sign-on is on, otherwise `null`. With single sign-on only (`AUTH_LOCAL_LOGIN=false`) also `ssoAuto` and `signedOut`: `ssoAuto` is `true` when nobody is signed in and the sign-in page should go straight to `/auth/oidc/login`; the response then sets the 60-second cookie `mm_sso_auto`, and while it lasts `ssoAuto` is `false` (loop guard). `signedOut` is `true` after sign-out (cookie `mm_signed_out`, 10 minutes, cleared at the next signed-in status), and then `ssoAuto` is `false`. |
| POST | `/api/auth/setup` | – | First administrator: `{ name, email, password, organizationName?, locale? }`. Only while no users exist. `404` with `AUTH_LOCAL_LOGIN=false`. |
| POST | `/api/auth/login` | – | `{ email, password }`. Sets the session cookie. `401` on bad credentials, `429` when rate-limited. `404` with `AUTH_LOCAL_LOGIN=false`. |
| POST | `/api/auth/logout` | – | Ends the session. For a single sign-on session the response has `logoutUrl`, the provider's sign-out address, where the client goes next. With single sign-on only it sets the `mm_signed_out` cookie, so the sign-in page shows a notice instead of going to the provider again. |
| GET | `/api/me` | V | Current user. |
| PATCH | `/api/me` | V | `{ name?, locale? }` |
| POST | `/api/me/password` | V | `{ currentPassword, newPassword }`. Signs out other sessions. `404` for users without a password and with `AUTH_LOCAL_LOGIN=false`. |

## Single sign-on

These are browser navigations outside `/api`, available when `OIDC_ISSUER` is set (otherwise `404`).

| Method | Path | Description |
|---|---|---|
| GET | `/auth/oidc/login?next=<path>` | Starts sign-in at the provider (authorization code flow with PKCE). `next` is a local path to return to. |
| GET | `/auth/oidc/callback` | The provider returns here (`PUBLIC_URL/auth/oidc/callback`). Starts a session and redirects to `next`, or shows why sign-in failed (`400`, `403` or `503`). |

## JSP Business Suite summary

`GET /api/suite/summary` gives the [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard the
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

## Meetings

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/dashboard` | V | Upcoming meetings, action statistics, overdue and own action items, recent decisions. |
| GET | `/api/meetings` | V | Query: `q`, `status` (`any`/`planned`/`held`/`cancelled`), `from`, `to` (YYYY-MM-DD), `archived` (`exclude`/`include`/`only`), `page`, `pageSize` (≤ 100). Returns `{ items, total }`. |
| POST | `/api/meetings` | E | `{ title, meetingDate, startTime?, endTime?, location?, description?, notes?, status?, templateId? }`. A template copies its agenda. |
| GET | `/api/meetings/:id` | V | Meeting with `agenda`, `participants`, `decisions` and `actions`. |
| PUT | `/api/meetings/:id` | E | Same fields as create (without `templateId`). |
| DELETE | `/api/meetings/:id` | A | Deletes the meeting and everything in it. |
| POST | `/api/meetings/:id/duplicate` | E | `{ meetingDate? }`. Copies details, agenda and participants. |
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

## Action items

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/actions` | V | Query: `status` (`pending` default, `open`, `in_progress`, `done`, `overdue`, `all`), `assignee` (`any`/`me`), `q`, `meetingId`. |
| POST | `/api/meetings/:id/actions` | E | `{ title, description?, assigneeName?, assigneeUserId?, dueDate?, status?, agendaItemId? }` |
| PATCH | `/api/actions/:id` | E | Any subset of the fields above. Setting `status: "done"` records `completedAt`. |
| DELETE | `/api/actions/:id` | E | |

Each action item has a stored `status` (`open`, `in_progress`, `done`) and a computed `state`, which is
`overdue` when it is not done and its `dueDate` is before today in the server's time zone.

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
