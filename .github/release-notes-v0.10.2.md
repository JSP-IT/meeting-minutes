Meeting Minutes 0.10.2 shows the new apps of JSP-IT Business Suite by their names. Updating is worth it if you use the suite with JSP-StaffManager or JSP-Timesheet; otherwise it can wait.

## Changed

- The new apps of JSP-IT Business Suite are shown by their names, JSP-StaffManager and JSP-Timesheet, and not by their ids.
- Libraries: fastify 5.12.10 (the server), lucide-react 1.92.0 (the icons) and react-router 8.5.4.
- Development and test tools: Vite 8.4.4, ESLint 10.17.0, jsdom 31.3.0, Playwright 1.66.0, typescript-eslint 8.76.0 and type packages. They are not part of the application.

## Upgrading

Pull the new image and restart the container, or replace the application. No new settings and no database changes. JSP-IT Business Suite uses the image tag `:0.10`, so `docker compose pull && docker compose up -d` there brings this version.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.10.2.tar.gz` and `meeting-minutes-v0.10.2.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.10.2`.
