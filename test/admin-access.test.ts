// Admin access: who starts as Admin, who may grant or revoke it, and the Admin-only people API.
import test from "node:test";
import assert from "node:assert/strict";
import {
  canSetAdmin,
  isBootstrapAdmin,
  teamFor,
} from "../src/auth-policy.ts";
import { handleAdminApi, handleAuthApi } from "../src/auth.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";

const SEED = `
  INSERT INTO profiles (id, email, full_name, team, department) VALUES
    ('pd', 'pd@example.test', 'Pat Preparer', 'PD', 'Product Development'),
    ('sales', 'sales@example.test', 'Sam Sales', NULL, 'Sales'),
    ('boot', 'elombe.kisala@corehome.com', 'Elombe', 'Admin', NULL),
    ('old', 'old@example.test', 'Old Admin', 'Admin', 'Sourcing');
`;

const BOOTSTRAP = "elombe.kisala@corehome.com";

test("the bootstrap admin list matches case-insensitively, and nobody else is on it", () => {
  assert.equal(isBootstrapAdmin(BOOTSTRAP), true);
  assert.equal(isBootstrapAdmin("  Elombe.Kisala@CoreHome.com "), true);
  assert.equal(isBootstrapAdmin("elombe.kisala@corehome.com.evil.io"), false);
  assert.equal(isBootstrapAdmin("someone@corehome.com"), false);
  assert.equal(isBootstrapAdmin(null), false);
});

test("a team follows the department unless the person is granted Admin", () => {
  assert.equal(teamFor("Product Development", false), "PD");
  assert.equal(teamFor("Industrial Design", false), "ID");
  assert.equal(teamFor("Sales", false), null);
  assert.equal(teamFor("Sales", true), "Admin");
  assert.equal(teamFor(null, false), null);
});

test("only Admins may grant or revoke Admin, and bootstrap admins can never lose it", () => {
  const admin = { team: "Admin" };
  const pd = { team: "PD" };
  assert.equal(canSetAdmin(pd, { email: "x@corehome.com" }, true), false, "non-Admins cannot grant");
  assert.equal(canSetAdmin(pd, { email: "x@corehome.com" }, false), false, "non-Admins cannot revoke");
  assert.equal(canSetAdmin(admin, { email: "x@corehome.com" }, true), true);
  assert.equal(canSetAdmin(admin, { email: "x@corehome.com" }, false), true, "an Admin can revoke another Admin");
  assert.equal(canSetAdmin(admin, { email: "elombe.kisala@corehome.com" }, false), false, "bootstrap admin keeps Admin");
  assert.equal(canSetAdmin(admin, { email: "elombe.kisala@corehome.com" }, true), true);
});

