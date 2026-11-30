-- Render request files, phase 2: renders delivered through the old POST /api/renders/upload become
-- request files (kind delivered_render), so they are served through the request's access check.
-- The old route is retired; the renders table stays as history. Safe to re-run.
-- Spec: docs/15-render-request-v2.md. Run after 006.
-- Run: npm run db:migrate:files (remote) or npm run db:migrate:files:local

-- Old keys look like renders/<request id>/<uuid>-<original filename>.
INSERT INTO request_assets (id, request_id, item_id, kind, sort, r2_key, filename, uploaded_by, created_at)
SELECT
  r.id,
  r.request_id,
  NULL,
  'delivered_render',
  COALESCE(r.version, 0),
  r.file_url,
  CASE
    WHEN r.file_url LIKE 'renders/' || r.request_id || '/%'
      THEN substr(r.file_url, length('renders/' || r.request_id || '/') + 38)
    ELSE r.file_url
  END,
  r.uploaded_by,
  r.created_at
FROM renders r
JOIN render_requests q ON q.id = r.request_id
WHERE r.file_url IS NOT NULL AND r.file_url <> ''
  AND NOT EXISTS (SELECT 1 FROM request_assets a WHERE a.id = r.id);
