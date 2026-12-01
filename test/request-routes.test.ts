import test from "node:test";
import assert from "node:assert/strict";
import { handleRequestsApi } from "../src/requests.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";

// Made-up people and catalog; no real programs or customers.
const SEED = `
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

type Who = "pd" | "id" | "gd" | "sales" | "admin";
const TEAMS: Record<Who, [string | null, string | null]> = {
  pd: ["PD", "Product Development"],
  id: ["ID", "Industrial Design"],
  gd: ["GD", "Graphic Design"],
  sales: [null, "Sales"],
  admin: ["Admin", null],
};

function setup(beforeV2 = "") {
  const { db, raw } = createTestDb({ beforeV2: SEED + beforeV2 });
  async function call(who: Who, method: string, path: string, body?: unknown) {
    const url = new URL(`https://example.test${path}`);
    const request = new Request(url, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const [team, department] = TEAMS[who];
    const profile = {
      id: who,
      email: `${who}@example.test`,
      full_name: who,
      team,
      department,
      job_title: null,
      onboarding_completed_at: null,
      created_at: null,
    };
    const res = await handleRequestsApi(request, { DB: db }, url, profile);
    assert.ok(res, `${method} ${path} was not handled`);
    return { status: res.status, body: (await res.json()) as any };
  }
  return { call, raw };
}

const ACCESS = { "Industrial Design": "edit", "Graphic Design": "view" };

