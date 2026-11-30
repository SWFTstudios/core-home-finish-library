-- Personal folders: save a configurator look (material + body finish + logo finish + graphic
-- application) to compare later or turn into a render request. Folders are private to their owner.
-- Render requests also remember the material and graphic application they were specified on.
-- Run: npm run db:migrate:folders (remote) or npm run db:migrate:folders:local

CREATE TABLE IF NOT EXISTS folders (
  id         TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_folders_profile ON folders (profile_id, updated_at);

CREATE TABLE IF NOT EXISTS folder_items (
  id             TEXT PRIMARY KEY,
  folder_id      TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  material_slug  TEXT NOT NULL,
  finish_id      TEXT NOT NULL REFERENCES finishes(id) ON DELETE CASCADE,
  logo_finish_id TEXT REFERENCES finishes(id) ON DELETE SET NULL,
  graphic_id     TEXT REFERENCES graphic_application_types(id) ON DELETE SET NULL,
  notes          TEXT,
  created_at     TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_folder_items_folder ON folder_items (folder_id, created_at);

ALTER TABLE render_requests ADD COLUMN material_slug TEXT;
ALTER TABLE render_requests ADD COLUMN graphic_id TEXT REFERENCES graphic_application_types(id);
