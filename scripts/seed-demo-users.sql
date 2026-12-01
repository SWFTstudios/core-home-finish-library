-- Demo people for trying out render requests locally (sending, assigning, notifications).
-- LOCAL / PREVIEW ONLY: these are made-up @corehome.com addresses. Don't run this on the production
-- database, where notifications would try to email them.
-- Run: npm run db:seed:demo-users:local
-- To sign in as one locally, set DEV_SHOW_CODES=1 in .dev.vars: the code shows on the sign-in page.

INSERT OR IGNORE INTO profiles (id, email, full_name, team, department, job_title, onboarding_completed_at, last_sign_in_at, created_at) VALUES
  ('demo-pd-1',  'demo.pd1@corehome.com',  'Demo Priya (PD)',     'PD', 'Product Development', 'Product developer',   datetime('now'), datetime('now'), datetime('now')),
  ('demo-pd-2',  'demo.pd2@corehome.com',  'Demo Marco (PD)',     'PD', 'Product Development', 'Product developer',   datetime('now'), datetime('now'), datetime('now')),
  ('demo-id-1',  'demo.id1@corehome.com',  'Demo Jordan (ID)',    'ID', 'Industrial Design',   'Industrial designer', datetime('now'), datetime('now'), datetime('now')),
  ('demo-id-2',  'demo.id2@corehome.com',  'Demo Riley (ID)',     'ID', 'Industrial Design',   'Industrial designer', datetime('now'), datetime('now'), datetime('now')),
  ('demo-viz-1', 'demo.viz1@corehome.com', 'Demo Casey (Viz)',    NULL, 'Visualization',       '3D artist',           datetime('now'), datetime('now'), datetime('now')),
  ('demo-gd-1',  'demo.gd1@corehome.com',  'Demo Avery (GD)',     'GD', 'Graphic Design',      'Graphic designer',    datetime('now'), datetime('now'), datetime('now')),
  ('demo-sales-1','demo.sales1@corehome.com','Demo Morgan (Sales)', NULL, 'Sales',             'Account manager',     datetime('now'), datetime('now'), datetime('now'));
