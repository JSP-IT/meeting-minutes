-- Initial schema for Meeting Minutes.
-- Dates are ISO 8601 strings: dates as YYYY-MM-DD, timestamps as UTC "YYYY-MM-DDTHH:MM:SS.sssZ".

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT    NOT NULL,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
  locale        TEXT    NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'fi')),
  disabled      INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  last_seen_at TEXT   NOT NULL,
  expires_at  TEXT    NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE templates (
  id               INTEGER PRIMARY KEY,
  name             TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  default_title    TEXT    NOT NULL DEFAULT '',
  default_location TEXT    NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);

CREATE TABLE template_agenda_items (
  id               INTEGER PRIMARY KEY,
  template_id      INTEGER NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  title            TEXT    NOT NULL,
  duration_minutes INTEGER
);
CREATE INDEX template_agenda_items_template ON template_agenda_items (template_id, position);

CREATE TABLE meetings (
  id          INTEGER PRIMARY KEY,
  title       TEXT    NOT NULL,
  meeting_date TEXT   NOT NULL,
  start_time  TEXT,
  end_time    TEXT,
  location    TEXT    NOT NULL DEFAULT '',
  description TEXT    NOT NULL DEFAULT '',
  notes       TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'held', 'cancelled')),
  archived_at TEXT,
  template_id INTEGER REFERENCES templates (id) ON DELETE SET NULL,
  created_by  INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
CREATE INDEX meetings_date ON meetings (meeting_date);

CREATE TABLE participants (
  id           INTEGER PRIMARY KEY,
  meeting_id   INTEGER NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  name         TEXT    NOT NULL,
  email        TEXT    NOT NULL DEFAULT '',
  role         TEXT    NOT NULL DEFAULT '',
  attendance   TEXT    NOT NULL DEFAULT 'invited' CHECK (attendance IN ('invited', 'present', 'absent', 'excused')),
  user_id      INTEGER REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX participants_meeting ON participants (meeting_id, position);

CREATE TABLE agenda_items (
  id               INTEGER PRIMARY KEY,
  meeting_id       INTEGER NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  position         INTEGER NOT NULL,
  title            TEXT    NOT NULL,
  presenter        TEXT    NOT NULL DEFAULT '',
  duration_minutes INTEGER,
  notes            TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX agenda_items_meeting ON agenda_items (meeting_id, position);

CREATE TABLE decisions (
  id             INTEGER PRIMARY KEY,
  meeting_id     INTEGER NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  agenda_item_id INTEGER REFERENCES agenda_items (id) ON DELETE SET NULL,
  position       INTEGER NOT NULL,
  text           TEXT    NOT NULL,
  created_at     TEXT    NOT NULL
);
CREATE INDEX decisions_meeting ON decisions (meeting_id, position);

CREATE TABLE action_items (
  id               INTEGER PRIMARY KEY,
  meeting_id       INTEGER NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  agenda_item_id   INTEGER REFERENCES agenda_items (id) ON DELETE SET NULL,
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  assignee_name    TEXT    NOT NULL DEFAULT '',
  assignee_user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  due_date         TEXT,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done')),
  completed_at     TEXT,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
CREATE INDEX action_items_meeting ON action_items (meeting_id);
CREATE INDEX action_items_status_due ON action_items (status, due_date);
