-- Render request snapshots, phase 13: a file can carry the details it was captured with (camera
-- angle, finishes, graphic, material) as JSON, so a 3D snapshot can't be misread.
-- Spec: docs/15-render-request-v2.md. Run after 009.
-- Run: npm run db:migrate:snapshots (remote) or npm run db:migrate:snapshots:local

ALTER TABLE request_assets ADD COLUMN meta TEXT;
