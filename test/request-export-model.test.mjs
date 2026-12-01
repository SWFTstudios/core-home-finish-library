import test from "node:test";
import assert from "node:assert/strict";
import { colorwayTable, coverFacts, exportFileName, exportItems, pageImages, pageRows, pageSubtitle } from "../public/js/request-export-model.js";

test("all items, or only the chosen ones, in request order", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(exportItems(items).map((i) => i.id), ["a", "b", "c"]);
  assert.deepEqual(exportItems(items, ["c", "a"]).map((i) => i.id), ["a", "c"]);
  assert.deepEqual(exportItems(items, []).map((i) => i.id), ["a", "b", "c"]);
});

test("page images: snapshots and item images first, at most four, paths kept apart", () => {
  const img = (id, kind, sort = 0) => ({ id, kind, sort, has_file: 1, mime: "image/webp" });
  const { images, more, paths } = pageImages({
    assets: [
      img("r1", "reference_render"),
      img("i2", "item_image", 2),
      img("s1", "snapshot"),
      img("i1", "item_image", 1),
      img("g1", "reference_graphic"),
      { id: "pdf", kind: "dieline", has_file: 1, mime: "application/pdf" },
      { id: "d1", kind: "delivered_render", has_file: 1, mime: "image/png" },
      { id: "p1", kind: "reference_render", has_file: 0, legacy_path: "X:/a.jpg" },
    ],
  });
  assert.deepEqual(images.map((a) => a.id), ["s1", "i1", "i2", "r1"]);
  assert.equal(more, 1);
  assert.deepEqual(paths.map((a) => a.id), ["p1"]);
});

test("rows follow the deck's labels and leave blanks out", () => {
  const rows = pageRows(
    {
      arrangement: "lineup",
      packaging_state: "in_and_out",
      finish_name: "Matte Black",
      material_label: "S. Steel",
      graphic_label: "Laser Etch",
      logo_finish_name: "Gold",
      packaging_needed: "yes",
      packaging_type: "Backer card",
      peggable: 1,
      dieline_status: "reuse_item",
      dieline_item_id: "x",
      vendor: "",
    },
    { default_brand: "Core Kitchen" },
    [{ id: "x", name: "Whisk", option_label: "Option 1" }],
  );
  assert.deepEqual(rows, [
    { label: "Logo", value: "Core Kitchen" },
    { label: "Finish for all renders", value: "Matte Black · S. Steel" },
    { label: "Graphic", value: "Laser Etch (logo in Gold)" },
    { label: "Layout", value: "Lineup · In and out of packaging" },
    { label: "Packaging needed", value: "Yes" },
    { label: "Packaging type", value: "Backer card (peggable)" },
    { label: "Packaging brand", value: "Core Kitchen" },
    { label: "Dieline", value: "Reuse Whisk · Option 1's" },
  ]);
  const noPack = pageRows({ packaging_needed: "no", packaging_type: "Belly band", finish_text: "Clear glass, colored PP top" });
  assert.deepEqual(noPack.map((r) => r.label), ["Finish for all renders", "Packaging needed"]);
});

test("the subtitle carries number, option, category and new", () => {
  assert.equal(pageSubtitle({ item_number: "40125", option_label: "Option 2", category: "Baking", is_new: 1 }), "#40125 · Option 2 · Baking · New");
  assert.equal(pageSubtitle({}), "");
});

test("the colorway table names each colorway once and spells out codes", () => {
  const palette = [{ id: "p1", name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" }];
  const rows = colorwayTable(
    {
      variants: [
        { label: "Colorway 1", parts: [{ part: "Shell", color_kind: "palette", palette_id: "p1" }, { part: "Button", color_kind: "pantone", pantone: "Warm Gray 7 C" }] },
        { label: "Set 2", print_name: "Wavecrest", parts: [] },
      ],
    },
    palette,
  );
  assert.deepEqual(rows, [
    { colorway: "Colorway 1", span: 2, part: "Shell", color: "Crepe · 5035 C", code: "#e6d5cb", hex: "#e6d5cb" },
    { colorway: null, span: 0, part: "Button", color: "Warm Gray 7 C", code: "", hex: null },
    { colorway: "Set 2 · Print: Wavecrest", span: 1, part: "—", color: "—", code: "", hex: null },
  ]);
});

test("the cover follows the deck's cover; the file name is tidy", () => {
  const facts = coverFacts({ title: "Spring line review", account: "Retailer A", deadline: "2027-03-20", meeting_date: "2027-04-02", round: 2 });
  assert.deepEqual(facts.map((f) => f.label), ["Due date", "Program or meeting", "Account", "Meeting date", "Round"]);
  assert.equal(facts[0].value, "Sat, Mar 20, 2027");
  assert.equal(exportFileName({ title: 'Spring: line/review "A"', round: 2 }), "Spring line review A - round 2.pdf");
});

test("long colorway lists or notes move to a follow-on page instead of being cut off", async () => {
  const { needsSecondPage } = await import("../public/js/request-export-model.js");
  const parts = (n) => Array.from({ length: n }, (_, i) => ({ part: `P${i}` }));
  assert.equal(needsSecondPage({ variants: [{ parts: parts(4) }], notes: "Short" }), false);
  assert.equal(needsSecondPage({ variants: [{ parts: parts(6) }, { parts: parts(5) }] }), true);
  assert.equal(needsSecondPage({ notes: "x".repeat(501) }), true);
  assert.equal(needsSecondPage({ variants: [{ parts: parts(7) }], notes: "x".repeat(260) }), true);
});
