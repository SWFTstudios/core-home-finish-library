import test from "node:test";
import assert from "node:assert/strict";
import { ALERT_TAG, checkIssues, detectIssues, issueEmail } from "../src/dev-issues.ts";
import { handleDevApi } from "../src/dev-analytics.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";
import { createFakeR2 } from "./helpers/fake-r2.ts";

const NOW = Date.parse("2026-12-03T18:30:00Z");
const hour = (msAgo: number) => `${new Date(NOW - msAgo).toISOString().slice(0, 13)}:00`;

function setup() {
  const { db, raw } = createTestDb();
  const r2 = createFakeR2();
  raw.exec(`INSERT INTO material_types (id, slug, label) VALUES ('m1', 'stainless_steel', 'Stainless');
            INSERT INTO finishes (id, slug, name) VALUES ('f1', 'brushed', 'Brushed');
            INSERT INTO profiles (id, email, full_name) VALUES ('p1', 'dev@corehome.com', 'Dev');`);
  const sent: { to: string; subject: string; text: string }[] = [];
  const env = {
    DB: db,
    RENDERS: r2.bucket,
    EMAIL: { send: async (m: { to: string; subject: string; text: string }) => void sent.push(m) } as unknown as SendEmail,
    AUTH_EMAIL_FROM: "no-reply@example.com",
    ISSUE_ALERT_EMAILS: "dev@corehome.com",
  };
  const usage = (route: string, values: { requests?: number; errors?: number; ms?: number; read?: number; written?: number }, at = hour(0)) =>
    raw
      .prepare("INSERT INTO usage_hourly (hour, route, user_id, requests, errors, ms_total, d1_rows_read, d1_rows_written) VALUES (?, ?, '', ?, ?, ?, ?, ?)")
      .run(at, route, values.requests ?? 0, values.errors ?? 0, values.ms ?? 0, values.read ?? 0, values.written ?? 0);
  return { env, raw, r2, sent, usage };
}

const ids = (issues: { id: string }[]) => issues.map((i) => i.id).sort();

test("a healthy app has no issues", async () => {
  const { env, usage } = setup();
  usage("/api/catalog", { requests: 10, ms: 400, read: 500 });
  assert.deepEqual(await detectIssues(env, NOW), []);
});

test("errors, slow routes, heavy reads and the meter's own writes are flagged with fixes", async () => {
  const { env, usage } = setup();
  usage("/api/requests/:id", { requests: 20, errors: 3, ms: 20 * 2000, read: 20 * 3000 });
  usage("(analytics meter)", { written: 900 });
  usage("/api/requests", { requests: 5, written: 10 });
  const issues = await detectIssues(env, NOW);
  assert.deepEqual(ids(issues), ["errors:/api/requests/:id", "errors:spike", "heavy-reads:/api/requests/:id", "meter:overhead", "slow:/api/requests/:id"]);
  const errors = issues.find((i) => i.id === "errors:/api/requests/:id")!;
  assert.equal(errors.severity, "high");
  assert.match(errors.detail, /3 requests of 20/);
  assert.ok(errors.fix.length > 20);
  assert.deepEqual(errors.where, { section: "routes", key: "/api/requests/:id" });
  assert.equal(issues[0].severity, "high", "worst first");
});

test("silent failures: empty catalog, meter saving nothing, failed emails, unused sign-in codes", async () => {
  const { env, raw } = setup();
  raw.exec("DELETE FROM finishes");
  raw.prepare("INSERT INTO sessions (id, profile_id, created_at, expires_at, last_seen_at) VALUES ('s1', 'p1', ?, ?, ?)").run(NOW - 1000, NOW + 1e9, NOW - 1000);
  for (let i = 0; i < 3; i++) {
    raw.prepare("INSERT INTO auth_codes (id, email, code_hash, expires_at, created_at) VALUES (?, 'a@corehome.com', 'h', ?, ?)").run(`c${i}`, NOW - 1000, NOW - 2 * 60 * 60 * 1000);
  }
  raw.exec("INSERT INTO render_requests (id, title) VALUES ('r1', 'Kettle')");
  raw.prepare("INSERT INTO notifications (id, email, kind, request_id, email_status, created_at) VALUES ('n1', 'a@corehome.com', 'sent', 'r1', 'failed', ?)").run(
    new Date(NOW - 60_000).toISOString().replace("T", " ").slice(0, 19),
  );
  const found = ids(await detectIssues(env, NOW));
  for (const id of ["empty:finishes", "meter:silent", "notify:failed", "auth:codes-unused"]) assert.ok(found.includes(id), id);
});

