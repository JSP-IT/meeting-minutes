Meeting Minutes 0.5.0 sends action items as tasks to Business Checklists and Employee Onboarding in [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite). The suite is now called JSP-IT Business Suite (it was JSP Business Suite).

## Highlights

- **Send as a task**: on each action item of a meeting, editors choose where it goes in another app of the suite, such as a new one-off checklist in Business Checklists or an onboarding plan in Employee Onboarding, and confirm. The task gets the action item's text, deadline, responsible person and a link back to the meeting.
- **Sent to Business Checklists**: the action item then shows where it went, with a link to the task, on the meeting and in the action item list. Sending again to the same app gives the same task, and the action item's own status stays as it is.
- **Your own rights in every app**: the app calls the other apps with your own single sign-on access token, so your own role applies there. There are no service accounts and no secrets shared between the apps.
- **Tokens stay on the server**: your access and refresh tokens are kept with your session, encrypted, and refreshed when needed. They never reach the browser or the logs and are deleted when you sign out. If they cannot be refreshed, the dialog asks you to sign in again; nothing else on the page changes.
- **One app at a time**: each app is asked in parallel with a 5-second limit, and an app that is not reachable is named without hiding the others.

## Upgrading

Set `SUITE_TASK_URLS` to the internal base URLs of the apps that take tasks (JSP-IT Business Suite does this for you). It needs single sign-on; without it the app works exactly as before. A database migration adds the new column and table when the app starts. People who are signed in when you upgrade sign in again before they can send tasks.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.5.0.tar.gz` and `meeting-minutes-v0.5.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.5.0`.
