-- Replayable learning paths and hourly operations snapshots.
-- Safe to re-run. The learning table keeps one row per person/module; the snapshot table keeps
-- one compact row per UTC hour for dashboards and spreadsheet reporting.

CREATE TABLE IF NOT EXISTS learning_progress (
  profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  module_id    TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'not_started'
               CHECK(status IN ('not_started', 'in_progress', 'completed')),
  current_step INTEGER NOT NULL DEFAULT 0,
  started_at   TEXT,
  completed_at TEXT,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (profile_id, module_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS operations_snapshots (
  hour                 TEXT PRIMARY KEY,
  generated_at         TEXT NOT NULL,
  health_status        TEXT NOT NULL,
  issues_high          INTEGER NOT NULL DEFAULT 0,
  issues_medium        INTEGER NOT NULL DEFAULT 0,
  issues_low           INTEGER NOT NULL DEFAULT 0,
  worker_requests      INTEGER NOT NULL DEFAULT 0,
  worker_errors        INTEGER NOT NULL DEFAULT 0,
  average_wait_ms      INTEGER NOT NULL DEFAULT 0,
  profiles             INTEGER NOT NULL DEFAULT 0,
  materials            INTEGER NOT NULL DEFAULT 0,
  finishes             INTEGER NOT NULL DEFAULT 0,
  models               INTEGER NOT NULL DEFAULT 0,
  render_requests      INTEGER NOT NULL DEFAULT 0,
  open_requests        INTEGER NOT NULL DEFAULT 0,
  delivered_requests   INTEGER NOT NULL DEFAULT 0,
  learning_started     INTEGER NOT NULL DEFAULT 0,
  learning_completed   INTEGER NOT NULL DEFAULT 0
);

