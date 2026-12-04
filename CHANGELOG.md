# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - Unreleased

First release.

### Added

- Meetings with date, time, location, purpose, general notes and status (planned, held, cancelled); create, edit,
  duplicate, archive, restore and delete.
- Agenda items with presenter, duration and minutes, reorderable.
- Participants (users or external guests) with role and attendance.
- Decisions, optionally linked to an agenda item.
- Action items with responsible person, deadline, status and details; automatic overdue state; completion time.
- Action item list across meetings with pending, overdue, completed and "only mine" filters and search.
- Meeting search across titles, locations, agendas, minutes, decisions and participants, with status, date range
  and archive filters.
- Reusable meeting templates with default title, location, duration and agenda.
- PDF and Markdown export of meeting minutes in Finnish or English.
- Dashboard with upcoming meetings, action item statistics, overdue and own action items and recent decisions.
- Finnish and English user interface; light, dark and system themes; responsive layout.
- Sign-in with roles (viewer, editor, administrator), first-run setup, user management, profile and password
  change, organization name setting.
- SQLite storage with automatic migrations, sample data (`npm run seed`), Docker image and Compose example.
- Unit, integration and component tests; GitHub Actions CI with lint, type check, tests, build, license check,
  dependency audit and Docker smoke test; tag-triggered release workflow.

[Unreleased]: https://github.com/JSP-IT/meeting-minutes/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/JSP-IT/meeting-minutes/releases/tag/v0.1.0
