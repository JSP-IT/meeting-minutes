-- Demo data of JSP Business Suite (/api/suite/demo). Every row the demo adds has demo = 1, so that removing the demo
-- deletes exactly those rows and nothing else. Rows people add or edit in the app stay demo = 0.
ALTER TABLE users ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE settings ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE templates ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE template_agenda_items ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE meetings ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE participants ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE agenda_items ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE decisions ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
ALTER TABLE action_items ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
CREATE INDEX users_demo ON users (demo) WHERE demo = 1;
CREATE INDEX templates_demo ON templates (demo) WHERE demo = 1;
CREATE INDEX meetings_demo ON meetings (demo) WHERE demo = 1;
CREATE INDEX participants_demo ON participants (demo) WHERE demo = 1;
CREATE INDEX agenda_items_demo ON agenda_items (demo) WHERE demo = 1;
CREATE INDEX decisions_demo ON decisions (demo) WHERE demo = 1;
CREATE INDEX action_items_demo ON action_items (demo) WHERE demo = 1;
