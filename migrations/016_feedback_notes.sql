-- Feedback notes: what people write about the software from the widget on every page, with the
-- screenshots they attach (files live in R2 under reviews/feedback/). Safe to re-run.
-- Spec: docs/19-feedback-notes.md. Code: src/feedback.ts.
-- Run: npm run db:migrate:feedback (remote) or npm run db:migrate:feedback:local
-- (The Worker also creates these tables itself the first time a note is sent.)

CREATE TABLE IF NOT EXISTS feedback_notes (
  id           TEXT PRIMARY KEY,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  profile_id   TEXT,
  email        TEXT NOT NULL,
  full_name    TEXT,
  team         TEXT,
  kind         TEXT NOT NULL DEFAULT 'other',
  title        TEXT NOT NULL,
  details      TEXT NOT NULL DEFAULT '',
  page_path    TEXT NOT NULL DEFAULT '/',
  page_title   TEXT,
  viewport     TEXT,
  user_agent   TEXT,
  status       TEXT NOT NULL DEFAULT 'new',
  review_note  TEXT,
  reviewed_at  TEXT,
  email_status TEXT
);
CREATE INDEX IF NOT EXISTS idx_feedback_notes_status ON feedback_notes (status, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_notes_page ON feedback_notes (page_path);

CREATE TABLE IF NOT EXISTS feedback_files (
  id        TEXT PRIMARY KEY,
  note_id   TEXT NOT NULL REFERENCES feedback_notes(id),
  filename  TEXT NOT NULL,
  mime      TEXT NOT NULL,
  bytes     INTEGER NOT NULL,
  r2_key    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_files_note ON feedback_files (note_id);
