import test from "node:test";
import assert from "node:assert/strict";
import {
  HEADER_FIELDS,
  ITEM_FIELDS,
  LIMITS,
  assembleItems,
  cleanFields,
  cleanItem,
  cleanList,
  cleanPackagingBrief,
  cleanReorder,
  cleanVariant,
  copyName,
  expandPaletteVariants,
  isDate,
  normalizeHex,
  parsePackagingBrief,
  planOption,
  validateForSubmit,
  PALETTE_FIELDS,
  type SubmitItem,
  type SubmitRequest,
} from "../src/render-request-schema.ts";

test("header fields: drafts allow blanks, but types and values are checked", () => {
  const ok = cleanFields(
    { title: "  Spring line review ", account: "", meeting_date: "2027-04-02", round: "2", deadline: null },
    HEADER_FIELDS,
  );
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value, {
    title: "Spring line review",
    account: null,
    meeting_date: "2027-04-02",
    round: 2,
    deadline: null,
  });

  const bad = cleanFields({ meeting_date: "2027-02-30", round: 0, status: "Shipped", colour: "red" }, HEADER_FIELDS);
  assert.equal(bad.errors.length, 4);
  assert.ok(bad.errors.some((e) => e.includes("Unknown field: colour")));
});

test("dates and hex colors are normalized or refused", () => {
  assert.ok(isDate("2028-02-29"));
  assert.ok(!isDate("2027-02-29"));
  assert.ok(!isDate("4/2/2027"));
  assert.equal(normalizeHex("ABC"), "#aabbcc");
  assert.equal(normalizeHex("#A1b2C3"), "#a1b2c3");
  assert.equal(normalizeHex("red"), null);
});

