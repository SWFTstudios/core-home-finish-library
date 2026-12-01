import test from "node:test";
import assert from "node:assert/strict";
import {
  colorRows,
  deliveredOf,
  itemActions,
  needsInfoList,
  dueLabel,
  filterItems,
  galleryOf,
  itemFacts,
  needsColorHelp,
  packagingFacts,
  progress,
} from "../public/js/request-view-model.js";

const today = new Date(2027, 2, 17); // 17 March 2027, local time

test("due dates read in days from today", () => {
  assert.deepEqual(dueLabel("2027-03-20", today), { text: "Due in 3 days", tone: "soon", days: 3 });
  assert.equal(dueLabel("2027-03-30", today).tone, "ok");
  assert.equal(dueLabel("2027-03-17", today).text, "Due today");
  assert.equal(dueLabel("2027-03-18", today).text, "Due tomorrow");
  assert.deepEqual(dueLabel("2027-03-16", today), { text: "1 day overdue", tone: "late", days: -1 });
  assert.equal(dueLabel("2027-03-10", today).text, "7 days overdue");
  assert.equal(dueLabel(null, today).text, "No due date");
  assert.equal(dueLabel("next week", today).tone, "none");
});

test("progress counts approved items", () => {
  assert.deepEqual(progress([{ status: "Approved" }, { status: "In Progress" }, {}]), { done: 1, total: 3, text: "1 of 3 items done" });
  assert.equal(progress([{ status: "Approved" }]).text, "1 of 1 item done");
  assert.equal(progress([]).text, "No items");
});

const items = [
  { id: "a", name: "Mini push lights", item_number: "40125", status: "In Progress", arrangement: "lineup", packaging_needed: "yes", variants: [{ parts: [{ needs_help: true }] }] },
  { id: "b", name: "Scalloped bowl", option_label: "Option 2", status: "Approved", arrangement: "group", packaging_needed: "no", variants: [] },
  { id: "c", name: "Skimmer set", stock_image_id: "998877665", arrangement: "nested", packaging_needed: "yes" },
];

test("filters combine; search covers name, option, item number and stock image ID", () => {
  const ids = (f) => filterItems(items, f).map((i) => i.id);
  assert.deepEqual(ids({}), ["a", "b", "c"]);
  assert.deepEqual(ids({ packaging: "yes" }), ["a", "c"]);
  assert.deepEqual(ids({ packaging: "no" }), ["b"]);
  assert.deepEqual(ids({ status: "Not Started" }), ["c"], "no status counts as not started");
  assert.deepEqual(ids({ arrangement: "group" }), ["b"]);
  assert.deepEqual(ids({ help: true }), ["a"]);
  assert.deepEqual(ids({ q: "4012" }), ["a"]);
  assert.deepEqual(ids({ q: "option 2" }), ["b"]);
  assert.deepEqual(ids({ q: "99887" }), ["c"]);
  assert.deepEqual(ids({ q: "  SKIMMER " }), ["c"]);
  assert.deepEqual(ids({ packaging: "yes", q: "skimmer" }), ["c"]);
  assert.equal(needsColorHelp(items[1]), false);
});

test("facts leave out blanks and show the program's default brand", () => {
  const facts = itemFacts({ item_number: "40125", arrangement: "lineup", is_new: 1, render_1to1: 0, vendor: "" }, { default_brand: "Core Kitchen" });
  assert.deepEqual(facts, [
    { label: "Item number", value: "40125" },
    { label: "New item", value: "Yes" },
    { label: "Layout", value: "Lineup" },
    { label: "Logo on product", value: "Core Kitchen (program default)" },
  ]);
});

test("packaging rows name the reused dieline's item", () => {
  const all = [{ id: "x", name: "Mini push lights", option_label: "Option 1" }];
  const p = packagingFacts(
    { packaging_needed: "yes", packaging_type: "Backer card", peggable: true, dieline_status: "reuse_item", dieline_item_id: "x" },
    { default_brand: "Core Kitchen" },
    all,
  );
  assert.deepEqual(p.rows, [
    { label: "Type", value: "Backer card (peggable)" },
    { label: "Brand", value: "Core Kitchen (program default)" },
    { label: "Dieline", value: "Reuse Mini push lights · Option 1's" },
  ]);
  assert.equal(packagingFacts({ packaging_needed: "no" }).needed, "No packaging");
  assert.deepEqual(packagingFacts({}).rows, []);
});

