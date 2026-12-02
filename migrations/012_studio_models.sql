-- Studio model library: models (GLB, glTF and other 3D formats) people open in /studio/ and save
-- for the team, with the Studio scene saved alongside (finish per part, lighting, camera).
-- Files live in R2 (RENDERS bucket) under studio-models/<id>/. Safe to re-run.
-- Spec: docs/16-studio.md.
-- Run: npm run db:migrate:studio (remote) or npm run db:migrate:studio:local

CREATE TABLE IF NOT EXISTS studio_models (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  format      TEXT NOT NULL CHECK(format IN ('glb','gltf','usdz','fbx','obj','stl','ply')),
  entry_file  TEXT NOT NULL,
  files       TEXT NOT NULL,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  scene       TEXT,
  has_thumb   INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_studio_models_updated ON studio_models (updated_at);
