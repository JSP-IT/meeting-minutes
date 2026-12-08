-- Calls to other JSP-IT Business Suite apps (SUITE_TASK_URLS).
-- The person's access token, refresh token and the access token's expiry, kept with a single sign-on session. They
-- are encrypted with a key derived from the raw session token, which only the browser's cookie holds, so a copy of
-- the database alone does not reveal them. Deleted with the session.
ALTER TABLE sessions ADD COLUMN provider_tokens TEXT NOT NULL DEFAULT '';

-- Action items sent as tasks to another app: one row per action item and app. Sending again to the same app returns
-- the same task there (idempotency key) and updates this row. Deleted with the action item.
CREATE TABLE action_item_tasks (
  action_item_id INTEGER NOT NULL REFERENCES action_items (id) ON DELETE CASCADE,
  app            TEXT    NOT NULL,
  app_name       TEXT    NOT NULL,
  task_id        TEXT    NOT NULL,
  task_url       TEXT    NOT NULL DEFAULT '',
  sent_at        TEXT    NOT NULL,
  sent_by        INTEGER REFERENCES users (id) ON DELETE SET NULL,
  PRIMARY KEY (action_item_id, app)
);
