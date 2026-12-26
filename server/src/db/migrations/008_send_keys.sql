-- SQLite gives the number of a deleted newest row to the next one, so a number alone does not tell two action items
-- or meetings apart over time. The Idempotency-Key of a sent task and of a room booking was made of the number: a new
-- action item could get the task of a deleted one. Each action item and meeting now has a random part of its own for
-- the key. '' keeps the earlier key for those already sent or booked, so that sending again gives the same task.
ALTER TABLE action_items ADD COLUMN send_key TEXT NOT NULL DEFAULT '';
UPDATE action_items SET send_key = lower(hex(randomblob(4)))
 WHERE id NOT IN (SELECT action_item_id FROM action_item_tasks);
CREATE TRIGGER action_items_send_key AFTER INSERT ON action_items BEGIN
  UPDATE action_items SET send_key = lower(hex(randomblob(4))) WHERE id = NEW.id;
END;

ALTER TABLE meetings ADD COLUMN send_key TEXT NOT NULL DEFAULT '';
UPDATE meetings SET send_key = lower(hex(randomblob(4)))
 WHERE id NOT IN (SELECT meeting_id FROM meeting_bookings);
CREATE TRIGGER meetings_send_key AFTER INSERT ON meetings BEGIN
  UPDATE meetings SET send_key = lower(hex(randomblob(4))) WHERE id = NEW.id;
END;
