-- Developer analytics: how much data the platform uses. Safe to re-run.
-- usage_hourly is one counter row per UTC hour, route and person; usage_events is a short log of
-- recent API calls, large transfers and server errors (the live view). Spec: docs/17-developer-analytics.md.
-- Run: npm run db:migrate:usage (remote) or npm run db:migrate:usage:local

-- WITHOUT ROWID: the primary key is the table, so an upsert costs one written row, not two.
CREATE TABLE IF NOT EXISTS usage_hourly (
  hour             TEXT NOT NULL,
  route            TEXT NOT NULL,
  user_id          TEXT NOT NULL DEFAULT '',
  requests         INTEGER NOT NULL DEFAULT 0,
  errors           INTEGER NOT NULL DEFAULT 0,
  bytes_in         INTEGER NOT NULL DEFAULT 0,
  bytes_out        INTEGER NOT NULL DEFAULT 0,
  d1_queries       INTEGER NOT NULL DEFAULT 0,
  d1_rows_read     INTEGER NOT NULL DEFAULT 0,
  d1_rows_written  INTEGER NOT NULL DEFAULT 0,
  r2_class_a       INTEGER NOT NULL DEFAULT 0,
  r2_class_b       INTEGER NOT NULL DEFAULT 0,
  r2_bytes_written INTEGER NOT NULL DEFAULT 0,
  ms_total         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, route, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS usage_events (
  id              INTEGER PRIMARY KEY,
  at              INTEGER NOT NULL,
  method          TEXT NOT NULL,
  path            TEXT NOT NULL,
  status          INTEGER NOT NULL,
  user_id         TEXT NOT NULL DEFAULT '',
  bytes_in        INTEGER NOT NULL DEFAULT 0,
  bytes_out       INTEGER NOT NULL DEFAULT 0,
  ms              INTEGER NOT NULL DEFAULT 0,
  d1_rows_read    INTEGER NOT NULL DEFAULT 0,
  d1_rows_written INTEGER NOT NULL DEFAULT 0,
  r2_ops          INTEGER NOT NULL DEFAULT 0
);
