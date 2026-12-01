import test from "node:test";
import assert from "node:assert/strict";
import {
  STEPS,
  createSaver,
  effectiveBrand,
  itemNameFromLook,
  itemSummary,
  palettePreview,
  parseQuickAdd,
  partColor,
  problemTarget,
  stepCounter,
} from "../public/js/request-form-model.js";

test("five steps, counted for phones", () => {
  assert.deepEqual(STEPS.map((s) => s.id), ["program", "palette", "packaging", "items", "review"]);
  assert.equal(stepCounter("palette"), "Step 2 of 5");
  assert.equal(stepCounter("nonsense"), "Step 1 of 5");
});

test("quick add takes one name per line and drops bullets, numbers and blanks", () => {
  assert.deepEqual(
    parseQuickAdd("- 4-pack mini push lights\n\n• Scalloped bowl  set\r\n2) Skimmer\n  10. Basket   \n*  Lid"),
    ["4-pack mini push lights", "Scalloped bowl set", "Skimmer", "Basket", "Lid"],
  );
  assert.deepEqual(parseQuickAdd("6-piece set\n12oz mug"), ["6-piece set", "12oz mug"], "numbers in names stay");
  assert.equal(parseQuickAdd(Array(150).fill("x").join("\n")).length, 100);
  assert.deepEqual(parseQuickAdd(null), []);
});

test("the default brand fills an item's brand until it's changed", () => {
  assert.deepEqual(effectiveBrand(null, "Core Kitchen"), { value: "Core Kitchen", isDefault: true });
  assert.deepEqual(effectiveBrand("  ", "Core Kitchen"), { value: "Core Kitchen", isDefault: true });
  assert.deepEqual(effectiveBrand("Other brand", "Core Kitchen"), { value: "Other brand", isDefault: false });
  assert.deepEqual(effectiveBrand(null, ""), { value: null, isDefault: false });
});

test("item cards summarize layout, packaging, colorways and the first image", () => {
  const s = itemSummary({
    name: "Mini push lights",
    option_label: "Option 2",
    arrangement: "lineup",
    packaging_needed: "yes",
    packaging_type: "Backer card",
    peggable: true,
    variants: [{}, {}, {}, {}],
    assets: [
      { id: "a0", kind: "item_image", has_thumb: 0 },
      { id: "a1", kind: "reference_graphic", has_thumb: 1 },
      { id: "a2", kind: "item_image", has_thumb: 1 },
    ],
  });
  assert.deepEqual(s, {
    title: "Mini push lights · Option 2",
    arrangement: "Lineup",
    packaging: "Backer card (peggable)",
    colorways: "4 colorways",
    thumbAssetId: "a2",
    imageCount: 2,
  });
  const empty = itemSummary({ name: "" });
  assert.equal(empty.title, "Untitled item");
  assert.equal(empty.arrangement, "Layout not set");
  assert.equal(empty.packaging, "Packaging not set");
  assert.equal(empty.colorways, "No colorways");
});

test("saved looks become item names", () => {
  assert.equal(itemNameFromLook({ finish_name: "Matte Black", material_label: "S. Steel" }), "Matte Black · S. Steel");
  assert.equal(itemNameFromLook({}), "Saved look");
});

