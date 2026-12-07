Meeting Minutes 0.3.0 puts each person's meetings and action items for the day on the [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard's "Today" feed.

## Highlights

- **Suite feed endpoint** `GET /api/suite/feed`: the day's items and today's activity for the JSP Business Suite dashboard feed.
- **Your meetings**: the meetings of the day that you take part in, with start and end time and location. Meetings without a start time are shown for the whole day.
- **Your action items**: your own action items that are due on the day and not done.
- **Done today**: action items marked done during the day that are yours or come from your meetings.
- The suite chooses the day and its time zone (`?date=2026-12-07&tz=Europe/Helsinki`); meeting times are read in the server's time zone (`TZ`) and shown in the suite's.

## Upgrading

Nothing to do. The feed uses the existing data and needs single sign-on like the suite summary; without it the app works exactly as before. Set `TZ` to the time zone your meeting times are in, if you have not already.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.3.0.tar.gz` and `meeting-minutes-v0.3.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.3.0`.
