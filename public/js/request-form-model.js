/**
 * The render request form's logic without the page: steps, labels, quick add, default brand,
 * palette preview, where a submit problem lives, and the autosave queue. Pure, so it is unit tested
 * in Node (test/request-form-model.test.mjs). Used by request-form.js.
 */

export const STEPS = [
  { id: "program", label: "Program" },
  { id: "palette", label: "Palette" },
  { id: "packaging", label: "Packaging brief", optional: true },
  { id: "items", label: "Items" },
  { id: "review", label: "Review and submit" },
];

export function stepIndex(id) {
  const i = STEPS.findIndex((s) => s.id === id);
  return i < 0 ? 0 : i;
}

/** "Step 2 of 5", for phones where the full stepper doesn't fit. */
export function stepCounter(id) {
  return `Step ${stepIndex(id) + 1} of ${STEPS.length}`;
}

export const ARRANGEMENTS = [
  ["single", "Single"],
  ["lineup", "Lineup"],
  ["nested", "Nested"],
  ["group", "Group"],
];
export const PACKAGING_STATES = [
  ["out", "Out of packaging"],
  ["in", "In packaging"],
  ["in_and_out", "In and out of packaging"],
];
export const PACKAGING_NEEDED = [
  ["yes", "Yes"],
  ["no", "No"],
  ["na", "Not applicable"],
];
export const DIELINE_STATUSES = [
  ["have", "We have it"],
  ["need", "We need one"],
  ["reuse_item", "Reuse another item's"],
  ["reuse_other", "Reuse another program's"],
  ["mock_white", "Mock up a white pack"],
];
/** The packaging types seen in render request decks; anything else can be typed in. */
export const PACKAGING_TYPES = [
  "Belly band",
  "Backer card",
  "Backer card with blister",
  "Trap blister",
  "Open window box",
  "Colored box with window",
  "Colored box with die cut",
  "Acetate box",
  "X-band",
  "Header card",
  "Hang tag",
  "Color sticker",
  "Shrink wrap with sticker",
  "Gift box",
];
export const CATEGORIES = ["Baking", "Healthy eating", "Italian", "Asian", "Ecom", "Cleaning", "Organization"];

const label = (pairs, value) => pairs.find(([v]) => v === value)?.[1] ?? null;
export const arrangementLabel = (v) => label(ARRANGEMENTS, v);
export const packagingStateLabel = (v) => label(PACKAGING_STATES, v);
export const dielineLabel = (v) => label(DIELINE_STATUSES, v);

/**
 * Quick add: one item name per line. Bullets and list numbers pasted from a deck or email are
 * dropped, as are blank lines; at most `max` names.
 */
export function parseQuickAdd(text, max = 100) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•–·]|\d+[.)])\s+/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .slice(0, max);
}

/** An item's brand field: its own value, or the program's default brand until it's changed. */
export function effectiveBrand(itemValue, defaultBrand) {
  const own = typeof itemValue === "string" ? itemValue.trim() : "";
  if (own) return { value: own, isDefault: false };
  const fallback = typeof defaultBrand === "string" ? defaultBrand.trim() : "";
  return { value: fallback || null, isDefault: !!fallback };
}

/** What an item card shows. */
export function itemSummary(item) {
  const variants = item.variants ?? [];
  const imageKinds = ["item_image", "snapshot", "reference_render"];
  const image = (item.assets ?? []).find((a) => a.has_thumb && imageKinds.includes(a.kind));
  let packaging = "Packaging not set";
  if (item.packaging_needed === "no") packaging = "No packaging";
  else if (item.packaging_needed === "na") packaging = "Packaging n/a";
  else if (item.packaging_needed === "yes") packaging = item.packaging_type ? `${item.packaging_type}${item.peggable ? " (peggable)" : ""}` : "Packaging: type not set";
  return {
    title: [item.name?.trim() || "Untitled item", item.option_label].filter(Boolean).join(" · "),
    arrangement: arrangementLabel(item.arrangement) ?? "Layout not set",
    packaging,
    colorways: variants.length ? `${variants.length} colorway${variants.length === 1 ? "" : "s"}` : "No colorways",
    thumbAssetId: image?.id ?? null,
    imageCount: (item.assets ?? []).filter((a) => imageKinds.includes(a.kind)).length,
  };
}

/** A name for an item made from a saved look: "Matte Black · S. Steel". */
export function itemNameFromLook(look) {
  return [look.finish_name, look.material_label].filter(Boolean).join(" · ") || "Saved look";
}

/**
 * The colorways "render in every palette color" would add: one per palette color the item doesn't
 * have yet (same rule as the server's expand-palette).
 */
export function palettePreview(palette, variants) {
  const labels = new Set((variants ?? []).map((v) => String(v.label ?? "").trim().toLowerCase()).filter(Boolean));
  const used = new Set((variants ?? []).flatMap((v) => (v.parts ?? []).map((p) => p.palette_id)).filter(Boolean));
  return (palette ?? [])
    .map((p, i) => ({ id: p.id, label: String(p.name ?? "").trim() || String(p.pantone ?? "").trim() || `Color ${i + 1}`, hex: p.hex ?? null }))
    .filter((p) => !used.has(p.id) && !labels.has(p.label.toLowerCase()));
}

