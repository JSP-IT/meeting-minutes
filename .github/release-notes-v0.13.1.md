Meeting Minutes 0.13.1 fixes the links to the other apps of Business Suite for installations whose addresses have a common beginning.

## Fixed

- Links to the other apps also work when the addresses of the apps have a common beginning, such as `acme-meetings.example.com` and `acme-contracts.example.com`. They were left out before. With other addresses, such as `meetings.example.com`, nothing changes.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. There are no new settings, and the database does not change.

Business Suite 0.23 gets this version with `docker compose pull && docker compose up -d`.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.13.1.tar.gz` and `meeting-minutes-v0.13.1.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.13.1`.
