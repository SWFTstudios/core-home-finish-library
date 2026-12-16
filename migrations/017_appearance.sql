-- Per-person appearance: the chosen theme preset or custom colours, and spacing. One row per person.
-- The app also creates this table on first use, so running this migration is optional.
-- Run: wrangler d1 execute render-portal-db --remote --file=./migrations/017_appearance.sql

CREATE TABLE IF NOT EXISTS profile_appearance (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  settings   TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