test("orphaned and missing files are found by comparing the bucket with the database", async () => {
  const { env, raw, r2 } = setup();
  raw.exec(`INSERT INTO render_requests (id, title) VALUES ('r1', 'Kettle');
            INSERT INTO request_assets (id, request_id, kind, r2_key) VALUES ('a1', 'r1', 'reference', 'requests/r1/a1.png'), ('a2', 'r1', 'reference', 'requests/r1/a2.png');
            INSERT INTO studio_models (id, name, format, entry_file, files, created_at, updated_at) VALUES ('kept', 'Kettle', 'glb', 'k.glb', '[]', 'x', 'x');`);
  await r2.bucket.put("requests/r1/a1.png", new Uint8Array(10));
  await r2.bucket.put("requests/r9/lost.png", new Uint8Array(500));
  await r2.bucket.put("studio-models/gone/files/a.glb", new Uint8Array(5));
  const issues = await detectIssues(env, NOW);
  assert.deepEqual(ids(issues), ["missing:requests", "missing:studio-models", "orphans:requests", "orphans:studio-models"]);
  assert.match(issues.find((i) => i.id === "orphans:requests")!.detail, /requests\/r9\/lost\.png/);
  assert.match(issues.find((i) => i.id === "missing:requests")!.detail, /requests\/r1\/a2\.png/);
});

test("each issue is emailed once, again when it comes back, and the subject carries the folder tag", async () => {
  const { env, raw, sent, usage } = setup();
  usage("/api/requests", { requests: 10, errors: 1 });
  let result = await checkIssues(env, { now: NOW });
  assert.deepEqual(result.emailed, ["errors:/api/requests"]);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].subject.startsWith(`${ALERT_TAG} HIGH: Server errors on /api/requests`));
  assert.match(sent[0].text, /Suggested fix: /);
  assert.match(sent[0].text, /Issue id: errors:\/api\/requests/);

  result = await checkIssues(env, { now: NOW + 60_000 });
  assert.deepEqual(result.emailed, [], "not repeated");

  raw.exec("DELETE FROM usage_hourly");
  await checkIssues(env, { now: NOW + 120_000 });
  assert.ok((raw.prepare("SELECT resolved_at FROM dev_issues").get() as { resolved_at: number }).resolved_at, "cleared");

  usage("/api/requests", { requests: 10, errors: 1 });
  result = await checkIssues(env, { now: NOW + 180_000 });
  assert.deepEqual(result.emailed, ["errors:/api/requests"], "emailed again when it comes back");
});

test("no address, no email; viewing never sends", async () => {
  const { env, sent, usage } = setup();
  usage("/api/requests", { requests: 10, errors: 1 });
  const url = new URL("https://x.test/api/dev/issues");
  const viewed = (await (await handleDevApi(new Request(url), env, url, NOW)).json()) as { issues: unknown[]; emailed: string[] };
  assert.equal(viewed.issues.length, 1);
  assert.equal(sent.length, 0);

  const quiet = await checkIssues({ ...env, ISSUE_ALERT_EMAILS: "" }, { now: NOW });
  assert.equal(sent.length, 0);
  assert.match(quiet.emailNote!, /ISSUE_ALERT_EMAILS/);

  const now = new URL("https://x.test/api/dev/issues/email");
  const forced = (await (await handleDevApi(new Request(now, { method: "POST" }), env, now, NOW)).json()) as { emailed: string[] };
  assert.deepEqual(forced.emailed, ["errors:/api/requests"]);
  assert.equal(sent.length, 1);
});

test("the email lists the due issues first and the rest after", () => {
  const issue = (id: string, severity: "high" | "low") => ({ id, severity, title: id, detail: "d", fix: "f", where: { section: "app" as const } });
  const email = issueEmail([issue("a", "high")], [issue("a", "high"), issue("b", "low")], "https://x.test", NOW);
  assert.equal(email.subject, `${ALERT_TAG} HIGH: a`);
  assert.match(email.text, /Also still open:\n- \[LOW\] b \(b\)/);
  assert.match(email.html, /https:\/\/x\.test\/dev\//);
});
