-- Test accounts for the preview (staging) database ONLY. Made-up @corehome.com addresses, no real people.
-- Run by `npm run db:staging:setup` / `db:staging:reseed` against render-portal-db-staging (wrangler.staging-db.jsonc).
-- Never run this on production.
-- Sign in as any test.* or demo.* address on a preview: the sign-in page shows the code (see docs/20-preview-environment.md).
INSERT OR IGNORE INTO profiles (id, email, full_name, team, department, job_title, onboarding_completed_at, last_sign_in_at, created_at) VALUES
  ('test-admin-1', 'test.admin@corehome.com', 'Test Admin', 'Admin', 'Administration', 'Test administrator', datetime('now'), datetime('now'), datetime('now')),
  ('test-dev-1',   'test.developer@corehome.com', 'Test Developer', 'Admin', 'Administration', 'Test developer', datetime('now'), datetime('now'), datetime('now'));
