Meeting Minutes 0.7.0 works hand in hand with the other apps of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite): it books a meeting room from Office Booking for a meeting, and it follows the action items sent as tasks to Business Checklists and Employee Onboarding until they are done. Both are optional; without them the app works exactly as before.

## Highlights

- **Book a room**: on a meeting's details, editors choose **Book a room** and pick from Office Booking's meeting rooms, each shown with its seats and whether it is free for the meeting's time (and if not, why). The room is booked for the meeting's time, widened to Office Booking's 15-minute steps, as the person's own booking under Office Booking's rules.
- **Linked both ways**: the meeting shows the room in its header and details, with a link to the booking; Office Booking shows the meeting as the booking's source, with a link back.
- **The booking follows the meeting**: a new date, time or title changes the booking; cancelling the meeting, removing its time or deleting it cancels the booking. When Office Booking cannot be reached or refuses a change, the meeting keeps its change and the booking shows that it is out of step, with the reason and **Try again**. Repeated requests never book twice.
- **Status of sent tasks**: an action item sent as a task shows how the task is doing in the other app: not done yet, done (with the date) or cancelled. When the task is done there, the action item becomes done too, once; a person who opens it again keeps it open. Each task is asked about at most once a minute, and only until it is finished.
- **The person's own rights**: both features call the other apps with the signed-in person's own access token. There are no service accounts.
- **Moving**: the suite export and import keep the room bookings and the tasks' status, and move the booking links to the new addresses. Documents exported by version 0.6.0 import as before.
- Finnish and English, light and dark themes.

## Upgrading

Set `SUITE_BOOKING_URL` to Office Booking's internal base URL to book rooms (JSP-IT Business Suite does this for you); it needs single sign-on and Office Booking 0.6.0 or later. The task status needs Business Checklists 0.7.0 and Employee Onboarding 0.7.0 or later; with older versions the status is simply not shown. Two database migrations add the room bookings table and the task status columns; they run automatically at start-up.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.7.0.tar.gz` and `meeting-minutes-v0.7.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.7.0`.
