First release of Meeting Minutes: a lightweight, self-hosted application for meeting minutes, decisions and action items for small and medium-sized businesses. It runs on your own server with a single SQLite file and needs no external services.

## Highlights

- **Meetings from start to finish:** plan a meeting from a template, invite participants, write minutes under each agenda item, record decisions and assign action items with responsible persons and deadlines.
- **Follow-up:** a dashboard and an action item list show what is open, due soon and overdue across all meetings. Tick items off as they are done.
- **Professional exports:** download meeting minutes as an A4 PDF or as Markdown, in Finnish or English, with your organization name.
- **Find past meetings:** search titles, agendas, minutes, decisions and participants, and filter by status, date range and archive state. Duplicate a meeting to start the next one.
- **Finnish and English, light and dark:** each user picks their language and theme. The layout works on phones, tablets and desktops.
- **Accessible:** keyboard-operable, labelled forms, visible focus, and statuses shown with text and icons, not colour alone.

## Security

- Sign-in with scrypt-hashed passwords, rate limiting and server-side sessions in `HttpOnly`, `SameSite=Strict` cookies.
- Three roles (viewer, editor, administrator) enforced by the server.
- CSRF protection, strict Content-Security-Policy and validation of every input.
- No telemetry and no external AI or paid services; meeting data stays on your server.

## Getting started

- Docker: `docker compose up -d --build`, then open http://localhost:3000 and create the first administrator.
- From this release: download `meeting-minutes-v0.1.0.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- Sample data for a quick tour: `npm run seed` (see the README for the demo accounts; do not use them in production).

## Assets

- `meeting-minutes-v0.1.0.tar.gz` and `meeting-minutes-v0.1.0.zip`: built server and web client.
- `SHA256SUMS`: checksums of the archives.

See the README for configuration, roles, architecture and backups, and SECURITY.md for deployment recommendations.