function adminApi(db: D1Database, who: { id: string; team: string | null }, method: string, path: string, body?: unknown) {
  const request = new Request(`https://example.test${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleAdminApi(request, db, new URL(request.url), {
    ...who,
    email: `${who.id}@example.test`,
    full_name: null,
    department: null,
    job_title: null,
    onboarding_completed_at: null,
    created_at: null,
  } as never);
}

test("the people API is Admin-only", async () => {
  const { db } = createTestDb({ beforeV2: SEED });
  const res = await adminApi(db, { id: "pd", team: "PD" }, "GET", "/api/admin/people");
  assert.ok(res);
  assert.equal(res.status, 403);
});

test("an Admin lists people, grants Admin, and revokes it back to the department's team", async () => {
  const { db } = createTestDb({ beforeV2: SEED });
  const admin = { id: "old", team: "Admin" };

  const list = await adminApi(db, admin, "GET", "/api/admin/people");
  const { people } = (await list!.json()) as { people: { id: string; locked: boolean; team: string | null }[] };
  assert.equal(people.length, 4);
  assert.equal(people.find((p) => p.id === "boot")?.locked, true);
  assert.equal(people.find((p) => p.id === "sales")?.locked, false);

  const grant = await adminApi(db, admin, "POST", "/api/admin/people/sales/admin", { admin: true });
  assert.equal(grant!.status, 200);
  assert.equal(((await grant!.json()) as { team: string }).team, "Admin");

  const revoke = await adminApi(db, admin, "POST", "/api/admin/people/sales/admin", { admin: false });
  assert.equal(revoke!.status, 200);
  assert.equal(((await revoke!.json()) as { team: string | null }).team, null, "back to the team its department implies (none)");

  const pdRevoke = await adminApi(db, admin, "POST", "/api/admin/people/pd/admin", { admin: false });
  assert.equal(((await pdRevoke!.json()) as { team: string }).team, "PD", "a PD person goes back to PD, not to null");
});

test("a bootstrap admin cannot be revoked, and bad requests are refused", async () => {
  const { db } = createTestDb({ beforeV2: SEED });
  const admin = { id: "old", team: "Admin" };
  const locked = await adminApi(db, admin, "POST", "/api/admin/people/boot/admin", { admin: false });
  assert.equal(locked!.status, 403);
  const row = await db.prepare("SELECT team FROM profiles WHERE id = 'boot'").first<{ team: string }>();
  assert.equal(row?.team, "Admin");

  assert.equal((await adminApi(db, admin, "POST", "/api/admin/people/sales/admin", { admin: "yes" }))!.status, 400);
  assert.equal((await adminApi(db, admin, "POST", "/api/admin/people/nobody/admin", { admin: true }))!.status, 404);
  assert.equal((await adminApi(db, admin, "GET", "/api/admin/unknown"))!.status, 404);
});

async function signIn(db: D1Database, email: string, allowed = "corehome.com") {
  const env = { DB: db, DEV_SHOW_CODES: "1", ALLOWED_EMAIL_DOMAIN: allowed };
  const local = "http://localhost:8787";
  const sent = await handleAuthApi(
    new Request(`${local}/api/auth/request-code`, { method: "POST", body: JSON.stringify({ email }) }),
    env as never,
    new URL(`${local}/api/auth/request-code`),
  );
  const { devCode } = (await sent!.json()) as { devCode: string };
  return handleAuthApi(
    new Request(`${local}/api/auth/verify`, { method: "POST", body: JSON.stringify({ email, code: devCode }) }),
    env as never,
    new URL(`${local}/api/auth/verify`),
  );
}

test("signing in gives a bootstrap admin Admin, whether the profile is new or was changed by hand", async () => {
  const { db, raw } = createTestDb({ beforeV2: SEED });
  // Existing profile, demoted to PD by hand: sign-in puts Admin back.
  raw.exec("UPDATE profiles SET team = 'PD' WHERE id = 'boot'");
  assert.equal((await signIn(db, BOOTSTRAP))!.status, 200);
  const demoted = await db.prepare("SELECT team FROM profiles WHERE email = ?").bind(BOOTSTRAP).first<{ team: string }>();
  assert.equal(demoted?.team, "Admin");

  // Brand-new profile for a bootstrap admin: created as Admin.
  // Clear the rate limit on sign-in codes (one per 30 seconds) and the old profile.
  raw.exec("DELETE FROM sessions; DELETE FROM auth_codes; DELETE FROM profiles WHERE id = 'boot'");
  assert.equal((await signIn(db, BOOTSTRAP))!.status, 200);
  const created = await db.prepare("SELECT team FROM profiles WHERE email = ?").bind(BOOTSTRAP).first<{ team: string }>();
  assert.equal(created?.team, "Admin");
});

test("signing in does not make anyone else an Admin", async () => {
  const { db } = createTestDb({ beforeV2: SEED });
  assert.equal((await signIn(db, "newhire@corehome.com"))!.status, 200);
  const row = await db.prepare("SELECT team FROM profiles WHERE email = ?").bind("newhire@corehome.com").first<{ team: string | null }>();
  assert.equal(row?.team, null);
});
