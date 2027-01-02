# Meeting Minutes

[![CI](https://github.com/JSP-IT/meeting-minutes/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/meeting-minutes/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/meeting-minutes)](https://github.com/JSP-IT/meeting-minutes/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![React 19](https://img.shields.io/badge/React-19-149eca)
![Fastify 5](https://img.shields.io/badge/Fastify-5-000000)
![SQLite](https://img.shields.io/badge/SQLite-embedded-003b57)

> **Part of [Business Suite](https://github.com/JSP-IT/jsp-business-suite)**: JSP-IT business apps as one self-hosted suite, with single sign-on, a shared dashboard and one Docker Compose setup. Meeting Minutes also works on its own, as described below.

A lightweight, self-hosted application for **meeting minutes, decisions and action items**, built for small and
medium-sized businesses. Plan a meeting from a template, write the minutes during the meeting, record decisions,
assign action items with deadlines, follow them through to completion and export clean minutes as **PDF** or
**Markdown**. The interface is available in **Finnish and English**, in light and dark themes. In Finnish the app is
called *Kokousmuistio*.

Everything runs on your own server with a single SQLite file. No external AI services, paid APIs or telemetry.

![Dashboard with upcoming meetings, open and overdue action items and recent decisions](docs/screenshots/dashboard.png)

> **Status: v0.13.1.** Links to the other suite apps work also when the addresses have a common beginning. Version 0.13.0 added draft minutes: a file that AI Workflow Toolkit has saved becomes a meeting when a person has checked them. Version 0.12.0 added the project and the customer: a meeting can have a project of Project Management and a customer of Customer Management or another app. A new action item never gets the task of a deleted one. Version 0.10.2 showed the new suite apps Staff Manager and Timesheet by their names. Version 0.10.1 made the English sample data English throughout. Version 0.10.0 added Finnish sample data (`seed-cli --lang fi`) and named the other suite apps by their English product names in every language, and 0.9.0 added agenda topics from the other suite apps' upcoming items: contract deadlines, document renewals, loans, handover follow-ups, checklist deadlines and bookings. Version 0.8.0 told the suite dashboard's notification bell about the person's action items that are due soon or late and about tasks done in other apps, and showed the suite's bell and the administrators' messages in the app, 0.7.0 added booking a meeting room from Office Booking for a meeting and following the status of action items sent as tasks to other apps, 0.6.0 moving with all its data to another [Business Suite](https://github.com/JSP-IT/jsp-business-suite) installation, 0.5.0 sending action items as tasks to Business Checklists and Employee Onboarding, 0.4.0 removable demo data and the person's agenda over a range of days, 0.3.0 the suite dashboard's feed, and 0.2.0 single sign-on (OpenID Connect) and the suite integration. See the [changelog](CHANGELOG.md).

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Operating Modes and Deployment Options](#operating-modes-and-deployment-options)
- [Integrations with other JSP-IT applications](#integrations-with-other-jsp-it-applications)
- [Configuration](#configuration)
- [Roles and permissions](#roles-and-permissions)
- [Single sign-on and Business Suite](#single-sign-on-and-business-suite)
- [Architecture](#architecture)
- [Security](#security)
- [Backup and restore](#backup-and-restore)
- [Development](#development)
- [License](#license)

## Features

- **Meetings**: create, edit, duplicate, archive and restore meetings with date, time, location, purpose and status
  (planned, held, cancelled).
- **Agendas and minutes**: ordered agenda items with presenter, duration and discussion notes, plus general notes.
- **Participants**: invite people (users or external guests) and record attendance: present, absent, excused.
- **Decisions**: numbered decisions, optionally linked to the agenda item they were made under.
- **Action items**: a responsible person (a user or anyone by name), deadline, status (open, in progress, done) and
  details. Items past their deadline are shown as **overdue** automatically.
- **Tracking**: one list of action items across all meetings, filterable by pending, overdue, completed or "only
  mine", with search.
- **Search and filters**: find meetings by title, location, agenda, minutes, decisions or participant names, and
  filter by status, date range and archive state.
- **Templates**: reusable agendas for recurring meetings (weekly team meeting, board meeting, steering group…).
- **Meetings from draft minutes**: import the draft that
  [AI Workflow Toolkit](https://github.com/JSP-IT/ai-workflow-toolkit) has saved in a file. See it first, correct it, and
  connect the names to people of the app yourself. See [A meeting from draft minutes](#a-meeting-from-draft-minutes).
- **Exports**: professional PDF minutes (A4, page numbers, organization name) and Markdown, in Finnish or English.
- **Dashboard**: upcoming meetings for the next two weeks, open, overdue and due-soon action items, your own
  action items and the latest decisions.
- **Localization**: Finnish and English user interface and exports; each user picks their language.
- **Accessibility**: semantic HTML, labelled form controls with linked hints and errors, keyboard-operable tabs,
  visible focus, status shown with text and icon (never colour alone), skip link, reduced-motion support.
- **Responsive**: works on phones, tablets and desktops, with a collapsible navigation menu on small screens.
- **Security**: sign-in with scrypt-hashed passwords, roles, CSRF protection, strict Content-Security-Policy,
  input validation on every endpoint. See [Security](#security).
- **Single sign-on**: optional sign-in through an OpenID Connect provider such as Keycloak, and a summary, the
  day's meetings and action items, the person's agenda, removable demo data, action items as tasks in other apps
  with their status, meeting rooms from Office Booking, agenda topics from the other apps' upcoming items, the
  project and the customer of a meeting, the suite's notification bell and administrators' messages, and moving to another installation for the [Business Suite](https://github.com/JSP-IT/jsp-business-suite). See
  [Single sign-on and Business Suite](#single-sign-on-and-business-suite).

## Screenshots

| | |
|---|---|
| ![Sign-in page](docs/screenshots/sign-in.png) | ![Meeting list with search and filters](docs/screenshots/meetings.png) |
| Sign-in | Meetings with search and filters |
| ![Agenda and minutes editor](docs/screenshots/meeting-agenda.png) | ![Decisions of a meeting](docs/screenshots/meeting-decisions.png) |
| Agenda and minutes | Decisions |
| ![Action items of a meeting](docs/screenshots/meeting-actions.png) | ![All action items with filters](docs/screenshots/action-items.png) |
| Action items of a meeting | All action items |
| ![New meeting from a template](docs/screenshots/new-meeting.png) | ![Templates in dark theme, Finnish](docs/screenshots/templates-dark-fi.png) |
| New meeting from a template | Templates (dark theme, Finnish) |
| ![Project and customer of a meeting below its details, with links to the other apps](docs/screenshots/meeting-references.png) | ![Dialog that lists projects of Project Management to choose from](docs/screenshots/choose-project.png) |
| Project and customer of a meeting (with Business Suite) | Choosing the project (with Business Suite) |
| ![Draft minutes from a file, with fields for correcting them](docs/screenshots/import-minutes.png) | ![A name of the draft, with a proposal to connect it to a person with the same name](docs/screenshots/import-minutes-people.png) |
| Importing draft minutes of AI Workflow Toolkit | Connecting the names to people |
| ![Dashboard in dark theme, Finnish](docs/screenshots/dashboard-dark-fi.png) | ![Action items on a phone](docs/screenshots/mobile-actions.png) |
| Dashboard (dark theme, Finnish) | Mobile |

## Quick start

### With Docker

```bash
git clone https://github.com/JSP-IT/meeting-minutes.git
cd meeting-minutes
docker compose up -d --build
```

Open <http://localhost:3000>. On the first visit the app asks you to create the first administrator account.
The database lives in the `meeting-minutes-data` volume.

Ready-made images for `linux/amd64` and `linux/arm64` are published with each release as
`ghcr.io/jsp-it/meeting-minutes:<version>` (for example `0.13.1`, or `0.13` for the latest 0.13 release).

To try it with sample data instead (three demo users, templates and meetings), load it before creating any
account (`--lang fi` loads the Finnish version):

```bash
docker compose exec meeting-minutes node dist/seed-cli.js --lang en
```

### From source (Node.js 24 or later)

```bash
npm ci
npm run build
npm run seed     # optional: sample data, see below (npm run seed -- --lang fi for Finnish)
npm start        # http://127.0.0.1:3000
```

### From a release archive

Download `meeting-minutes-vX.Y.Z.tar.gz` from [Releases](https://github.com/JSP-IT/meeting-minutes/releases), check
it against `SHA256SUMS`, then:

```bash
tar xzf meeting-minutes-v0.13.1.tar.gz && cd meeting-minutes-v0.13.1
npm ci --omit=dev --workspace=server
cd server && NODE_ENV=production COOKIE_SECURE=false node dist/index.js
```

### Sample data

`npm run seed` loads a fictional facility-services company with templates, past meetings (with minutes, decisions
and completed, open and overdue action items) and upcoming meetings. Dates are relative to today. With `--lang fi`
(or `SEED_LANG=fi`) the same templates, meetings, decisions and action items are in Finnish and all sample accounts
use the Finnish interface.

| Account | Password | Role |
|---|---|---|
| `admin@example.com` | `admin-demo-2026` | Administrator (Finnish UI also with the English sample data) |
| `editor@example.com` | `editor-demo-2026` | Editor |
| `viewer@example.com` | `viewer-demo-2026` | Viewer |

The seed refuses to run on a database that already has users. **Do not use the sample accounts in production.**

## Usage

A typical meeting from start to finish:

1. **Plan.** *Meetings → New meeting*, pick a template (or blank), set the date, time and location.
2. **Invite.** On the *Participants* tab, add users from the list or type in external guests.
3. **Write the minutes.** During the meeting, write notes under each agenda item on *Agenda & minutes* and mark
   attendance. Tabs with unsaved changes are marked with a dot, and the browser warns before you leave the page.
4. **Record decisions.** On *Decisions*, write each decision and optionally link it to its agenda item.
5. **Assign action items.** On *Action items*, give each task a responsible person and a deadline.
6. **Close.** Set the meeting status to *Held* and export the minutes: choose the language and click **PDF** or
   **Markdown**.
7. **Follow up.** The dashboard and *Action items* show what is open and overdue. Tick an item when it is done.
8. **Next meeting.** *Duplicate* copies the agenda and participant list (not the minutes, decisions or actions) to a
   new planned meeting.

### A meeting from draft minutes

AI Workflow Toolkit, a separate application, can write draft minutes from notes with a language model. This app does not
use a language model: it only reads the file.

1. Bring the file of draft minutes to your computer.
2. Open *Meetings → Import a draft* and choose the file. The page shows the topics, decisions, action items and participants.
   Nothing has been saved yet.
3. Compare the draft with your own notes. Correct the texts, and clear the box of anything that should be left out. Choose the
   day of the meeting if the file does not tell it.
4. Connect the names to people who use the app, if you want. Somebody with exactly the same name is proposed, but nobody is
   connected without your choice. Other names stay as texts.
5. Press **Create the meeting**. You get a planned meeting and go on as with any other: mark the attendance, and set the
   status to *Held* when the minutes are ready.

Nobody gets a message about the import. A person you connect sees the action items in their own list, as when you add them
by hand. The same draft is not imported twice: the page shows the meeting that was made of it. The file and the rules:
[docs/minutes-draft.md](docs/minutes-draft.md). To try it, use the
[example file](docs/examples/ai-workflow-toolkit-minutes-draft.json).

### Using the API

The web client uses a JSON API that you can also script against. Sign in to get a session cookie; every
state-changing request must include the header `X-Requested-With: meeting-minutes`.

```bash
H='X-Requested-With: meeting-minutes'
curl -c jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"email":"editor@example.com","password":"editor-demo-2026"}' http://localhost:3000/api/auth/login

# Create a meeting and add an action item
curl -b jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"title":"Weekly team meeting","meetingDate":"2026-06-12","startTime":"09:00","endTime":"09:45"}' \
  http://localhost:3000/api/meetings
curl -b jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"title":"Book the venue","assigneeName":"Mikko","dueDate":"2026-06-20"}' \
  http://localhost:3000/api/meetings/1/actions

# Overdue items and a Finnish PDF
curl -b jar 'http://localhost:3000/api/actions?status=overdue'
curl -b jar -o minutes.pdf 'http://localhost:3000/api/meetings/1/export.pdf?lang=fi'
```

All endpoints are listed in [docs/api.md](docs/api.md).

## Operating Modes and Deployment Options

Meeting Minutes works on its own, without Business Suite: one server with its own accounts, used with a browser.
That is the default, and until you set up single sign-on or the suite it connects to no other server.

| Mode | Support | In this app |
| --- | --- | --- |
| Standalone | Supported | The default. The first visitor makes the administrator account; no other service is needed. |
| Server | Supported | The only way to run it: one process or container, with its SQLite file. |
| Local | Not supported | Minutes are kept for everyone on the server, never only in one browser. The server itself can run on your own computer. |
| Offline | Not supported | Writing the minutes needs a connection to the app's server. The internet is not needed. |
| Isolated | Supported | `ISOLATED_MODE=true` stops every outbound connection. See [Isolated mode](#isolated-mode). |
| Headless | Not applicable | There is no command-line tool, as people write the minutes. Scripts can use the [JSON API](#using-the-api), for example to fetch a PDF. |
| Suite-integrated | Supported | Single sign-on, the dashboard, tasks, meeting rooms, agenda topics, projects and customers. See [Integrations](#integrations-with-other-jsp-it-applications). |

| | |
| --- | --- |
| Needs a server | Yes, your own: Docker, or Node.js 24. One process per database. |
| Internet | Not needed in use, when the single sign-on provider and the other apps are in your own network or not used |
| Local network | From the browsers to the server, and from the server to the other apps that you have set |
| Sign-in | Email and password, [single sign-on](#single-sign-on-and-business-suite), or both |
| Where the data is | In one SQLite file on the server (`DATABASE_PATH`; in Docker the volume `meeting-minutes-data`) |
| Data this app owns | Meetings with their agendas, participants and minutes, decisions, action items and templates |
| Synchronization | None. Every browser uses the same server. A room booking follows its meeting, one way. |
| Backup and restore | See [Backup and restore](#backup-and-restore) |

### Isolated mode

With `ISOLATED_MODE=true` the app opens no connection to any other server, whatever the other settings say.

- **What is off.** Single sign-on, the link to the dashboard, the bell and the messages, **Send as a task**, **Book a
  room**, **Add from other apps**, **Choose a project** and **Choose a customer** are off, and the addresses that the suite and its other apps call (`/api/suite/…`)
  answer *not found*. The settings that are ignored are named in the server's log at start, without their values.
  `AUTH_LOCAL_LOGIN=false` is ignored too, because passwords are the only way to sign in.
- **What shows it.** Administrators see an *Isolated* badge on every page and a notice under *Settings*.
- **If everyone has used single sign-on,** no administrator has a password. The setup page then opens again. It gives a
  password and the administrator role to the person whose email address is typed, or makes a new account if there is
  none with that address. It asks for a code that is only in the server's log and changes at every start:

  ```bash
  docker compose logs meeting-minutes | grep '"code"'
  ```

  The others get their passwords from that administrator under *Users*.
- **What stays.** Everything else, also importing [draft minutes](#a-meeting-from-draft-minutes) from a file. Tasks, rooms, topics, projects and customers that were linked earlier keep their links and last known
  status. A booked room does not follow its meeting in this mode, and nothing is sent later: change or cancel the booking
  in Office Booking.
- **A typing error stops the start.** The value is `true` or `false`; anything else is refused, so that an installation
  does not connect out by mistake.

### When something is not available

- **The app's server:** the pages do not work. Text that is not saved stays only on the open page, so keep the page open
  and save when the server answers.
- **The internet:** no effect on the app itself.
- **The single sign-on provider:** signing in through it fails with a page that says so. People who are signed in go on
  writing, but may be asked to sign in again for the features that use other apps. Passwords work if they are on.
- **The suite's dashboard:** the bell and the messages are missing; the rest works.
- **Business Checklists or Employee Onboarding:** the dialog names the app that does not answer. The action item stays as
  it is, and a task sent earlier shows its last known status.
- **Office Booking:** the meeting is saved, and its booking shows that it is out of step, with **Try again**.
- **An app with agenda topics:** it is named in the dialog, and the items of the others are listed.
- **Project Management or an app with customers:** it is named in the dialog. The meeting keeps the project and the customer
  that were chosen earlier, with their names and links.

### Examples

- **An association's secretary on one computer:** `docker compose up -d --build` as in [Quick start](#quick-start). It
  answers only on that computer until you put a reverse proxy with HTTPS in front of it.
- **In the suite:** the suite's Compose file sets single sign-on, `SUITE_URL`, `SUITE_TASK_URLS`, `SUITE_BOOKING_URL` and
  `SUITE_AGENDA_URLS` for you. It does not set `SUITE_PROJECTS_URL` and `SUITE_DIRECTORY_URL` yet. Outside it, set only those you use: with single sign-on and
  `SUITE_BOOKING_URL`, for example, meetings get rooms and the other features stay hidden.
- **In a network without internet.** Fetch the image on another computer, carry the file over, and start it isolated:

  ```bash
  docker pull ghcr.io/jsp-it/meeting-minutes:<version>
  docker save -o meeting-minutes.tar ghcr.io/jsp-it/meeting-minutes:<version>
  # on the server without internet
  docker load -i meeting-minutes.tar
  docker run -d --name meeting-minutes --restart unless-stopped -p 127.0.0.1:3000:3000 \
    -v meeting-minutes-data:/data -e TZ=Europe/Helsinki -e COOKIE_SECURE=false -e ISOLATED_MODE=true \
    ghcr.io/jsp-it/meeting-minutes:<version>
  ```

  `COOKIE_SECURE=false` is only for plain HTTP; leave it out when a reverse proxy serves the app over HTTPS.

**Limitations:** one server process per database, and no email, invitations, reminders or webhooks in any mode. How the
modes work in the whole suite: [operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md).

## Integrations with other JSP-IT applications

Every integration is optional. The buttons of those that connect to another app appear only when the setting is given and
single sign-on is on. A file needs neither.

| Application | Integration | Data exchanged | Requirements |
| --- | --- | --- | --- |
| Business Checklists, Employee Onboarding | [**Action items as tasks**](#action-items-as-tasks-in-other-apps), from this app | Out: title, details, deadline, responsible person's email, link to the meeting. Back: the task's link and whether it is done. | `SUITE_TASK_URLS`; a role in the other app |
| Office Booking | [**Meeting rooms**](#meeting-rooms-from-office-booking), both ways | In: the rooms and whether they are free. Out: the meeting's title, time and link, and later changes. | `SUITE_BOOKING_URL`; a role in Office Booking |
| Contract Reminder, Document Expiry Tracker, Business Checklists, Office Booking, Employee Onboarding, Quotation Calculator, Equipment Checkout, Handover Log, Cashflow Planner, Staff Manager, Business Calendar | [**Agenda topics**](#agenda-topics-from-other-apps), to this app | Title, date, details and link of the coming items the person sees there | `SUITE_AGENDA_URLS`; a role in the other app |
| [Project Management](https://github.com/JSP-IT/project-management) | [**The project of a meeting**](#the-project-and-the-customer-of-a-meeting), to this app | The project's id, name and link; its code and customer in the search | `SUITE_PROJECTS_URL`; a role in Project Management |
| Quotation Calculator, Contract Reminder, [Customer Management](https://github.com/JSP-IT/customer-management) | [**The customer of a meeting**](#the-project-and-the-customer-of-a-meeting), to this app | The customer's id, name, business ID and link | `SUITE_DIRECTORY_URL`; a role in the other app |
| Customer Management | [**The customer's meetings**](docs/api.md#the-meetings-of-a-customer), from this app | Title, date, status and link of the meetings with the customer | Single sign-on; `SUITE_CUSTOMER_RECORDS_URLS` in Customer Management |
| Business Calendar | **Meetings and deadlines**, from this app | The person's meetings and own action items, with links | Single sign-on; `SUITE_AGENDA_URLS` in Business Calendar |
| Business Suite | **Dashboard**, from this app | The person's counts, meetings and action items of the day, and notifications | Single sign-on |
| Business Suite | [**Bell and messages**](#notifications-and-messages-in-the-suite), to this app | Number of unread notifications, and the administrators' messages | `SUITE_URL` |
| Business Suite | **Example data, [export and import](#moving-to-another-suite-installation)**, both ways | Example records; all of the app's own data as one JSON document | Single sign-on, administrator |
| [AI Workflow Toolkit](https://github.com/JSP-IT/ai-workflow-toolkit) (outside Business Suite) | [**Draft minutes**](#a-meeting-from-draft-minutes), to this app as a file | The meeting's title, date and summary, the participants' names, topics, decisions, and action items with a name and a deadline. Nothing goes back. | A version of AI Workflow Toolkit that saves the [file](docs/minutes-draft.md). No connection, single sign-on or setting. |

**Files:** minutes as PDF and Markdown, for any program. One file can be imported in the app: the
[draft minutes of AI Workflow Toolkit](docs/minutes-draft.md).

**An action item becomes a checklist.** "Order new first aid kits" is sent to Business Checklists for Jari. He completes it
there, and the action item shows **Done** the next time an editor opens it.

**A meeting gets a room.** The meeting is on Tuesday at 10–11. **Book a room** shows which rooms are free then. When the
meeting moves to 13, the booking moves too, or the page says why it could not.

**Notes become minutes.** After a production meeting the notes are turned into draft minutes in AI Workflow Toolkit and saved
in a file. The secretary imports it here, corrects one decision, leaves out a topic and connects Mikko's action item to him.

**A deadline gets on the agenda.** A maintenance contract ends next month. **Add from other apps** offers it from Contract
Reminder, and the topic on the agenda links to the contract.

- **Configuration:** the settings are in [Configuration](#configuration), and each feature is described in detail under
  [Single sign-on and Business Suite](#single-sign-on-and-business-suite).
- **Sign-in and roles:** every call has the signed-in person's own access token, so the other app applies the person's own
  role. Using the features here needs the editor or administrator role, and a sign-in through single sign-on. There are
  no shared service accounts.
- **Who owns the data:** the meeting, its decisions and action items belong to this app; the task, the booking and the
  contract to theirs. Here are only their link, title and last known status. Sending the same action item or booking
  again does not make a second one.
- **When the other app is away or this app is isolated:** the meeting itself always works. See
  [When something is not available](#when-something-is-not-available).
- **Limitations:** a topic keeps the title it had when it was added. A task's status is asked when an editor opens the
  action items, not in the background.

How the apps of the suite work together: [app connections](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/app-connections.md).

## Configuration

All settings are environment variables; see [.env.example](.env.example).

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` in production) | Address to listen on |
| `PORT` | `3000` | Port |
| `DATABASE_PATH` | `./data/meeting-minutes.db` | SQLite database file, created on first start |
| `CLIENT_DIR` | `../client/dist` | Built web client to serve; empty to serve the API only |
| `COOKIE_SECURE` | `true` when `NODE_ENV=production` | Mark the session cookie `Secure` (requires HTTPS) |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-*` headers from a reverse proxy |
| `SESSION_IDLE_MINUTES` | `480` | Sign out after this much inactivity |
| `SESSION_MAX_HOURS` | `168` | Maximum session length |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | – | Create the first administrator on start-up (only when there are no users) |
| `TZ` | system | Time zone that decides when an action item becomes overdue, and of meeting times in the suite feed and agenda |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug` |
| `PUBLIC_URL` | – | The app's public address, for example `https://meetings.example.com`. Required with `OIDC_ISSUER`: the sign-in redirect addresses and the suite summary, feed and agenda links are built from it. |
| `OIDC_ISSUER` | – | Single sign-on provider, for example `https://auth.example.com/realms/jsp-suite`. Turns single sign-on on; needs `PUBLIC_URL`. See [Single sign-on](#single-sign-on-and-business-suite). |
| `OIDC_CLIENT_ID` | `meeting-minutes` | The app's client id at the provider. |
| `OIDC_CLIENT_SECRET` | – | The client secret (or `OIDC_CLIENT_SECRET_FILE`, a file that holds it). |
| `OIDC_PROVIDER_NAME` | – | Name on the sign-in button, for example `Business Suite`. |
| `AUTH_LOCAL_LOGIN` | `true` | `false` turns off password sign-in, the first-run setup page and user and password management when single sign-on is on. |
| `SUITE_URL` | – | Address of the Business Suite dashboard. The link back to it is first in the sidebar, or in the top bar on small screens (on phones on a row of its own). With single sign-on it also turns on the [suite bar](#notifications-and-messages-in-the-suite) (the bell and the administrators' messages). |
| `SUITE_INTERNAL_URL` | `SUITE_URL` | The dashboard's address for calls from this server (the suite bar), for example `http://portal:8080` inside the suite's network. |
| `SUITE_TASK_URLS` | – | Internal base URLs of the Business Suite apps that take action items as tasks, comma separated, for example `http://business-checklists:3000,http://employee-onboarding:8000`. Needs single sign-on; empty hides the feature. See [Action items as tasks](#action-items-as-tasks-in-other-apps). |
| `SUITE_BOOKING_URL` | – | Internal base URL of Office Booking, for example `http://office-booking:8080`, to book meeting rooms for meetings. Needs single sign-on; empty hides the feature. See [Meeting rooms from Office Booking](#meeting-rooms-from-office-booking). |
| `SUITE_AGENDA_URLS` | – | Internal base URLs of the Business Suite apps whose upcoming items can become agenda topics, comma separated, for example `http://contracts:8080,http://documents:8080`. This app itself is left out of the list. Needs single sign-on; empty hides the feature. See [Agenda topics from other apps](#agenda-topics-from-other-apps). |
| `SUITE_PROJECTS_URL` | – | Internal base URL of Project Management, for example `http://projects:8080`, to choose the project that a meeting is about. Needs single sign-on; empty hides the feature. See [The project and the customer of a meeting](#the-project-and-the-customer-of-a-meeting). |
| `SUITE_DIRECTORY_URL` | – | Internal base URLs of the Business Suite apps whose customers a meeting can be about, comma separated, for example `http://customers:8080,http://quotation-calculator:8080`; they are shown in this order. Needs single sign-on; empty hides the feature. See [The project and the customer of a meeting](#the-project-and-the-customer-of-a-meeting). |
| `ISOLATED_MODE` | `false` | `true`: no connections to other servers at all, whatever the settings above say. `true` or `false`; anything else stops the start. See [Isolated mode](#isolated-mode). |

Administrators set the **organization name** shown on exported minutes under *Settings*.

**Production checklist:** serve over HTTPS through a reverse proxy (Caddy, nginx, Traefik), set
`COOKIE_SECURE=true` and `TRUST_PROXY=true`, set `TZ`, keep the database on an encrypted disk and take backups.

## Roles and permissions

| | Viewer | Editor | Administrator |
|---|:-:|:-:|:-:|
| View meetings, decisions, action items, templates; export PDF/Markdown | ✓ | ✓ | ✓ |
| Create, edit, duplicate and archive meetings; edit agendas, minutes, decisions | | ✓ | ✓ |
| Create, update and complete action items; send them as tasks to other apps; book meeting rooms; add agenda topics from other apps; choose a meeting's project and customer; manage templates | | ✓ | ✓ |
| Delete meetings | | | ✓ |
| Manage users and roles, set organization name | | | ✓ |

The server enforces these permissions; the interface only hides what a user cannot do.

## Single sign-on and Business Suite

The app can sign people in through an OpenID Connect provider such as Keycloak, Microsoft Entra ID or any other
standard provider. In [Business Suite](https://github.com/JSP-IT/jsp-business-suite) this is set up for you:
one sign-in for all the suite's apps, the suite dashboard shows the app's numbers and the person's meetings and
action items for the day, an administrator can fill the app with example data and remove it again, and the suite
moves the app's data to another installation.

Register the app at the provider as a confidential client with:

- redirect URI `PUBLIC_URL/auth/oidc/callback`, post-logout redirect URI `PUBLIC_URL/`;
- back-channel logout URL `<address of the app>/auth/oidc/backchannel-logout`, with the session id (`sid`) in the token.
  The provider calls it, so the address must be one that the provider reaches;
- PKCE (`S256`) and the scopes `openid profile email`;
- the person's roles for the client in the claim `resource_access.<client id>.roles` (Keycloak's client roles):
  `viewer`, `editor` or `admin`. With several roles the most privileged one counts.

Then set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `PUBLIC_URL` (see
[Configuration](#configuration)). The sign-in page gets a single sign-on button.

- **People and roles.** At each sign-in the app finds the person's user by the provider's subject, or links an
  existing user with the same email address if the provider has verified it, or creates a new user. The name, email
  address and role come from the provider at every sign-in, so a role changed under *Users* lasts only until the
  person's next sign-in. A person without any of the three roles gets no access. A user disabled in the app stays
  out.
- **Single sign-on only.** With `AUTH_LOCAL_LOGIN=false` there is no password sign-in and no first-run setup page:
  people, passwords and roles are managed at the provider, and `ADMIN_EMAIL` and `ADMIN_PASSWORD` are not used. The
  first person with the `admin` role administers the app. The sign-in page then goes straight to the provider and
  back to the page the person wanted, so a person already signed in there gets in without a click. It stays, with
  its button, after signing out (with a notice), when the session has ended, and for a minute after it last went to
  the provider, so that a browser that does not keep the app's cookies cannot loop.
- **Signing out** also ends the session at the provider. When the person signs out somewhere else, such as on the suite's
  dashboard or in another app, or an administrator ends their session at the provider, the provider tells the app
  (OpenID Connect Back-Channel Logout), and the session here ends at once. An open page then goes to the sign-in at its
  next request. Sessions with a password, and those in other browsers, stay.
- **Suite summary.** `GET /api/suite/summary` answers the suite dashboard with the number of planned meetings in
  the next 7 days, the person's own open and overdue action items and all overdue action items, each linking to the
  filtered meeting or action item list. It accepts only the provider's access tokens whose audience includes the
  app's client.
- **Suite feed.** `GET /api/suite/feed?date=YYYY-MM-DD&tz=<IANA zone>` gives the suite dashboard's "Today" feed the
  planned meetings of the day, the action items due on the day, each marked as the person's own or not (a meeting they take
  part in, as a linked user or with their email address, or an action item they are responsible for), and the action items marked done during the day (up to now) that are the
  person's own or come from the person's meetings. Archived and cancelled meetings are left out. Meeting times are
  read in the server's time zone (`TZ`) and given in `tz`. Without `date` and `tz` the day is today in the server's
  time zone. It is authenticated like the summary.
- **Suite agenda.** `GET /api/suite/agenda?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<IANA zone>` gives the
  person's meetings and own action items that are due for every day from `from` to `to`, at most 92 days and 500 items,
  sorted by time, with the same ids as the feed. With `scope=all`, for the dashboard's Today, it has also those of others,
  by the same rules as the numbers of the summary. An overdue action item stays until it is done. `from` and `to` are required; `tz` defaults to
  the server's time zone. It is authenticated like the summary, for every role.
- **Suite notifications.** `GET /api/suite/notifications?since=<RFC 3339 time>` gives the suite dashboard's bell the
  person's own notifications since `since` (default 30 days back), at most 100, newest first: the person's open
  action items due within 3 days and those that are late, and, for editors and administrators with
  `SUITE_TASK_URLS`, tasks they sent to another app that were done there (not those of their own action items). It
  is authenticated like the summary, for every role. See [Notifications and messages](#notifications-and-messages-in-the-suite).
- **Demo data.** `GET /api/suite/demo` tells any user with a role whether demo data is there and how many rows it
  has. `POST /api/suite/demo?tz=<IANA zone>` (administrators) adds the example company's people, templates,
  meetings with minutes, decisions and action items, in the language of `Accept-Language`, with dates around today
  in `tz`; it replaces any demo data that is already there. The administrator who adds it takes part in the
  meetings and has action items of their own (overdue, due today and done earlier today). `DELETE /api/suite/demo`
  (administrators) removes it. Every row the demo adds is marked as demo data in the database, and removing it
  deletes exactly those rows: real meetings that use a demo template or name a demo person keep their data and only
  lose the link. The demo people have `.invalid` email addresses, no password and are disabled, so nobody can sign
  in as them, also not by single sign-on. An empty organization name gets the example company's name until the demo
  is removed. Demo data never triggers a notification: the app sends no email, reminders or webhooks at all, so
  nothing goes out for demo records or to the demo people's addresses. See the suite's
  [integration contract](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md).
- **Export and import.** `GET /api/suite/export` gives everything of the organization's own as one JSON document,
  `GET /api/suite/import` tells whether the app is empty, and `POST /api/suite/import` loads a document into an
  empty app, all or nothing. Administrators only; authenticated like the summary.

### Notifications and messages in the suite

With `SUITE_URL` set and single sign-on on, the app shows the **suite bar**: next to the link back to the dashboard
(in the top bar on small screens) a bell with the person's number of unread notifications in the whole suite, which
opens the dashboard's notification panel, and the suite administrators' messages (a service break, for example) as
banners at the top of the page, each with **Dismiss**. A dismissed message is gone in every app of the suite.

- **What this app tells the bell.** `GET /api/suite/notifications` gives the dashboard the person's open action items
  that are due within 3 days (from the day they became due soon) and those that are late (from the day after the
  due date: a new notification), and the tasks they sent to Business Checklists or Employee Onboarding that were
  done there. A changed due date makes the notification new again. The dashboard keeps what the person has read.
- **How the page gets the bar.** After the page has appeared, it asks this app's own server (`GET /api/suite-bar`,
  with the session cookie), which asks the dashboard (`SUITE_INTERNAL_URL`, else `SUITE_URL`) with the person's own
  access token, kept on the server as for [tasks in other apps](#action-items-as-tasks-in-other-apps). The page asks
  again every five minutes while it is visible; the server keeps the dashboard's answer for a minute per session and
  waits at most 3 seconds for it. Dismissing (`POST /api/suite-bar/messages/<id>/dismiss`, with the CSRF header) is
  forwarded the same way.
- **One language in the whole suite.** The app follows the language chosen on the dashboard or in any app: the
  dashboard's links open it in that language (`/auth/oidc/login?lang=fi` or `en`), and the bar's answer turns an open
  page, texts in place. It is saved as the person's language. When the person uses this app's own switch, this server
  tells the dashboard (`PUT /api/suite-bar/language`, at most 3 seconds; a failure does not stop the switch).
- **Nothing breaks.** Without `SUITE_URL` or single sign-on, for a password session or one from before version
  0.8.0, when the token cannot be refreshed, and when the dashboard is down, slow or answers something unexpected,
  the page shows only the link back to the dashboard, as before; it never asks the person to sign in for the bar.
  The dashboard's answer is checked (counts, lengths, `http` and `https` links only, the panel's address only under
  `SUITE_URL`) and its texts are shown as plain text.
- **Accessible.** The bell is a link named "Notifications" with the count in words ("3 unread") for screen readers,
  a polite announcement when the count grows while the page is open, and the banners say "Notice" or "Warning" in
  words; both themes meet WCAG AA.

### Moving to another suite installation

Business Suite moves everything this app holds to another installation, for example from a hosted suite to
your own server: templates, meetings with their agenda, minutes, participants, decisions and action items, which
action items were sent as tasks to which app (with the tasks' status), the meetings' room bookings, which agenda topics came from which app's item (with the link), the meetings' projects and customers, the organization name and the people they refer to. The suite's
dashboard exports the data of every app into one package and imports it into the apps of a new, empty installation;
the records keep their ids, so links between the apps keep working, and the links to tasks in the other apps are
moved to the new addresses. Demo data, passwords, sessions and tokens are not moved. People are matched by email
address and sign in to the new installation with single sign-on as before. See the
[suite's README](https://github.com/JSP-IT/jsp-business-suite#readme) and the
[API reference](docs/api.md#business-suite-export-and-import).

### Action items as tasks in other apps

With `SUITE_TASK_URLS` set (the suite sets Business Checklists and Employee Onboarding) and single sign-on on,
editors and administrators see **Send as a task** on each action item of a meeting. The dialog lists, per app,
where a task can go: in Business Checklists a new one-off checklist, in Employee Onboarding the onboarding plans in
progress that the person may add tasks to. After the person picks one and confirms, the other app creates the task
with the action item's text (the title shortened to 160 characters, the full text in its details), deadline,
responsible person (by email: the linked user's, or that of a participant with the same name) and a link back to
the meeting. The action item then shows **Sent to Business Checklists** (or the other app's name) with a link to
the task, also in the action item list. Sending again to the same app gives the same task.

- **The task's status.** When an editor opens a meeting's action items or the action item list, the app asks the
  other apps how the tasks are doing and shows it next to the link: **Not done yet**, **Done** with the date, or
  **Cancelled**. When the task is done there, the action item becomes done too, once: a person who opens it again
  here keeps it open. Each task is asked about at most once a minute, and only until it is done or cancelled. An app
  whose version does not tell the status shows none, and an app that cannot be reached changes nothing.

- **The person's own rights.** The app's server calls the other app with the signed-in person's own access token,
  and the other app applies the person's own role there. There are no service accounts or secrets shared between
  the apps. An app where the person has no role, or may not add tasks, is left out of the dialog.
- **Tokens stay on the server.** At single sign-on the app keeps the person's access token, refresh token and the
  access token's expiry with the session in the database, encrypted with a key derived from the session cookie's
  random token, which only the browser holds. They are never sent to the browser or logged, and they are deleted
  when the person signs out or the session ends. Before a call, an access token that expires within 30 seconds is
  refreshed at the provider with the app's client id and secret, once per session even for parallel calls. They
  are kept only when `SUITE_TASK_URLS`, `SUITE_BOOKING_URL`, `SUITE_AGENDA_URLS`, `SUITE_PROJECTS_URL`, `SUITE_DIRECTORY_URL`
  or `SUITE_URL` is set.
- **Sign in again.** A session from before version 0.5.0, a password session, or a session whose refresh fails
  gets a "sign in again" note with a link in the dialog; nothing else on the page changes.
- **Failures stay local.** Each call has a time limit of 5 seconds and the apps are asked in parallel. An app that
  is not reachable is named in a note; the others work as usual. Answers from the other apps are checked for their
  shape, their text is shown as plain text, and only `http` and `https` links are followed.
- The Today feed and agenda of this app are unchanged. See the [API reference](docs/api.md#action-items-as-tasks-in-other-apps).

### Meeting rooms from Office Booking

With `SUITE_BOOKING_URL` set (the suite sets Office Booking) and single sign-on on, the details of a meeting have a
**Meeting room** section. Editors and administrators choose **Book a room**: the dialog lists Office Booking's meeting
rooms with whether each is free for the meeting's time, their seats, and Office Booking's reason when a room cannot
be booked (already booked, closed, too small and so on). The person picks a free room and confirms. The meeting then
shows the room in its header and its details, with a link to the booking in Office Booking, and Office Booking shows
the meeting as the booking's source, with a link back.

- **The meeting's time.** The room is booked for the meeting's start and end time on its date, in the server's time
  zone (`TZ`), widened to Office Booking's 15-minute steps: 10:10–10:50 books 10:00–11:00. A meeting needs a start
  and an end time first, and changes to the meeting must be saved before booking.
- **The booking follows the meeting.** Changing the meeting's date, time or title changes the booking; cancelling the
  meeting, or removing its time, cancels the booking. **Cancel the booking** cancels it without changing the meeting,
  and deleting the meeting cancels it too.
- **The person's own rights.** The booking is made with the signed-in person's own access token, so it is that
  person's own booking in Office Booking, under its rules (opening hours, booking horizon, longest booking, capacity,
  no overlaps) and with the person's rights there. Office Booking shows a booking only to the person who made it and
  to its administrators, so when someone else changes the meeting, the page says who can bring the booking in step.
- **Failures stay local.** Each call has a time limit of 5 seconds. When Office Booking cannot be reached or refuses a
  change, the meeting keeps its change and the booking shows that it is out of step, with Office Booking's reason and
  **Try again**. A booking that cannot be cancelled when its meeting is deleted is named, with its link, so that it
  can be cancelled in Office Booking. Repeated requests never book twice (an idempotency key per meeting and booking).
- **Moving.** The suite's export and import keep the booking with the meeting and move its link to Office Booking's
  new address. See the [API reference](docs/api.md#meeting-rooms-from-office-booking).

### Agenda topics from other apps

With `SUITE_AGENDA_URLS` set (the suite sets its other apps) and single sign-on on, editors and administrators see
**Add from other apps** under a meeting's agenda. The dialog lists the upcoming items of the other apps that the
person can see there, grouped by app, each with its title, date and details: contract notice periods and end dates,
document renewals, loans that are due back or late, open handover follow-ups, checklist deadlines, bookings and so
on, whatever each app's agenda gives the person. The person ticks the ones to discuss and chooses **Add to the
agenda**: each becomes a topic at the end of the agenda, with the item's title and **From Contract Reminder** (or the
other app's name) linking to the item in its app.

- **Which days.** From today to two weeks after the meeting (for a meeting in the past, from its own day), at most
  92 days: for a meeting far ahead, the 92 days that end two weeks after it. Days are those of the server's time zone
  (`TZ`).
- **Never twice.** A topic remembers its app and the item's id, so the same item is added to a meeting only once: the
  dialog shows it as already on the agenda, and adding it again changes nothing. The topic can be renamed, moved and
  given a presenter, a duration and minutes like any other; saving the agenda keeps its source. A copy of the meeting
  keeps the topics' sources too.
- **What the other app says now.** Only the app and the item's id go from the browser to this app's server, which
  asks the app again and takes the title and link from its answer, so an item that is gone is not added.
- **This app's own items are left out.** Its own meetings and action items are already here.
- **The person's own rights, failures stay local.** The other apps are asked in parallel from this app's server with
  the person's own access token, like [tasks in other apps](#action-items-as-tasks-in-other-apps), each with a time
  limit of 5 seconds. An app that is not reachable is named in the dialog and the others are listed as usual; an app
  where the person has no role, or whose version has no agenda, is left out. Changes to the agenda must be saved
  before adding, so that nothing typed is lost. A password session, or one whose sign-in for the other apps has
  ended, gets a "sign in again" note with a link.
- **Untrusted answers.** The answers are checked for their shape, types and lengths, their text is shown as plain
  text, and a link is kept only when it is `http` or `https` and points to the app's own address: its address in
  `SUITE_AGENDA_URLS`, or its host name in the suite next to this app's public address (`contracts.example.com` next
  to `meetings.example.com`, or `acme-contracts.example.com` next to `acme-meetings.example.com`). A topic whose link was not kept shows the app's name without a link.
- **Moving.** The suite's export and import keep each topic's source and move its link to the app's new address. The
  example data has one topic from Contract Reminder. It links to the example contract there when the suite has given the
  address (`PUT /api/suite/demo/links`), and works without that app too. See the
  [API reference](docs/api.md#agenda-topics-from-other-apps).

### The project and the customer of a meeting

With `SUITE_PROJECTS_URL` or `SUITE_DIRECTORY_URL` set and single sign-on on, the details of a meeting have a **Project** or
a **Customer** section. Editors and administrators search the other app and choose one. The meeting then shows it in its
header and details with a link, the exported minutes have its name, and the search of the meetings finds it. Each works
without the other. Customers can be chosen from Customer Management, Quotation Calculator and Contract Reminder.

- **What is kept.** The app, the id, the name and the link, and of a customer the business ID. Changes made later in
  the other app do not change the meeting; choose the record again to get them. A copy of the meeting keeps both.
- **What the other app says now.** Only the ids and the words of the search go from the browser to this app's server,
  which asks the app again and takes the name and the link from its answer.
- **The person's own rights, failures stay local.** The apps are asked in parallel with the person's own access token, each
  with a time limit of 5 seconds. One that is not reachable is named, and the others can be used. Editors see here the
  projects and customers they see there, but the name in a meeting is shown to everyone who can open the meeting.
- **Untrusted answers.** They are checked like those of [agenda topics](#agenda-topics-from-other-apps), and a link to
  another address than the app's own is left out.
- **Links back.** Customer Management can show a customer's meetings: those that refer to it, and those whose customer has the
  same business ID. Project Management does not show meetings.
- **Milestones as topics.** With its address in `SUITE_AGENDA_URLS`, the agenda items of Project Management can be added
  as topics like those of the other apps.
- **Removing.** An editor can remove the project and the customer also when the setting is no longer there.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- "JSON over HTTPS<br/>session cookie + CSRF header" --> S[Node.js server<br/>Fastify]
  S --> V[Zod validation]
  S --> A[Auth: sessions, roles,<br/>rate limiting]
  S --> M[Meeting service]
  M --> D[(SQLite<br/>node:sqlite)]
  S --> E[Exports:<br/>PDF pdfkit / Markdown]
```

- **Client** (`client/`): React 19 single-page app built with Vite. React Router for navigation, a small typed
  i18n layer (`client/src/i18n`), CSS custom properties for the light and dark themes, lucide icons. No inline
  styles or scripts, so it runs under a strict Content-Security-Policy.
- **Server** (`server/`): Node.js 24 with Fastify. Each route validates its input with Zod, checks the role and
  calls `MeetingService`/`TemplateService`, which use prepared SQL statements on the built-in `node:sqlite`
  module (no native add-ons). The server also serves the built client.
- **Database**: one SQLite file in WAL mode with foreign keys on. Schema changes are numbered SQL files in
  `server/src/db/migrations`, applied automatically at start-up, each in a transaction, and recorded in
  `schema_migrations`.
- **Exports**: Markdown is generated with escaping of user text; PDFs are drawn with pdfkit using the built-in
  Helvetica fonts, which cover Finnish characters and the euro sign.

```
meeting-minutes/
├── client/            React web client (Vite)
│   ├── src/pages/     Dashboard, meetings, meeting editor, actions, templates, users, settings
│   ├── src/i18n/      English and Finnish messages
│   └── test/          Component and page tests (Vitest, Testing Library)
├── server/            Fastify API and static file server
│   ├── src/db/        SQLite connection and migrations
│   ├── src/routes/    HTTP routes
│   ├── src/services/  Meetings, agendas, decisions, action items, templates
│   ├── src/export/    PDF and Markdown renderers
│   └── test/          Unit and integration tests
├── scripts/           License check, screenshots, build helpers
└── docs/              API reference, draft minutes file, dependency licenses, screenshots
```

**Data model:** `meetings` have `agenda_items`, `participants`, `decisions` and `action_items`. Decisions and
action items can point to an agenda item; an agenda item added from another app keeps that app and the item's id and
link; a meeting made from draft minutes keeps the application and the draft's id; `action_item_tasks` records where an action item was sent as a task, and `meeting_bookings` a meeting's room
booking in Office Booking.
`templates` have `template_agenda_items`. `users` and `sessions` handle sign-in; `settings` holds the organization
name. Whether an action item is overdue is computed from its deadline
and the server's current date, not stored.

## Security

- Single sign-on uses the authorization code flow with PKCE, `state` and `nonce`; ID tokens are checked for their
  signature, issuer, audience, expiry and nonce. The suite endpoints (summary, feed, agenda, notifications, customer
  records, demo data, export and import) accept only signed access tokens for the app's client. Users created by single sign-on have no
  usable password.
- Starting single sign-on and its callback (120 requests a minute), each suite endpoint (600 a minute) and the suite
  bar's routes (600 a minute) are rate-limited per client address; too many requests get 429 with `Retry-After`.
- With `SUITE_TASK_URLS`, `SUITE_BOOKING_URL`, `SUITE_AGENDA_URLS`, `SUITE_PROJECTS_URL`, `SUITE_DIRECTORY_URL` or `SUITE_URL` (and single sign-on), the person's provider tokens are kept with the session, encrypted (AES-256-GCM) with a key
  derived from the session cookie's token, so a copy of the database alone does not reveal them. They never reach
  the browser or the logs and are deleted with the session.
- Passwords are hashed with scrypt (N=2¹⁷, r=8, p=1) and a random salt; minimum length 10 characters.
- Sessions use a random 256-bit token in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production). Only
  the token's SHA-256 hash is stored. Sessions expire after inactivity and after a maximum age, and end when a
  user is disabled, their role changes or their password is reset.
- Failed sign-ins are rate-limited per IP address and per account. Unknown accounts take as long to check as
  real ones.
- Every state-changing request needs the `X-Requested-With: meeting-minutes` header, which browsers cannot send
  cross-site without CORS (not enabled), on top of the `SameSite=Strict` cookie.
- All input is validated (types, lengths, dates, times, ids, control characters); SQL uses bound parameters only;
  search wildcards are escaped.
- Strict security headers: Content-Security-Policy without inline scripts or styles, `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy: no-referrer`, HSTS when cookies are `Secure`; API responses are `no-store`.
- The database file is created with `0600` permissions. Meeting data stays on your server, except what people
  send to the [other applications](#integrations-with-other-jsp-it-applications) you have connected. In
  [isolated mode](#isolated-mode) the server opens no connections at all.

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and the deployment recommendations.

## Backup and restore

The whole state is the SQLite database. Back it up while the app runs with SQLite's online backup:

```bash
sqlite3 data/meeting-minutes.db ".backup 'backup-$(date +%F).db'"
# Docker (writes /data/backup.db inside the volume):
docker compose exec meeting-minutes node -e "new (require('node:sqlite').DatabaseSync)('/data/meeting-minutes.db').exec(\"VACUUM INTO '/data/backup.db'\")"
```

To restore, stop the app and replace the database file (remove any `-wal` and `-shm` files next to it).
Backups contain confidential meeting data: store them encrypted.

## Development

```bash
npm ci
npm run dev        # API on :3000 (watch mode) and Vite on :5173 with an /api proxy
npm test           # server and client tests
npm run lint
npm run typecheck
npm run licenses   # production dependency license check
```

- Server tests (`server/test`): unit tests for validation, dates, passwords, exports and migrations, and
  integration tests that drive the HTTP API end to end, including the full acceptance flow (create a meeting,
  record decisions, assign and complete action items, export PDF and Markdown), roles, sessions and CSRF, and
  single sign-on and the suite summary, feed, agenda, demo data, export and import (a full round trip into an empty
  app) against a fake OpenID Connect provider that runs inside the tests (no network access).
- Client tests (`client/test`): translations, accessible components and page behaviour with a mocked API.
- Screenshots: `npm run seed && npm start`, then `node scripts/screenshots.mjs http://localhost:3000` (uses an
  installed Edge or Chrome through `playwright-core`). Give a second instance seeded with `--lang fi` (its own
  `DATABASE_PATH` and `PORT`) as a second address to also take the Finnish set into `docs/screenshots/fi/` with
  the same file names and the Finnish dark-theme images, for example
  `node scripts/screenshots.mjs http://localhost:3000 http://localhost:3001`. The pictures of a meeting's
  project and customer need no other apps: the script gives the browser invented answers in place of theirs. The picture of
  importing draft minutes uses a file that the script makes, and nothing is saved.

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). All production dependencies use MIT-compatible licenses (MIT, ISC, BSD-3-Clause, BlueOak-1.0.0);
CI checks this on every change. See [docs/dependency-licenses.md](docs/dependency-licenses.md).
