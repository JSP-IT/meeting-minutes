Meeting Minutes 0.13.0 makes a meeting of draft minutes that were written with a language model, after a person has checked them.

## Added

- **A meeting from draft minutes.** *Meetings → Import a draft* reads a file that [AI Workflow Toolkit](https://github.com/JSP-IT/ai-workflow-toolkit) 0.4.0 has saved: the topics, decisions, action items and names. Editors see it all first, correct it or leave something out, and get a planned meeting. Nothing is saved before that.
- Names are only texts. If exactly one person has the same name, the page proposes them, and nobody is connected without your choice. No message is sent to anyone.
- A draft becomes a meeting only once. The suite's export and import remember it too, and older files are read as before.

AI Workflow Toolkit is optional. There is no connection and no setting: a person moves the file. The format is in [docs/minutes-draft.md](https://github.com/JSP-IT/meeting-minutes/blob/v0.13.0/docs/minutes-draft.md).

## Fixed

- `npm run seed -- --lang fi` gives the Finnish sample data again.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. There are no new settings.

Business Suite 0.23.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.12.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.13.0.tar.gz` and `meeting-minutes-v0.13.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.13.0`.