async function newDraft(call: ReturnType<typeof setup>["call"], extra = {}) {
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
async function submittedRequest(call: ReturnType<typeof setup>["call"]) {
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
  return id;
}

test("migration backfill: a request made before v2 opens with one item carrying its finishes", async () => {
  const { call } = setup(`
    INSERT INTO render_requests (id, title, product_type, requested_by, status, material_slug, graphic_id)
      VALUES ('old-1', 'Legacy tumbler', '20oz tumbler', 'pd', 'In Progress', 'stainless_steel', 'gfx-1');
    INSERT INTO request_finishes (id, request_id, finish_id, zone) VALUES
      ('rf-1', 'old-1', 'fin-brushed', 'body'), ('rf-2', 'old-1', 'fin-black', 'logo');
    INSERT INTO render_requests (id, title, requested_by, status) VALUES ('old-2', 'No product type', 'pd', 'Delivered');
    INSERT INTO request_access (request_id, department, level) VALUES ('old-1', 'Industrial Design', 'edit');
  `);
  const { status, body } = await call("id", "GET", "/api/requests/old-1");
  assert.equal(status, 200);
  assert.equal(body.items.length, 1);
  const [item] = body.items;
  assert.equal(item.name, "20oz tumbler");
  assert.equal(item.finish_id, "fin-brushed");
  assert.equal(item.finish_name, "Brushed");
  assert.equal(item.logo_finish_id, "fin-black");
  assert.equal(item.graphic_id, "gfx-1");
  assert.equal(item.arrangement, "single");
  assert.equal(item.status, "In Progress");
  assert.equal(body.finishes.length, 2, "the old selection is still returned as history");
  assert.ok(body.request.submitted_at, "submitted requests get a submitted_at");

  const other = await call("pd", "GET", "/api/requests/old-2");
  assert.equal(other.body.items[0].name, "No product type");
  assert.equal(other.body.items[0].status, "Approved");
});

test("drafts are private to the preparer until submitted", async () => {
  const { call } = setup();
  const id = await newDraft(call);

  assert.equal((await call("id", "GET", `/api/requests/${id}`)).status, 404);
  assert.equal((await call("id", "POST", `/api/requests/${id}/items`, { name: "x" })).status, 404);
  assert.deepEqual((await call("id", "GET", "/api/requests")).body.requests, []);
  assert.equal((await call("pd", "GET", "/api/requests")).body.requests.length, 1);
  assert.equal((await call("admin", "GET", `/api/requests/${id}`)).status, 200);
});

test("a 3-item request with a 4-colorway lineup, palette, duplicate, option and submit", async () => {
  const { call } = setup();
  const id = await newDraft(call, { packaging_brief: { style: "Artwork wraps the pack", languages: ["French"] } });

  // Palette
  const pal = await call("pd", "PATCH", `/api/requests/${id}`, {
    palette: [
      { name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" },
      { name: "Moss", pantone: "4190 C" },
      { name: "Sky", pantone: "543 C" },
      { name: "Clay", pantone: "7522 C" },
    ],
  });
  assert.equal(pal.status, 200, JSON.stringify(pal.body));
  const palette = pal.body.palette as { id: string; name: string }[];
  assert.deepEqual(palette.map((p) => p.name), ["Crepe", "Moss", "Sky", "Clay"]);

  // Item 1: a lineup with 4 colorways sent inline
  const lineup = await call("pd", "POST", `/api/requests/${id}/items`, {
    name: "Mini push lights",
    arrangement: "lineup",
    material_slug: "stainless_steel",
    finish_id: "fin-brushed",
    packaging_needed: "yes",
    packaging_type: "Backer card",
    peggable: true,
    dieline_status: "need",
    variants: palette.map((p, i) => ({
      label: `Colorway ${i + 1}`,
      parts: [
        { part: "Shell", color_kind: "palette", palette_id: p.id },
        { part: "Button", color_kind: "pantone", pantone: "Warm Gray 7 C" },
      ],
    })),
  });
  assert.equal(lineup.status, 201, JSON.stringify(lineup.body));
  assert.equal(lineup.body.item.variants.length, 4);
  assert.equal(lineup.body.item.variants[0].parts[0].palette_name, "Crepe");
  assert.equal(lineup.body.item.peggable, true);
  const lineupId = lineup.body.item.id as string;

  // Item 2: render in every palette color, expanded on the server
  const each = await call("pd", "POST", `/api/requests/${id}/items`, {
    name: "Scalloped bowl",
    arrangement: "group",
    render_each_palette_color: true,
    packaging_needed: "no",
  });
  const eachId = each.body.item.id as string;
  const expanded = await call("pd", "POST", `/api/requests/${id}/items/${eachId}/expand-palette`, { part: "Bowl" });
  assert.equal(expanded.body.added, 4);
  assert.deepEqual(expanded.body.item.variants.map((v: any) => v.label), ["Crepe", "Moss", "Sky", "Clay"]);
  assert.equal(expanded.body.item.variants[1].parts[0].part, "Bowl");
  const again = await call("pd", "POST", `/api/requests/${id}/items/${eachId}/expand-palette`, {});
  assert.equal(again.body.added, 0, "expanding twice adds nothing");

  // Item 3: reuses item 1's dieline
  const third = await call("pd", "POST", `/api/requests/${id}/items`, {
    name: "Skimmer set",
    arrangement: "nested",
    packaging_needed: "yes",
    packaging_type: "Header card",
    dieline_status: "reuse_item",
    dieline_item_id: lineupId,
  });
  assert.equal(third.status, 201, JSON.stringify(third.body));

  // Images: legacy server paths for now
  for (const itemId of [lineupId, eachId]) {
    const a = await call("pd", "POST", `/api/requests/${id}/assets`, {
      item_id: itemId,
      kind: "item_image",
      legacy_path: "X:/renders/example/item.jpg",
    });
    assert.equal(a.status, 201, JSON.stringify(a.body));
  }

  // Duplicate copies colorways, parts and image links
  const dup = await call("pd", "POST", `/api/requests/${id}/items/${lineupId}/duplicate`);
  assert.equal(dup.status, 201);
  assert.equal(dup.body.item.name, "Mini push lights (copy)");
  assert.equal(dup.body.item.variants.length, 4);
  assert.equal(dup.body.item.variants[2].parts[0].palette_id, palette[2].id);
  assert.equal(dup.body.item.assets.length, 1);
  assert.equal(dup.body.item.status, "Not Started");

  // Add option relabels the source as Option 1
  const opt = await call("pd", "POST", `/api/requests/${id}/items/${lineupId}/option`);
  assert.equal(opt.body.source.option_label, "Option 1");
  assert.equal(opt.body.item.option_label, "Option 2");
  assert.equal(opt.body.item.name, "Mini push lights");
  const opt3 = await call("pd", "POST", `/api/requests/${id}/items/${lineupId}/option`);
  assert.equal(opt3.body.item.option_label, "Option 3");

  // New copies sit right after their source
  let detail = await call("pd", "GET", `/api/requests/${id}`);
  assert.deepEqual(
    detail.body.items.map((i: any) => `${i.name}${i.option_label ? ` / ${i.option_label}` : ""}`),
    [
      "Mini push lights / Option 1",
      "Mini push lights / Option 3",
      "Mini push lights / Option 2",
      "Mini push lights (copy)",
      "Scalloped bowl",
      "Skimmer set",
    ],
  );

  // Trim back to the three items and reorder them
  for (const item of detail.body.items.slice(1, 4)) {
    assert.equal((await call("pd", "DELETE", `/api/requests/${id}/items/${item.id}`)).status, 200);
  }
  const reordered = await call("pd", "POST", `/api/requests/${id}/items/reorder`, {
    ids: [eachId, lineupId, third.body.item.id],
  });
  assert.equal(reordered.status, 200, JSON.stringify(reordered.body));

  // Submitting an incomplete request lists what's missing, item by item
  const early = await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal(early.status, 422);
  assert.deepEqual(
    early.body.problems.map((p: any) => p.field),
    ["images"],
    JSON.stringify(early.body.problems),
  );
  assert.equal(early.body.problems[0].item_id, third.body.item.id);

  await call("pd", "POST", `/api/requests/${id}/assets`, {
    item_id: third.body.item.id,
    kind: "reference_render",
    legacy_path: "X:/renders/example/skimmer.jpg",
  });
  const submitted = await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));

  detail = await call("id", "GET", `/api/requests/${id}`);
  assert.equal(detail.status, 200, "ID sees it once submitted");
  assert.deepEqual(detail.body.items.map((i: any) => i.name), ["Scalloped bowl", "Mini push lights", "Skimmer set"]);
  assert.equal(detail.body.request.status, "Submitted");
  assert.ok(detail.body.request.submitted_at);
  assert.ok(detail.body.request.version > 10, "every change bumps the version");
  assert.deepEqual(detail.body.request.packaging_brief.languages, ["French"]);
  assert.equal(detail.body.items[2].dieline_item_id, lineupId);
});