test("the palette preview lists only the colors an item doesn't have yet", () => {
  const palette = [
    { id: "p1", name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" },
    { id: "p2", name: "Moss" },
    { id: "p3", name: "", pantone: "543 C" },
  ];
  const preview = palettePreview(palette, [{ label: "crepe", parts: [] }, { label: "x", parts: [{ palette_id: "p2" }] }]);
  assert.deepEqual(preview, [{ id: "p3", label: "543 C", hex: null }]);
});

test("color chips read the part's color in words", () => {
  const palette = [{ id: "p1", name: "Crepe", pantone: "5035 C", hex: "#e6d5cb" }];
  assert.deepEqual(partColor({ color_kind: "palette", palette_id: "p1" }, palette), { text: "Crepe · 5035 C", hex: "#e6d5cb" });
  assert.equal(partColor({ color_kind: "palette", palette_id: "gone" }, palette).text, "Palette color removed");
  assert.deepEqual(partColor({ color_kind: "pantone", pantone: "4155 C", hex: "#b4a89a" }), { text: "4155 C", hex: "#b4a89a" });
  assert.equal(partColor({ color_kind: "finish", finish_name: "Brushed", finish_hex: "#c0c0c0" }).text, "Brushed");
  assert.equal(partColor({ color_kind: "material", material_text: "bamboo" }).text, "bamboo");
  assert.equal(partColor({ needs_help: true }).help, true);
  assert.equal(partColor({}).empty, true);
});

test("submit problems point at their step, item and section", () => {
  assert.deepEqual(problemTarget({ field: "account" }), { step: "program", field: "account" });
  assert.deepEqual(problemTarget({ field: "items" }), { step: "items" });
  assert.deepEqual(problemTarget({ field: "packaging_type", item_id: "i1" }), {
    step: "items",
    itemId: "i1",
    section: "packaging",
    field: "packaging_type",
    variantId: null,
  });
  assert.equal(problemTarget({ field: "color", item_id: "i1", variant_id: "v1" }).section, "colorways");
  assert.equal(problemTarget({ field: "images", item_id: "i1" }).section, "images");
});

/** A saver with a manual clock, so tests control when the pause ends. */
function manualSaver(send) {
  const timers = new Map();
  let n = 0;
  const statuses = [];
  const saver = createSaver({
    send,
    delay: 600,
    onStatus: (s) => statuses.push(s),
    setTimer: (fn) => (timers.set(++n, fn), n),
    clearTimer: (id) => timers.delete(id),
  });
  const tick = async () => {
    const fns = [...timers.values()];
    timers.clear();
    fns.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 0));
  };
  return { saver, tick, statuses };
}

test("autosave merges quick edits into one send per target", async () => {
  const sent = [];
  const { saver, tick, statuses } = manualSaver(async (key, payload) => sent.push([key, payload]));
  saver.queue("request", { title: "Spring" });
  saver.queue("request", { account: "Retailer A" });
  saver.queue("item:1", { name: "Mug" });
  assert.equal(sent.length, 0, "nothing goes until the pause");
  await tick();
  assert.deepEqual(sent, [
    ["request", { title: "Spring", account: "Retailer A" }],
    ["item:1", { name: "Mug" }],
  ]);
  assert.equal(statuses.at(-1), "saved");
  assert.equal(saver.busy, false);
});

test("autosave sends one at a time per target, and replace sends the latest whole", async () => {
  const sent = [];
  let release;
  const { saver, tick } = manualSaver(
    (key, payload) =>
      new Promise((resolve) => {
        sent.push(payload);
        release = resolve;
      }),
  );
  saver.queue("palette", [{ name: "Crepe" }], "replace");
  await tick();
  assert.equal(sent.length, 1);
  saver.queue("palette", [{ name: "Crepe" }, { name: "Moss" }], "replace");
  saver.queue("palette", [{ name: "Crepe" }, { name: "Moss" }, { name: "Sky" }], "replace");
  await tick();
  assert.equal(sent.length, 1, "waits for the first send to finish");
  release();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent[1], [{ name: "Crepe" }, { name: "Moss" }, { name: "Sky" }]);
  release();
});

test("a failed save is kept, merged with newer edits and retried on flush", async () => {
  const sent = [];
  let fail = true;
  const { saver, tick, statuses } = manualSaver(async (key, payload) => {
    sent.push(payload);
    if (fail) throw new Error("offline");
  });
  saver.queue("item:1", { name: "Mug" });
  await tick();
  assert.equal(statuses.at(-1), "error");
  saver.queue("item:1", { notes: "Lid open" });
  fail = false;
  await saver.flush();
  assert.deepEqual(sent.at(-1), { name: "Mug", notes: "Lid open" });
  assert.equal(statuses.at(-1), "saved");
});

test("drain hands back what's waiting, for a last save as the page closes", () => {
  const { saver } = manualSaver(async () => {});
  saver.queue("request", { title: "A" });
  saver.queue("variant:9", { label: "Set 1" });
  assert.deepEqual(saver.drain(), [
    { key: "request", payload: { title: "A" } },
    { key: "variant:9", payload: { label: "Set 1" } },
  ]);
  assert.equal(saver.busy, false);
});
