-- Render request status, phase 5: comments can be about one item, can ask PD for information, and
-- can be marked resolved. Item statuses (incl. "Changes Requested") are checked in code.
-- Spec: docs/15-render-request-v2.md. Run after 007.
-- Run: npm run db:migrate:status (remote) or npm run db:migrate:status:local

ALTER TABLE request_comments ADD COLUMN item_id TEXT REFERENCES request_items(id) ON DELETE SET NULL;
ALTER TABLE request_comments ADD COLUMN needs_info INTEGER NOT NULL DEFAULT 0;
ALTER TABLE request_comments ADD COLUMN resolved_at TEXT;
CREATE INDEX IF NOT EXISTS idx_request_comments_item ON request_comments (request_id, item_id, created_at);

-- When an item's status last changed, and who changed it.
ALTER TABLE request_items ADD COLUMN status_changed_at TEXT;
ALTER TABLE request_items ADD COLUMN status_changed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL;
