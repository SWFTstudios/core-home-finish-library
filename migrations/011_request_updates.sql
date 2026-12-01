-- Render request updates: what changed in a request after it was sent, and the updates that told
-- everyone on it. Edits still save to the one shared request straight away; this records each change
-- (field, before, after) until someone sends an update, which notifies everyone linked to the request.
-- Spec: docs/15-render-request-v2.md (phase 14). Run after 010.
-- Run: npm run db:migrate:updates (remote) or npm run db:migrate:updates:local

CREATE TABLE IF NOT EXISTS request_updates (
  id           TEXT PRIMARY KEY,
  request_id   TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  sent_by      TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  note         TEXT,
  change_count INTEGER NOT NULL DEFAULT 0,
  notified     INTEGER NOT NULL DEFAULT 0,
  sent_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_request_updates_request ON request_updates (request_id, sent_at);

CREATE TABLE IF NOT EXISTS request_changes (
  id         TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  -- What changed, e.g. "request:deadline", "item:<id>:finish", "item:<id>" (added or removed).
  change_key TEXT NOT NULL,
  -- No foreign key: a removed item's changes are kept, with its name.
  item_id    TEXT,
  item_name  TEXT,
  label      TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT,
  changed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- NULL until an update is sent; repeated edits to the same thing before then are merged.
  update_id  TEXT REFERENCES request_updates(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_request_changes_pending ON request_changes (request_id, update_id);
