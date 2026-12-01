/** Calls the request API handler directly, as a given made-up person, on a fresh test database. */
import assert from "node:assert/strict";
import { handleRequestsApi } from "../../src/requests.ts";
import { createTestDb } from "./d1-sqlite.ts";
import { createFakeR2 } from "./fake-r2.ts";

// Made-up people and catalog; no real programs or customers.
export const SEED = `
  INSERT INTO profiles (id, email, full_name, team, department) VALUES
    ('pd', 'pd@example.test', 'Pat Preparer', 'PD', 'Product Development'),
    ('id', 'id@example.test', 'Indy Designer', 'ID', 'Industrial Design'),
    ('gd', 'gd@example.test', 'Gale Graphics', 'GD', 'Graphic Design'),
    ('sales', 'sales@example.test', 'Sam Sales', NULL, 'Sales'),
    ('admin', 'admin@example.test', 'Ada Admin', 'Admin', NULL);
  INSERT INTO material_types (id, slug, label, enabled) VALUES ('mat-ss', 'stainless_steel', 'S. Steel', 1);
  INSERT INTO graphic_application_types (id, template_key, label, ui_label, material_slug)
    VALUES ('gfx-1', 'graphic.laser', 'Laser', 'Laser', 'stainless_steel');
  INSERT INTO finishes (id, slug, material_slug, name, hex_color) VALUES
    ('fin-brushed', 'brushed', 'stainless_steel', 'Brushed', '#c0c0c0'),
    ('fin-black', 'black', 'stainless_steel', 'Matte Black', '#111111');
`;

export type Who = "pd" | "id" | "gd" | "sales" | "admin";
const TEAMS: Record<Who, [string | null, string | null]> = {
  pd: ["PD", "Product Development"],
  id: ["ID", "Industrial Design"],
  gd: ["GD", "Graphic Design"],
  sales: [null, "Sales"],
  admin: ["Admin", null],
};

const NAMES: Record<Who, string> = { pd: "Pat Preparer", id: "Indy Designer", gd: "Gale Graphics", sales: "Sam Sales", admin: "Ada Admin" };

export function profileFor(who: Who) {
  const [team, department] = TEAMS[who];
  return {
    id: who,
    email: `${who}@example.test`,
    full_name: NAMES[who],
    team,
    department,
    job_title: null,
    onboarding_completed_at: null,
    created_at: null,
  };
}

export function setup(beforeV2 = "", { origin = "https://example.test" } = {}) {
  const { db, raw } = createTestDb({ beforeV2: SEED + beforeV2 });
  // Everyone in the seed has signed in before; addresses not in it are invitees.
  raw.exec("UPDATE profiles SET last_sign_in_at = '2027-01-01T00:00:00Z'");
  const r2 = createFakeR2();
  const emails: { from: string; to: string; subject: string; text: string; html: string }[] = [];
  const env = {
    DB: db,
    RENDERS: r2.bucket,
    ALLOWED_EMAIL_DOMAIN: "example.test",
    AUTH_EMAIL_FROM: "Core Home <no-reply@example.test>",
    EMAIL: { send: async (m: any) => void emails.push(m) } as unknown as SendEmail,
  };

  /** The raw Response (for files), with JSON bodies or FormData sent as they are. */
  async function fetchAs(who: Who, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const url = new URL(`${origin}${path}`);
    const isForm = body instanceof FormData;
    const request = new Request(url, {
      method,
      headers: body === undefined || isForm ? headers : { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
    const res = await handleRequestsApi(request, env, url, profileFor(who));
    assert.ok(res, `${method} ${path} was not handled`);
    return res;
  }

  async function call(who: Who, method: string, path: string, body?: unknown) {
    const res = await fetchAs(who, method, path, body);
    return { status: res.status, body: (await res.json()) as any };
  }
  return { call, fetchAs, raw, r2, emails };
}

export type Call = ReturnType<typeof setup>["call"];

export const ACCESS = { "Industrial Design": "edit", "Graphic Design": "view" };

export async function newDraft(call: Call, extra = {}) {
  const res = await call("pd", "POST", "/api/requests", {
    title: "Spring line review",
    account: "Retailer A",
    meeting_date: "2027-04-02",
    deadline: "2027-03-20",
    round: 2,
    default_brand: "Core Kitchen",
    access: ACCESS,
    ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id as string;
}

/** A minimal complete request, submitted, so other departments can see it. */
export async function submittedRequest(call: Call) {
  const id = await newDraft(call);
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, {
    name: "Mug",
    arrangement: "single",
    packaging_needed: "no",
  })).body.item;
  await call("pd", "POST", `/api/requests/${id}/assets`, { item_id: item.id, kind: "item_image", legacy_path: "X:/a.jpg" });
  assert.equal((await call("admin", "PATCH", `/api/requests/${id}`, { status: "In Progress" })).status, 400, "no skipping submit");
  const res = await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id, itemId: item.id as string };
}
