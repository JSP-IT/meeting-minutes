Meeting Minutes 0.11.0 fits Business Suite 0.19.0: one language and one sign-out in the whole suite, the same link back in every header, and a more complete **Today** on the dashboard. Without the suite the app works as before, and it can also be isolated from all networks.

## Added

- **Isolated mode** (`ISOLATED_MODE=true`) for an installation without internet or one that is kept apart from every other system: the app makes no connections to other servers, whatever the other settings say. Single sign-on and the suite features (also tasks in other apps, room bookings and agenda topics from other apps) are off, people sign in with passwords, and administrators see a badge on every page and a notice under *Settings*. When everyone has used single sign-on, the setup page gives an administrator a password with a code from the server's log.
- In the example data that Business Suite adds, the agenda topic from Contract Reminder can link to the example contract there. The suite gives the address.
- Today on the Business Suite dashboard can tell your own meetings and action items from those of others.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this app stayed signed in, also for the next person at a shared computer. Those who run single sign-on without the suite set the back-channel logout address at their provider. It works for sign-ins made after the update.

## Changed

- In Finnish, this app and the others of Business Suite are called by their Finnish names everywhere, as here *Kokousmuistio*. Earlier the names were partly in English.
- In the lists of other apps, the names of Staff Manager and Timesheet no longer have *JSP-* in front of them.
- The link back to Business Suite is always in the header and says **Business Suite**, also on a phone, where it was only in the menu. The other texts of the app call the suite by the same name.

## Fixed

- The app follows the language chosen in Business Suite. It opened in its own older language. The language you choose here now also holds on the dashboard and in the other apps.
- Today on the Business Suite dashboard gets the same overdue action items and the same coming meetings that this app counts. It had only your own, although the numbers beside it were everyone's. Overdue action items are now marked as overdue and not only as due. Calendar subscriptions have the same items as before.
- On small screens the ends of the rows on the *Users* and *Meetings* pages, such as the buttons, could be outside the screen, and the page could scroll sideways. Everything now fits, or the table scrolls by itself.
- On the narrowest phones the date and the time of a new meeting were on top of each other.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. `ISOLATED_MODE` is a new, optional setting; without it nothing changes.

Business Suite 0.19.0 uses this version. Update there the whole suite and run its `upgrade.sh`, which makes signing out reach every app; an older suite stays with version 0.10.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.11.0.tar.gz` and `meeting-minutes-v0.11.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.11.0`.