test("access: view can read but not write; no access is 404; edit can add items", async () => {
  const { call } = setup();
  const id = await submittedRequest(call);

  const view = await call("gd", "GET", `/api/requests/${id}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.my_access, "view");
  const itemId = view.body.items[0].id;
  assert.equal((await call("gd", "PATCH", `/api/requests/${id}`, { account: "Retailer B" })).status, 403);
  assert.equal((await call("gd", "PATCH", `/api/requests/${id}/items/${itemId}`, { name: "Cup" })).status, 403);
  assert.equal((await call("gd", "POST", `/api/requests/${id}/items`, { name: "Cup" })).status, 403);
  assert.equal((await call("gd", "POST", `/api/requests/${id}/items/${itemId}/duplicate`)).status, 403);
  assert.equal((await call("gd", "GET", `/api/requests/${id}/items/${itemId}`)).status, 200);

  assert.equal((await call("sales", "GET", `/api/requests/${id}`)).status, 404);
  assert.equal((await call("sales", "GET", `/api/requests/${id}/items`)).status, 404);
  assert.equal((await call("sales", "PATCH", `/api/requests/${id}/items/${itemId}`, { name: "x" })).status, 404);

  const add = await call("id", "POST", `/api/requests/${id}/items`, { name: "Cup", status: "In Progress", assignee_id: "id" });
  assert.equal(add.status, 201);
  assert.equal(add.body.item.assignee_name, "Indy Designer");
  assert.equal((await call("id", "PATCH", `/api/requests/${id}`, { status: "Draft" })).status, 403, "only the preparer un-submits");
});

test("children of another request, unknown links and bad input are refused", async () => {
  const { call } = setup();
  const a = await newDraft(call);
  const b = await newDraft(call);
  const itemA = (await call("pd", "POST", `/api/requests/${a}/items`, { name: "A" })).body.item.id;
  const palB = (await call("pd", "PATCH", `/api/requests/${b}`, { palette: [{ name: "Moss" }] })).body.palette[0].id;

  assert.equal((await call("pd", "GET", `/api/requests/${b}/items/${itemA}`)).status, 404);
  assert.equal((await call("pd", "DELETE", `/api/requests/${b}/items/${itemA}`)).status, 404);
  assert.equal(
    (await call("pd", "POST", `/api/requests/${a}/items/${itemA}/variants`, {
      label: "C1",
      parts: [{ part: "Lid", color_kind: "palette", palette_id: palB }],
    })).status,
    400,
  );
  assert.equal(
    (await call("pd", "POST", `/api/requests/${b}/items`, { name: "B", dieline_status: "reuse_item", dieline_item_id: itemA })).status,
    400,
  );
  assert.equal((await call("pd", "PATCH", `/api/requests/${a}/items/${itemA}`, { dieline_item_id: itemA })).status, 400);
  assert.equal((await call("pd", "PATCH", `/api/requests/${a}/items/${itemA}`, { finish_id: "fin-nope" })).status, 400);
  assert.equal((await call("pd", "PATCH", `/api/requests/${a}/items/${itemA}`, { arrangement: "pile" })).status, 400);
  assert.equal((await call("pd", "PATCH", `/api/requests/${a}`, { palette: [{ id: palB, name: "x" }] })).status, 400);
  assert.equal((await call("pd", "PATCH", `/api/requests/${a}`, { meeting_date: "April" })).status, 400);
  assert.equal((await call("pd", "GET", `/api/requests/${a}/nonsense`)).status, 404);
});

test("palette edits keep ids, so colorways keep their colors; removed colors unlink", async () => {
  const { call } = setup();
  const id = await newDraft(call);
  const [crepe, moss] = (await call("pd", "PATCH", `/api/requests/${id}`, {
    palette: [{ name: "Crepe" }, { name: "Moss" }],
  })).body.palette;
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Bowl" })).body.item;
  await call("pd", "POST", `/api/requests/${id}/items/${item.id}/expand-palette`);

  const edited = await call("pd", "PATCH", `/api/requests/${id}`, {
    palette: [{ id: moss.id, name: "Moss green" }, { name: "Sky" }],
  });
  assert.deepEqual(edited.body.palette.map((p: any) => p.name), ["Moss green", "Sky"]);
  assert.equal(edited.body.palette[0].id, moss.id);

  const after = (await call("pd", "GET", `/api/requests/${id}/items/${item.id}`)).body.item;
  const byLabel = Object.fromEntries(after.variants.map((v: any) => [v.label, v.parts[0]]));
  assert.equal(byLabel.Moss.palette_id, moss.id);
  assert.equal(byLabel.Moss.palette_name, "Moss green");
  assert.equal(byLabel.Crepe.palette_id, null, `${crepe.id} was removed`);
});

test("colorways: edit replaces parts, reorder and delete", async () => {
  const { call } = setup();
  const id = await newDraft(call);
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Basket" })).body.item;
  const v1 = (await call("pd", "POST", `/api/requests/${id}/items/${item.id}/variants`, { label: "Set 1" })).body.variant_id;
  const v2 = (await call("pd", "POST", `/api/requests/${id}/items/${item.id}/variants`, { label: "Set 2" })).body.variant_id;

  const patched = await call("pd", "PATCH", `/api/requests/${id}/variants/${v1}`, {
    print_name: "Wavecrest",
    parts: [
      { part: "Basket", color_kind: "material", material_text: "bamboo" },
      { part: "Handle", needs_help: true },
    ],
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.item.variants[0].print_name, "Wavecrest");
  assert.deepEqual(patched.body.item.variants[0].parts.map((p: any) => [p.part, p.needs_help]), [
    ["Basket", false],
    ["Handle", true],
  ]);

  const re = await call("pd", "POST", `/api/requests/${id}/items/${item.id}/variants/reorder`, { ids: [v2, v1] });
  assert.deepEqual(re.body.item.variants.map((v: any) => v.label), ["Set 2", "Set 1"]);
  const del = await call("pd", "DELETE", `/api/requests/${id}/variants/${v2}`);
  assert.deepEqual(del.body.item.variants.map((v: any) => v.label), ["Set 1"]);
});

test("follow-ups: create, mark done, and they outlive a deleted item", async () => {
  const { call } = setup();
  const id = await newDraft(call);
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Box" })).body.item;
  const made = await call("pd", "POST", `/api/requests/${id}/followups`, {
    what: "Dieline to follow",
    item_id: item.id,
    owner_id: "pd",
    due_date: "2027-03-10",
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await call("pd", "POST", `/api/requests/${id}/followups`, { owner_id: "pd" })).status, 400);

  await call("pd", "PATCH", `/api/requests/${id}/followups/${made.body.id}`, { done: true });
  await call("pd", "DELETE", `/api/requests/${id}/items/${item.id}`);
  const { followups } = (await call("pd", "GET", `/api/requests/${id}`)).body;
  assert.equal(followups.length, 1);
  assert.ok(followups[0].done_at);
  assert.equal(followups[0].item_id, null);
  assert.equal(followups[0].owner_name, "Pat Preparer");
});

test("the one-product form still submits directly, and becomes one item", async () => {
  const { call } = setup();
  const res = await call("pd", "POST", "/api/requests", {
    title: "Tumbler refresh",
    product_type: "Tumbler",
    status: "Submitted",
    deadline: "2027-05-01",
    material_slug: "stainless_steel",
    finishes: [
      { finish_id: "fin-black", zone: "logo" },
      { finish_id: "fin-brushed", zone: "body" },
    ],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { body } = await call("id", "GET", `/api/requests/${res.body.id}`);
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].name, "Tumbler");
  assert.equal(body.items[0].finish_id, "fin-brushed");
  assert.equal(body.items[0].logo_finish_id, "fin-black");
  assert.equal(
    (await call("pd", "POST", "/api/requests", { title: "x", finishes: [{ finish_id: "nope", zone: "body" }] })).status,
    400,
  );
});