/** How a colorway part's color reads on its chip, and the swatch to show. */
export function partColor(part, palette = [], finishes = {}) {
  if (part.needs_help && !part.color_kind) return { text: "ID to help pick", hex: null, help: true };
  switch (part.color_kind) {
    case "palette": {
      const p = palette.find((x) => x.id === part.palette_id);
      if (!p) return { text: "Palette color removed", hex: null };
      return { text: [p.name, p.pantone].filter(Boolean).join(" · ") || "Palette color", hex: p.hex ?? part.hex ?? null };
    }
    case "pantone":
      return { text: part.pantone || part.hex || "Pantone", hex: part.hex ?? null };
    case "finish": {
      const f = finishes[part.finish_id] ?? { name: part.finish_name, hex_color: part.finish_hex };
      return { text: f.name || "Finish", hex: f.hex_color ?? null };
    }
    case "material":
      return { text: part.material_text || "Material", hex: null };
    default:
      return { text: "Pick a color", hex: null, empty: true };
  }
}

const HEADER_FIELDS = new Set(["title", "account", "meeting_date", "deadline", "round", "default_brand"]);
const SECTION_FOR_FIELD = {
  name: "basics",
  arrangement: "finish",
  images: "images",
  packaging_needed: "packaging",
  packaging_type: "packaging",
  packaging_brand: "packaging",
  dieline_status: "packaging",
  dieline_item_id: "packaging",
  dieline_note: "packaging",
  render_each_palette_color: "colorways",
  label: "colorways",
  part: "colorways",
  color: "colorways",
};

/** Where to take someone to fix a submit problem: the step, and the item and section if any. */
export function problemTarget(problem) {
  if (HEADER_FIELDS.has(problem.field)) return { step: "program", field: problem.field };
  if (problem.field === "items" || !problem.item_id) return { step: "items" };
  return {
    step: "items",
    itemId: problem.item_id,
    section: SECTION_FOR_FIELD[problem.field] ?? "basics",
    field: problem.field,
    variantId: problem.variant_id ?? null,
  };
}

/**
 * Autosave: changes are queued per target ("request", "item:<id>", ...), merged, and sent after a
 * pause. One send per target at a time, in order; whatever changed meanwhile goes in the next send.
 * `send(key, payload)` returns a promise; `onStatus("saving" | "saved" | "error", detail)`.
 */
export function createSaver({ send, delay = 600, onStatus = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const pending = new Map(); // key -> { payload, mode }
  const timers = new Map();
  const inflight = new Map(); // key -> promise
  let failures = 0;

  const report = () => {
    if (inflight.size) onStatus("saving");
    else if (failures) onStatus("error");
    else if (pending.size) onStatus("saving");
    else onStatus("saved");
  };

  async function sendKey(key) {
    clearTimer(timers.get(key));
    timers.delete(key);
    while (inflight.has(key)) await inflight.get(key).catch(() => {});
    const entry = pending.get(key);
    if (!entry) return;
    pending.delete(key);
    const p = Promise.resolve()
      .then(() => send(key, entry.payload))
      .then(
        (result) => {
          failures = 0;
          return result;
        },
        (err) => {
          failures += 1;
          // Keep the change so the next edit or flush retries it, merged with anything newer.
          const newer = pending.get(key);
          pending.set(key, newer ? { ...newer, payload: entry.mode === "merge" && newer.mode === "merge" ? { ...entry.payload, ...newer.payload } : newer.payload } : entry);
          onStatus("error", err);
          // Try again on its own after a pause that grows with each failure (up to 30s).
          clearTimer(timers.get(key));
          timers.set(key, setTimer(() => sendKey(key).catch(() => {}), Math.min(30000, 5000 * failures)));
          throw err;
        },
      )
      .finally(() => {
        inflight.delete(key);
        report();
      });
    inflight.set(key, p);
    report();
    return p;
  }

  return {
    /** Queue a change. "merge" adds fields to what's waiting; "replace" sends this payload whole. */
    queue(key, payload, mode = "merge") {
      const prev = pending.get(key);
      pending.set(key, { mode, payload: mode === "merge" && prev?.mode === "merge" ? { ...prev.payload, ...payload } : payload });
      clearTimer(timers.get(key));
      timers.set(key, setTimer(() => sendKey(key).catch(() => {}), delay));
      report();
    },
    /** Send now: one target, or everything waiting. Resolves when those sends finish. */
    async flush(key) {
      const keys = key ? [key] : [...new Set([...pending.keys(), ...inflight.keys()])];
      await Promise.all(keys.map((k) => sendKey(k)));
    },
    /** Payloads still waiting, for a last-chance save when the page closes. */
    drain() {
      const out = [...pending.entries()].map(([key, e]) => ({ key, payload: e.payload }));
      for (const t of timers.values()) clearTimer(t);
      timers.clear();
      pending.clear();
      return out;
    },
    get busy() {
      return pending.size > 0 || inflight.size > 0;
    },
  };
}
