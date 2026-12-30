-- The project (Project Management, SUITE_PROJECTS_URL) and the customer (a customer directory, SUITE_DIRECTORY_URL) that a
-- meeting is about: the app and the record's id there, with a copy of its name and a link. '' in *_id: none.
ALTER TABLE meetings ADD COLUMN project_app TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN project_id TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN project_name TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN project_url TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN customer_app TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN customer_id TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN customer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN customer_business_id TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN customer_url TEXT NOT NULL DEFAULT '';
CREATE INDEX meetings_customer ON meetings (customer_id) WHERE customer_id <> '';
