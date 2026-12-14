Meeting Minutes 0.10.1 makes the English sample data English throughout.

## Fixed

- The English sample data had one meeting in Finnish: the management team's monthly meeting, with its template, agenda, notes, decision and action items. It is now in English, so the dashboard and the action item list show only English with the English sample data. The Finnish sample data is unchanged, and both are still the same data with the same dates, people and states. The README screenshots that showed the Finnish meeting are retaken.

## Upgrading

Pull the new image and restart the container, or replace the server and web client from the archives. No new settings and no database changes. Sample data already loaded is not changed; remove it and load it again to get the English texts.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.10.1.tar.gz` and `meeting-minutes-v0.10.1.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.10.1`.
