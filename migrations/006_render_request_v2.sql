-- Render request v2: a request holds many items, each with colorways, images and packaging.
-- Spec: docs/15-render-request-v2.md. Run after 004 and 005.
-- Run: npm run db:migrate:v2 (remote) or npm run db:migrate:v2:local
--
-- Allowed values (arrangement, statuses, color kinds, ...) are checked in
-- src/render-request-schema.ts, not with CHECK constraints: SQLite can't change a CHECK
-- without rebuilding the table, which is what blocks new statuses on render_requests today.

-- ---- Request header ----
ALTER TABLE render_requests ADD COLUMN account TEXT;
ALTER TABLE render_requests ADD COLUMN meeting_date TEXT;
ALTER TABLE render_requests ADD COLUMN round INTEGER;
ALTER TABLE render_requests ADD COLUMN default_brand TEXT;
-- JSON: { style, languages: [], brand }
ALTER TABLE render_requests ADD COLUMN packaging_brief TEXT;
ALTER TABLE render_requests ADD COLUMN submitted_at TEXT;
ALTER TABLE render_requests ADD COLUMN archived_at TEXT;
-- Bumped on every change to the request or anything under it (caches the PDF export later).
ALTER TABLE render_requests ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

UPDATE render_requests SET submitted_at = created_at WHERE status <> 'Draft' AND submitted_at IS NULL;

-- ---- Program palette ----
CREATE TABLE IF NOT EXISTS request_palette (
  id         TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  sort       INTEGER NOT NULL DEFAULT 0,
  name       TEXT NOT NULL DEFAULT '',
  pantone    TEXT,
  hex        TEXT,
  finish_id  TEXT REFERENCES finishes(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_request_palette_request ON request_palette (request_id, sort);

-- ---- Items ----
CREATE TABLE IF NOT EXISTS request_items (
  id                        TEXT PRIMARY KEY,
  request_id                TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  sort                      INTEGER NOT NULL DEFAULT 0,
  name                      TEXT NOT NULL DEFAULT '',
  option_label              TEXT,
  item_number               TEXT,
  stock_image_id            TEXT,
  category                  TEXT,
  is_new                    INTEGER NOT NULL DEFAULT 0,
  vendor                    TEXT,
  dimensions                TEXT,
  render_1to1               INTEGER NOT NULL DEFAULT 0,
  product_logo              TEXT,
  finish_text               TEXT,
  material_slug             TEXT,
  finish_id                 TEXT REFERENCES finishes(id) ON DELETE SET NULL,
  logo_finish_id            TEXT REFERENCES finishes(id) ON DELETE SET NULL,
  graphic_id                TEXT REFERENCES graphic_application_types(id) ON DELETE SET NULL,
  arrangement               TEXT,
  packaging_state           TEXT,
  notes                     TEXT,
  render_each_palette_color INTEGER NOT NULL DEFAULT 0,
  packaging_needed          TEXT,
  packaging_type            TEXT,
  peggable                  INTEGER NOT NULL DEFAULT 0,
  packaging_brand           TEXT,
  dieline_status            TEXT,
  dieline_item_id           TEXT REFERENCES request_items(id) ON DELETE SET NULL,
  dieline_note              TEXT,
  packaging_arrangement     TEXT,
  reuse_render_note         TEXT,
  status                    TEXT NOT NULL DEFAULT 'Not Started',
  assignee_id               TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at                TEXT DEFAULT (datetime('now')),
  updated_at                TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_request_items_request ON request_items (request_id, sort);

-- ---- Colorways / sets inside an item ----
CREATE TABLE IF NOT EXISTS request_variants (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL REFERENCES request_items(id) ON DELETE CASCADE,
  sort       INTEGER NOT NULL DEFAULT 0,
  label      TEXT NOT NULL DEFAULT '',
  print_name TEXT,
  quantity   INTEGER,
  notes      TEXT
);
CREATE INDEX IF NOT EXISTS idx_request_variants_item ON request_variants (item_id, sort);

CREATE TABLE IF NOT EXISTS request_variant_parts (
  id            TEXT PRIMARY KEY,
  variant_id    TEXT NOT NULL REFERENCES request_variants(id) ON DELETE CASCADE,
  sort          INTEGER NOT NULL DEFAULT 0,
  part          TEXT NOT NULL DEFAULT '',
  color_kind    TEXT,
  pantone       TEXT,
  hex           TEXT,
  palette_id    TEXT REFERENCES request_palette(id) ON DELETE SET NULL,
  finish_id     TEXT REFERENCES finishes(id) ON DELETE SET NULL,
  material_text TEXT,
  needs_help    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_request_variant_parts_variant ON request_variant_parts (variant_id, sort);

-- ---- Images and files (uploads arrive in phase 2; legacy server paths are text only) ----
CREATE TABLE IF NOT EXISTS request_assets (
  id          TEXT PRIMARY KEY,
  request_id  TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  item_id     TEXT REFERENCES request_items(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  r2_key      TEXT,
  thumb_key   TEXT,
  filename    TEXT,
  mime        TEXT,
  bytes       INTEGER,
  width       INTEGER,
  height      INTEGER,
  legacy_path TEXT,
  uploaded_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_request_assets_request ON request_assets (request_id, item_id, sort);

-- ---- Promised follow-ups (dielines, translations, ...) ----
CREATE TABLE IF NOT EXISTS request_followups (
  id         TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES render_requests(id) ON DELETE CASCADE,
  -- A promise outlives the item it was about.
  item_id    TEXT REFERENCES request_items(id) ON DELETE SET NULL,
  what       TEXT NOT NULL,
  owner_id   TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  due_date   TEXT,
  done_at    TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_request_followups_request ON request_followups (request_id, done_at);

-- ---- Backfill: every existing request becomes one item, so old requests still open ----
-- The body finish (or the first non-logo finish) becomes the item's finish, the logo finish its
-- logo finish. request_finishes stays as read-only history.
INSERT INTO request_items
  (id, request_id, sort, name, category, material_slug, finish_id, logo_finish_id, graphic_id,
   arrangement, status, created_at, updated_at)
SELECT
  lower(hex(randomblob(16))),
  r.id,
  0,
  COALESCE(NULLIF(trim(r.product_type), ''), r.title),
  NULLIF(trim(r.product_type), ''),
  r.material_slug,
  COALESCE(
    (SELECT rf.finish_id FROM request_finishes rf WHERE rf.request_id = r.id AND rf.zone = 'body' LIMIT 1),
    (SELECT rf.finish_id FROM request_finishes rf
      WHERE rf.request_id = r.id AND COALESCE(rf.zone, '') <> 'logo' ORDER BY rf.zone LIMIT 1)
  ),
  (SELECT rf.finish_id FROM request_finishes rf WHERE rf.request_id = r.id AND rf.zone = 'logo' LIMIT 1),
  r.graphic_id,
  'single',
  CASE r.status
    WHEN 'Delivered' THEN 'Approved'
    WHEN 'In Progress' THEN 'In Progress'
    ELSE 'Not Started'
  END,
  r.created_at,
  r.updated_at
FROM render_requests r
WHERE NOT EXISTS (SELECT 1 FROM request_items i WHERE i.request_id = r.id);
