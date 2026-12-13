Meeting Minutes 0.8.0 brings the notifications of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) into the app: it tells the dashboard's notification bell what each person must do here, and shows the suite's bell and the administrators' messages on every page. Both are optional; without the suite the app works exactly as before.

## Highlights

- **Notifications for the suite's bell**: the dashboard learns about the person's own action items that are due within 3 days or late, and about tasks they sent to Business Checklists or Employee Onboarding that were done there. A late action item is a new notification, and so is one whose due date moved. Nothing the person did themselves is sent.
- **The bell in the app**: next to the link back to the dashboard (in the top bar on small screens) a bell shows the person's unread notifications in the whole suite and opens the dashboard's notification panel. Screen readers hear the count in words, and a polite announcement tells when it grows while the page is open.
- **Administrators' messages**: a service break or other notice from the suite's administrators appears as a banner at the top of the page, with "Notice" or "Warning" in words, "Read more" and "Dismiss". A dismissed message is gone in every app.
- **Never in the way**: the page asks its own server after it has appeared; the server asks the dashboard with the person's own access token, which never reaches the browser, waits at most 3 seconds and keeps the answer for a minute. When the dashboard is down or slow, the page simply shows the link back to the dashboard, as before.
- **Rate limits**: single sign-on, the suite endpoints and the suite bar are rate-limited per client address.
- Finnish and English, light and dark themes, WCAG AA.

## Upgrading

The suite bar needs `SUITE_URL` and single sign-on; set `SUITE_INTERNAL_URL` when the server reaches the dashboard at another address than the browser (JSP-IT Business Suite does this for you). The bell and the messages need the suite dashboard 0.11.0 or later. The app now keeps the person's tokens with the session also when only `SUITE_URL` is set, so people signed in before the upgrade see the bell after their next sign-in. No database migration.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.8.0.tar.gz` and `meeting-minutes-v0.8.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.8.0`.
