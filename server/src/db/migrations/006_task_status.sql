-- The status of action items sent as tasks to other JSP-IT Business Suite apps, from their GET /api/suite/tasks?ids=.
-- task_status: '' until the app has told it (or when it does not offer the status), else open, done or cancelled.
-- task_done_at: when the task was done there. status_checked_at: when the app was last asked, so that each task is
-- asked about at most once a minute. done_applied: 1 once the task's "done" has marked the action item done; it is
-- never applied again, so a person who opens the action item again keeps it open.
ALTER TABLE action_item_tasks ADD COLUMN task_status TEXT NOT NULL DEFAULT '' CHECK (task_status IN ('', 'open', 'done', 'cancelled'));
ALTER TABLE action_item_tasks ADD COLUMN task_done_at TEXT;
ALTER TABLE action_item_tasks ADD COLUMN status_checked_at TEXT;
ALTER TABLE action_item_tasks ADD COLUMN done_applied INTEGER NOT NULL DEFAULT 0 CHECK (done_applied IN (0, 1));
