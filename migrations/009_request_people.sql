-- Render request people and notifications, phase 11: send a request to named @corehome.com people
-- (by email, so people who haven't signed in yet can be invited), and record what each person was
-- told. Spec: docs/15-render-request-v2.md. Run after 008.
-- Run: npm run db:migrate:people (remote) or npm run db:migrate:people:local

CREATE TABLE IF NOT EXISTS request_people (
  request_id TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  level      TEXT NOT NULL DEFAULT 'edit',
  added_by   TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  added_at   TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (request_id, email)
);
CREATE INDEX IF NOT EXISTS idx_request_people_email ON request_people (email);

CREATE TABLE IF NOT EXISTS notifications (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL,
  kind         TEXT NOT NULL,
  request_id   TEXT REFERENCES render_requests(id) ON DELETE CASCADE,
  item_id      TEXT REFERENCES request_items(id) ON DELETE SET NULL,
  actor_id     TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  note         TEXT,
  -- One "sent" per person per request, however often it's retried; NULL for repeatable events.
  dedupe_key   TEXT UNIQUE,
  -- sent | skipped (no email set up, or local development) | failed
  email_status TEXT,
  emailed_at   TEXT,
  read_at      TEXT,
  created_at   TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_email ON notifications (email, created_at);
