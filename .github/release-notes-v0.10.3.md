Meeting Minutes 0.10.3 fixes a mix-up between tasks. Updating is worth it if you send action items to other apps of JSP-IT Business Suite or book rooms from meetings.

## Fixed

- A new action item sent as a task could be linked to the old task of a deleted action item, and be marked done when that one was. The same could happen to a meeting's room booking.
- Action items sent earlier keep their tasks. A link that is already wrong is not corrected: make the action item again and send it.

## Changed

- The example data that JSP-IT Business Suite adds is now about one example company in every app, with the same people, rooms and customers.

## Upgrading

Pull the new image and restart the container, or replace the application. No new settings. The database is updated by itself at the start; take a backup first, as before every update. JSP-IT Business Suite uses the image tag `:0.10`, so `docker compose pull && docker compose up -d` there brings this version.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.10.3.tar.gz` and `meeting-minutes-v0.10.3.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.10.3`.
