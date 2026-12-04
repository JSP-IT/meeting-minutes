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
| GET | `/api/auth/status` | – | `{ setupRequired, user, organizationName }` |
| POST | `/api/auth/setup` | – | First administrator: `{ name, email, password, organizationName?, locale? }`. Only while no users exist. |
| POST | `/api/auth/login` | – | `{ email, password }`. Sets the session cookie. `401` on bad credentials, `429` when rate-limited. |
| POST | `/api/auth/logout` | – | Ends the session. |
| GET | `/api/me` | V | Current user. |
| PATCH | `/api/me` | V | `{ name?, locale? }` |
| POST | `/api/me/password` | V | `{ currentPassword, newPassword }`. Signs out other sessions. |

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
| POST | `/api/users` | A | `{ name, email, password, role, locale? }` |
| PATCH | `/api/users/:id` | A | `{ name?, role?, locale?, disabled?, password? }`. At least one active administrator always remains. |
| GET | `/api/settings` | V | `{ organizationName }` |
| PUT | `/api/settings` | A | `{ organizationName }` |
