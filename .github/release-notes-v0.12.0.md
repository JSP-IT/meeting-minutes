Meeting Minutes 0.12.0 fits Business Suite 0.20.0: a meeting can have a project and a customer.

## Added

- **The project of a meeting**: with `SUITE_PROJECTS_URL` and single sign-on, editors choose the project in Project Management that a meeting is about. The meeting shows its name with a link, also in the exported minutes, and the search of the meetings finds it.
- **The customer of a meeting**: with `SUITE_DIRECTORY_URL` and single sign-on, editors choose the customer from Customer Management, Quotation Calculator or another app with a customer directory. Several addresses are separated by commas, and an app that does not answer does not hide the others.
- `GET /api/suite/customer-records` gives the meetings of a customer to Customer Management, also those that refer to the same customer in another app.
- The suite's export and import keep the project and the customer. Older files are read as before.
- Customer Management, Project Management and Invoicing have their Finnish names in Finnish.

## Security

- The library that finds the files of the web pages (glob 15.0.20) is updated to a version without a known fault.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. The new settings are optional; without them nothing changes.

Business Suite 0.20.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.11.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.12.0.tar.gz` and `meeting-minutes-v0.12.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.12.0`.
