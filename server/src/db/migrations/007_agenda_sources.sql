-- Agenda topics added from the upcoming items of other JSP-IT Business Suite apps (SUITE_AGENDA_URLS): the app's id
-- and name, the item's id in that app's agenda, and the link to the item (http(s), or '' without one). A topic added by
-- hand has source_app ''. The same item is on a meeting's agenda at most once.
ALTER TABLE agenda_items ADD COLUMN source_app TEXT NOT NULL DEFAULT '';
ALTER TABLE agenda_items ADD COLUMN source_app_name TEXT NOT NULL DEFAULT '';
ALTER TABLE agenda_items ADD COLUMN source_item_id TEXT NOT NULL DEFAULT '';
ALTER TABLE agenda_items ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX agenda_items_source ON agenda_items (meeting_id, source_app, source_item_id) WHERE source_app <> '';
