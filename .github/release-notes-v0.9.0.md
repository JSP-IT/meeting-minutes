Meeting Minutes 0.9.0 brings the other [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) apps' upcoming items to the agenda: a contract deadline, a document renewal or a loan that ends soon becomes a topic of the next meeting in a few clicks. The feature is optional; without the suite the app works exactly as before.

## Highlights

- **Add from other apps**: on a meeting's agenda, editors open "Add from other apps" and see the other apps' upcoming items from today to two weeks after the meeting, grouped by app with each item's date and detail. The picked items become topics at the end of the agenda, each with a "From <app>" link to the item in its app.
- **Never twice**: a topic remembers the app and the item, so the picker shows items already on the agenda as added, and the same item is never added to a meeting twice, even when two people add it at the same time.
- **One app down hides nothing else**: the apps are asked in parallel with the person's own access token, which never reaches the browser, and each waits at most 5 seconds. The picker names the apps it could not reach, leaves out the apps where the person has no role or that have no agenda yet, and asks the person to sign in again when needed.
- **Checked answers**: every answer is checked for its shape, lengths and dates and shown as plain text. A link is kept only when it points to that app's own address, and titles and links are always taken from the app on the server, never from the browser.
- **Moving keeps the sources**: the suite export and import, and duplicating a meeting, keep each topic's app and link.
- Finnish and English, light and dark themes, WCAG AA.

## Upgrading

Set `SUITE_AGENDA_URLS` to the internal base URLs of the apps whose upcoming items can become topics, comma separated (JSP-IT Business Suite does this for you); this app itself is left out when it is in the list. The feature needs single sign-on and apps that offer the suite's agenda endpoint. When none of `SUITE_URL`, `SUITE_TASK_URLS` and `SUITE_BOOKING_URL` was set before, the app keeps the person's tokens only from the next sign-in, and the picker asks people signed in before the upgrade to sign in again once. The database migration 007 runs on start and adds the source columns to agenda items.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.9.0.tar.gz` and `meeting-minutes-v0.9.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.9.0`.
