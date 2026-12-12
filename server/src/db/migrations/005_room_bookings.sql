-- A meeting room booked from Office Booking (SUITE_BOOKING_URL) for a meeting: at most one per meeting. The row stays
-- when the booking is cancelled, so that `attempt` (part of the Idempotency-Key) grows for the next booking. `sync`
-- tells that a change of the meeting has not reached Office Booking yet ('update' or 'cancel'), with the reason in
-- `sync_error` and Office Booking's message in `sync_message`. Deleted with the meeting.
CREATE TABLE meeting_bookings (
  meeting_id        INTEGER PRIMARY KEY REFERENCES meetings (id) ON DELETE CASCADE,
  booking_id        TEXT    NOT NULL,
  booking_url       TEXT    NOT NULL DEFAULT '',
  resource_id       TEXT    NOT NULL,
  resource_name     TEXT    NOT NULL,
  resource_location TEXT    NOT NULL DEFAULT '',
  start_at          TEXT    NOT NULL,
  end_at            TEXT    NOT NULL,
  status            TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  attempt           INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  sync              TEXT    NOT NULL DEFAULT 'ok' CHECK (sync IN ('ok', 'update', 'cancel')),
  sync_error        TEXT    NOT NULL DEFAULT '',
  sync_message      TEXT    NOT NULL DEFAULT '',
  booked_at         TEXT    NOT NULL,
  booked_by         INTEGER REFERENCES users (id) ON DELETE SET NULL
);