test("item fields: booleans become 0/1, enums are checked, name never null", () => {
  const { value, errors } = cleanItem({
    name: null,
    is_new: true,
    peggable: false,
    arrangement: "lineup",
    packaging_needed: "yes",
    dieline_status: "need",
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(value.fields, {
    name: "",
    is_new: 1,
    peggable: 0,
    arrangement: "lineup",
    packaging_needed: "yes",
    dieline_status: "need",
  });
  assert.equal(cleanItem({ arrangement: "pile" }).errors.length, 1);
  assert.equal(cleanItem({ is_new: "yes" }).errors.length, 1);
  assert.equal(cleanItem({ notes: "x".repeat(4001) }).errors.length, 1);
  // variants are only accepted where the route allows them
  assert.equal(cleanItem({ variants: [] }).errors.length, 1);
  assert.equal(cleanItem({ variants: [] }, { withVariants: true }).errors.length, 0);
  assert.ok(Object.keys(ITEM_FIELDS).includes("assignee_id"));
});

test("colorways carry their parts; a part's color kind is checked", () => {
  const { value, errors } = cleanVariant({
    label: "Colorway 1",
    parts: [
      { part: "Handle", color_kind: "pantone", pantone: "4155 C", hex: "#B4A89A" },
      { part: "Basket", color_kind: "material", material_text: "bamboo" },
    ],
  });
  assert.deepEqual(errors, []);
  assert.equal(value.parts?.length, 2);
  assert.equal(value.parts?.[0].hex, "#b4a89a");
  assert.equal(cleanVariant({ label: "x" }).value.parts, undefined, "no parts key leaves parts alone");
  assert.equal(cleanVariant({ parts: [{ part: "Lid", color_kind: "glitter" }] }).errors.length, 1);
  const tooMany = Array.from({ length: LIMITS.partsPerVariant + 1 }, () => ({ part: "p" }));
  assert.equal(cleanVariant({ parts: tooMany }).errors.length, 1);
});

test("palette lists keep ids so colorway links survive an edit", () => {
  const { value, errors } = cleanList(
    [{ id: "pal-1", name: "Crepe", pantone: "5035 C" }, { name: "Moss", hex: "8a9a5b" }],
    PALETTE_FIELDS,
    LIMITS.palette,
    "palette",
  );
  assert.deepEqual(errors, []);
  assert.equal(value[0].id, "pal-1");
  assert.equal(value[1].id, undefined);
  assert.equal(value[1].hex, "#8a9a5b");
  assert.equal(cleanList("nope", PALETTE_FIELDS, 5, "palette").errors.length, 1);
});

test("packaging brief: blank is no brief; languages are deduplicated", () => {
  assert.deepEqual(cleanPackagingBrief({ style: " ", languages: [], brand: "" }), { value: null, errors: [] });
  const { value, errors } = cleanPackagingBrief({ style: "Artwork wraps onto the pack", languages: ["French", "French ", "Spanish"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(parsePackagingBrief(value), {
    style: "Artwork wraps onto the pack",
    languages: ["French", "Spanish"],
    brand: null,
  });
  assert.equal(cleanPackagingBrief({ languages: "French" }).errors.length, 1);
  assert.equal(cleanPackagingBrief({ tone: "loud" }).errors.length, 1);
  assert.equal(parsePackagingBrief("{not json"), null);
});

test("a reorder must list every item exactly once", () => {
  assert.deepEqual(cleanReorder(["b", "a"], ["a", "b"]).value, ["b", "a"]);
  assert.equal(cleanReorder(["a"], ["a", "b"]).errors.length, 1);
  assert.equal(cleanReorder(["a", "a"], ["a", "b"]).errors.length, 1);
  assert.equal(cleanReorder(["a", "c"], ["a", "b"]).errors.length, 1);
});

test("add option: an unlabeled item becomes Option 1 and the copy takes the next number", () => {
  assert.deepEqual(planOption(null, []), { sourceLabel: "Option 1", newLabel: "Option 2" });
  assert.deepEqual(planOption("Option 1", ["Option 2"]), { sourceLabel: null, newLabel: "Option 3" });
  assert.deepEqual(planOption("Option 2", ["Option 1", "option 4"]), { sourceLabel: null, newLabel: "Option 5" });
});

test("duplicates are named so they can be told apart", () => {
  assert.equal(copyName("Mug", []), "Mug (copy)");
  assert.equal(copyName("Mug", ["Mug (copy)"]), "Mug (copy 2)");
  assert.equal(copyName("Mug (copy)", ["Mug (copy)", "mug (copy 2)"]), "Mug (copy 3)");
  assert.equal(copyName("", []), "Untitled item (copy)");
});

test("render in every palette color adds one colorway per color it doesn't have yet", () => {
  const palette = [
    { id: "p1", name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" },
    { id: "p2", name: "Moss", pantone: "4190 C", hex: null },
    { id: "p3", name: "", pantone: "Warm Gray 7 C", hex: null },
  ];
  const plans = expandPaletteVariants(palette, [
    { label: "crepe", palette_ids: [] },
    { label: "Something else", palette_ids: ["p2"] },
  ]);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].label, "Warm Gray 7 C");
  assert.deepEqual(plans[0].parts[0], {
    part: "All",
    color_kind: "palette",
    palette_id: "p3",
    pantone: "Warm Gray 7 C",
    hex: null,
    finish_id: null,
    material_text: null,
    needs_help: 0,
  });
  assert.equal(expandPaletteVariants(palette, [], "Body").length, 3);
  assert.equal(expandPaletteVariants(palette, [], "Body")[0].parts[0].part, "Body");
});

const goodItem = (over: Partial<SubmitItem> = {}): SubmitItem => ({
  id: "i1",
  name: "Mini push lights",
  arrangement: "lineup",
  packaging_needed: "no",
  packaging_type: null,
  packaging_brand: null,
  dieline_status: null,
  dieline_item_id: null,
  dieline_note: null,
  render_each_palette_color: 0,
  image_count: 1,
  variants: [],
  ...over,
});

const goodRequest = (over: Partial<SubmitRequest> = {}): SubmitRequest => ({
  title: "Spring line review",
  account: "Retailer A",
  meeting_date: "2027-04-02",
  deadline: "2027-03-20",
  default_brand: null,
  palette_count: 0,
  items: [goodItem()],
  ...over,
});

test("submit: a complete request passes", () => {
  assert.deepEqual(validateForSubmit(goodRequest()), []);
});

test("submit: the header and at least one item are required", () => {
  const problems = validateForSubmit(goodRequest({ title: " ", account: null, meeting_date: null, deadline: null, items: [] }));
  assert.deepEqual(
    problems.map((p) => p.field),
    ["title", "account", "meeting_date", "deadline", "items"],
  );
});

test("submit: each item needs a name, arrangement, image and packaging answer", () => {
  const problems = validateForSubmit(
    goodRequest({ items: [goodItem({ name: "", arrangement: null, image_count: 0, packaging_needed: null })] }),
  );
  assert.deepEqual(problems.map((p) => p.field), ["name", "arrangement", "images", "packaging_needed"]);
  assert.ok(problems.every((p) => p.item_id === "i1"));
});

test("submit: packaging fields are needed only when packaging is yes; default brand fills the brand", () => {
  const yes = goodItem({ packaging_needed: "yes" });
  assert.deepEqual(
    validateForSubmit(goodRequest({ items: [yes] })).map((p) => p.field),
    ["packaging_type", "packaging_brand", "dieline_status"],
  );
  const filled = goodItem({ packaging_needed: "yes", packaging_type: "Backer card", dieline_status: "have" });
  assert.deepEqual(validateForSubmit(goodRequest({ default_brand: "Core Kitchen", items: [filled] })), []);
  const reuse = goodItem({ ...filled, packaging_brand: "Core Kitchen", dieline_status: "reuse_item", dieline_item_id: "gone" });
  assert.deepEqual(validateForSubmit(goodRequest({ items: [reuse] })).map((p) => p.field), ["dieline_item_id"]);
  const other = goodItem({ ...filled, packaging_brand: "Core Kitchen", dieline_status: "reuse_other" });
  assert.deepEqual(validateForSubmit(goodRequest({ items: [other] })).map((p) => p.field), ["dieline_note"]);
});

test("submit: colorway parts need a color unless ID is asked to help", () => {
  const part = (over = {}) => ({
    part: "Handle",
    color_kind: null,
    pantone: null,
    hex: null,
    palette_id: null,
    finish_id: null,
    material_text: null,
    needs_help: 0,
    ...over,
  });
  const item = goodItem({
    variants: [
      {
        id: "v1",
        label: "",
        parts: [part(), part({ needs_help: 1 }), part({ color_kind: "pantone", pantone: "4155 C" }), part({ part: "" , color_kind: "material", material_text: "bamboo" })],
      },
    ],
  });
  const problems = validateForSubmit(goodRequest({ items: [item] }));
  assert.deepEqual(problems.map((p) => p.field), ["label", "color", "part"]);
  assert.ok(problems.every((p) => p.variant_id === "v1"));
});

test("submit: render in every palette color needs a palette", () => {
  const item = goodItem({ render_each_palette_color: 1 });
  assert.deepEqual(validateForSubmit(goodRequest({ items: [item] })).map((p) => p.field), ["render_each_palette_color"]);
  assert.deepEqual(validateForSubmit(goodRequest({ items: [item], palette_count: 5 })), []);
});

test("items are assembled in order with their colorways, parts and images", () => {
  const items = assembleItems(
    [
      { id: "b", sort: 1, name: "B", is_new: 0 },
      { id: "a", sort: 0, name: "A", is_new: 1 },
    ],
    [
      { id: "v2", item_id: "a", sort: 1, label: "Colorway 2" },
      { id: "v1", item_id: "a", sort: 0, label: "Colorway 1" },
    ],
    [{ id: "pt1", variant_id: "v1", sort: 0, part: "Lid", needs_help: 1 }],
    [{ id: "as1", item_id: "b", kind: "item_image" }, { id: "as2", item_id: null, kind: "color_story" }],
  );
  assert.deepEqual(items.map((i) => i.id), ["a", "b"]);
  assert.equal(items[0].is_new, true);
  assert.equal(items[1].is_new, false);
  const variants = items[0].variants as { id: string; parts: { needs_help: boolean }[] }[];
  assert.deepEqual(variants.map((v) => v.id), ["v1", "v2"]);
  assert.equal(variants[0].parts[0].needs_help, true);
  assert.deepEqual((items[1].assets as { id: string }[]).map((a) => a.id), ["as1"]);
});
