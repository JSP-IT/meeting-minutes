Meeting Minutes 0.10.0 brings Finnish sample data and names the other JSP-IT Business Suite apps consistently in every language.

## Added

- **Finnish sample data**: `seed-cli --lang fi` (or `SEED_LANG=fi`; `npm run seed -- --lang fi` from source) loads the same templates, meetings, agenda items, decisions and action items as the English sample data, with the same dates, people and states, in Finnish, and gives the sample accounts the Finnish interface. Without the option the sample data stays English.
- Finnish versions of the screenshots in `docs/screenshots/fi/`.

## Fixed

- The other apps of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) are named by their English product names in every language, as in the suite and the other apps: in Finnish the "Lähetä tehtäväksi" dialog no longer calls Employee Onboarding "Perehdytys". The same applies to where an action item was sent, the sources of agenda topics and the suite notifications about tasks done in other apps, also for names stored by earlier versions.

## Upgrading

Pull the new image and restart the container, or replace the server and web client from the archives. No new settings and no database changes.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.10.0.tar.gz` and `meeting-minutes-v0.10.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.10.0`.