test("colorway rows give the color in words, Pantone and hex", () => {
  const palette = [{ id: "p1", name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" }];
  const rows = colorRows(
    {
      parts: [
        { part: "Shell", color_kind: "palette", palette_id: "p1" },
        { part: "Button", color_kind: "pantone", pantone: "Warm Gray 7 C", hex: null },
        { part: "Lid", needs_help: true },
        { part: "", color_kind: "material", material_text: "bamboo" },
      ],
    },
    palette,
  );
  assert.deepEqual(rows[0], { part: "Shell", color: "Crepe · 5035 C", pantone: "5035 C", hex: "#e6d5cb", help: false, empty: false });
  assert.equal(rows[1].pantone, "Warm Gray 7 C");
  assert.equal(rows[1].hex, null);
  assert.equal(rows[2].help, true);
  assert.equal(rows[2].color, "ID to help pick");
  assert.equal(rows[3].part, "Part");
  assert.equal(rows[3].color, "bamboo");
});

test("the gallery puts item images first and keeps server paths apart", () => {
  const g = galleryOf({
    assets: [
      { id: "r", kind: "reference_render", has_file: 1, mime: "image/jpeg", sort: 0 },
      { id: "i", kind: "item_image", has_file: 1, mime: "image/webp", sort: 1 },
      { id: "d", kind: "dieline", has_file: 1, mime: "application/pdf" },
      { id: "p", kind: "reference_render", has_file: 0, legacy_path: "X:/a.jpg" },
    ],
  });
  assert.deepEqual(g.images.map((a) => a.id), ["i", "r"]);
  assert.deepEqual(g.documents.map((a) => a.id), ["d"]);
  assert.deepEqual(g.paths.map((a) => a.id), ["p"]);
});

const labels = (role, item, me = "me") => itemActions(role, item, me).map((a) => a.label);

test("the render team's buttons follow the item's status", () => {
  assert.deepEqual(labels("renderer", { status: "Not Started" }), ["Assign to me", "Start", "Ask PD a question"]);
  assert.deepEqual(labels("renderer", { status: "In Progress", assignee_id: "me" }), ["Unassign me", "Ask PD a question", "Ready for review"]);
  assert.deepEqual(labels("renderer", { status: "Needs Info", assignee_id: "other" }), ["Back to work"]);
  assert.deepEqual(labels("renderer", { status: "Changes Requested", assignee_id: "me" }), ["Unassign me", "Back to work", "Ask PD a question", "Ready for review"]);
  assert.deepEqual(labels("renderer", { status: "Approved", assignee_id: "me" }), ["Unassign me"]);
  assert.equal(itemActions("renderer", { status: "In Progress" }, "me").find((a) => a.status === "Needs Info").ask, "question");
});

test("PD approves or asks for changes; commenters and viewers get no buttons", () => {
  assert.deepEqual(labels("preparer", { status: "Ready for Review", assignee_id: "x" }), ["Approve", "Ask for changes"]);
  assert.deepEqual(labels("preparer", { status: "Approved", assignee_id: "x" }), ["Reopen: ask for changes"]);
  assert.deepEqual(labels("preparer", { status: "In Progress", assignee_id: "x" }), []);
  assert.deepEqual(labels("commenter", { status: "Ready for Review" }), []);
  assert.deepEqual(labels("viewer", { status: "Ready for Review" }), []);
});

test("needs info lists items waiting on PD and open questions", () => {
  const items = [
    { id: "a", name: "Mug", status: "Needs Info" },
    { id: "b", name: "Bowl", option_label: "Option 2", status: "In Progress" },
  ];
  const rows = needsInfoList(items, [
    { item_id: "a", needs_info: 1, resolved_at: null },
    { item_id: "b", needs_info: 1, resolved_at: null },
    { item_id: "b", needs_info: 1, resolved_at: "2027-03-01" },
    { item_id: null, needs_info: 1, resolved_at: null },
    { item_id: "b", needs_info: 0 },
  ]);
  assert.deepEqual(rows, [
    { itemId: "a", questions: 1, name: "Mug" },
    { itemId: "b", questions: 1, name: "Bowl · Option 2" },
    { itemId: null, questions: 1, name: "The request" },
  ]);
});

test("delivered renders are kept out of the gallery, newest first", () => {
  const item = {
    assets: [
      { id: "i", kind: "item_image", has_file: 1, mime: "image/png" },
      { id: "d1", kind: "delivered_render", has_file: 1, mime: "image/png", created_at: "2027-03-01 10:00:00" },
      { id: "d2", kind: "delivered_render", has_file: 1, mime: "image/png", created_at: "2027-03-02 10:00:00" },
    ],
  };
  assert.deepEqual(galleryOf(item).images.map((a) => a.id), ["i"]);
  assert.deepEqual(deliveredOf(item).map((a) => a.id), ["d2", "d1"]);
});
