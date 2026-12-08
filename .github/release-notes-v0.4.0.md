Meeting Minutes 0.4.0 lets [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) fill the app with example data and remove it again, and gives the suite each person's agenda over a range of days.

## Highlights

- **Suite agenda endpoint** `GET /api/suite/agenda?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<IANA zone>`: your meetings and your own action items that are due, for every day of the range (up to 92 days), with the same items and ids as the dashboard's feed. The base for showing every app's deadlines in Business Calendar and in a personal calendar subscription.
- **Demo data endpoint** `GET`, `POST` and `DELETE /api/suite/demo`: an administrator adds an example company ("Example Ltd" or "Esimerkki Oy") with five demo people, three meeting templates, 16 meetings with minutes and decisions, and 21 action items, in English or Finnish, with dates around today. The administrator takes part in the meetings and has action items of their own, so the suite's numbers, feed and agenda show something right away.
- **Removable without a trace**: every row the demo adds is marked in the database, and removing the demo deletes exactly those rows. Real meetings that use a demo template or name a demo person keep their data and only lose the link.
- **Demo people cannot sign in**: they have `.invalid` email addresses, no password and are disabled, and single sign-on never links anyone to them.

## Upgrading

Nothing to do. A database migration marks existing data as real when the app starts. Both endpoints need single sign-on like the suite summary; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.4.0.tar.gz` and `meeting-minutes-v0.4.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.4.0`.
