-- Developer issue checker: one row per issue it has seen, so each is emailed once (and again when it
-- comes back, or after a day while a high one stays open). Safe to re-run.
-- Spec: docs/17-developer-analytics.md. Code: src/dev-issues.ts.
-- Run: npm run db:migrate:issues (remote) or npm run db:migrate:issues:local

CREATE TABLE IF NOT EXISTS dev_issues (
  id          TEXT PRIMARY KEY,
  severity    TEXT NOT NULL,
  title       TEXT NOT NULL,
  first_seen  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  emailed_at  INTEGER,
  resolved_at INTEGER
);
