-- Meetings made from a file of another application (docs/minutes-draft.md): the application and the draft's id in the
-- file. '' in both for every other meeting. One draft becomes a meeting only once; deleting the meeting frees the id.
ALTER TABLE meetings ADD COLUMN source_app TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN source_id TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX meetings_source ON meetings (source_app, source_id) WHERE source_app <> '';
