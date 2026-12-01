/**
 * Render request v2: field rules, submit checks and the pure planning behind duplicate, add option
 * and "render in every palette color". No I/O, so it is unit tested in Node and reused by the Worker.
 * Spec: docs/15-render-request-v2.md.
 *
 * Drafts allow blanks: the cleaners check types, allowed values and lengths only. What a request
 * needs before ID can pick it up is checked by validateForSubmit.
 */

export const REQUEST_STATUSES = ["Draft", "Submitted", "In Progress", "Delivered", "Revision Requested"] as const;
export const ITEM_STATUSES = ["Not Started", "In Progress", "Needs Info", "Ready for Review", "Changes Requested", "Approved"] as const;
export const ARRANGEMENTS = ["single", "lineup", "nested", "group"] as const;
export const PACKAGING_STATES = ["out", "in", "in_and_out"] as const;
export const PACKAGING_NEEDED = ["yes", "no", "na"] as const;
export const DIELINE_STATUSES = ["have", "need", "reuse_item", "reuse_other", "mock_white"] as const;
export const COLOR_KINDS = ["pantone", "palette", "finish", "material"] as const;
export const ASSET_KINDS = [
  "item_image",
  "reference_render",
  "reference_graphic",
  "stock_example",
  "color_story",
  "dieline",
  "translation",
  "delivered_render",
  "snapshot",
] as const;
/** Asset kinds that count as "an image of the item" when submitting. */
export const ITEM_IMAGE_KINDS = ["item_image", "reference_render", "snapshot"] as const;

const META_KEYS = ["view", "product", "material", "body", "logo", "graphic", "camera", "taken_at"];

/**
 * The details a snapshot was captured with (JSON from the browser): known keys only, short text,
 * at most 2 KB. Returns the JSON to store, or an error.
 */
export function cleanSnapshotMeta(input: unknown): { value: string | null; error?: string } {
  if (input === null || input === undefined || input === "") return { value: null };
  let parsed: unknown = input;
  if (typeof input === "string") {
    if (input.length > 2000) return { value: null, error: "Snapshot details are limited to 2,000 characters" };
    try {
      parsed = JSON.parse(input);
    } catch {
      return { value: null, error: "Snapshot details must be JSON" };
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { value: null, error: "Snapshot details must be an object" };
  const out: Record<string, unknown> = {};
  const short = (v: unknown) => (typeof v === "string" ? v.slice(0, 120) : null);
  const ref = (v: unknown) =>
    v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => ["id", "slug", "name", "label"].includes(k)).map(([k, x]) => [k, short(x)])) : null;
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!META_KEYS.includes(k)) continue;
    if (k === "camera") {
      const c = v as Record<string, unknown> | null;
      const num = (x: unknown, lo: number, hi: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : null);
      out.camera = c && typeof c === "object" ? { azimuth: num(c.azimuth, -180, 180), elevation: num(c.elevation, -90, 90), zoom: num(c.zoom, 0, 1000) } : null;
    } else if (["material", "body", "logo", "graphic"].includes(k)) out[k] = ref(v);
    else out[k] = short(v);
  }
  const json = JSON.stringify(out);
  return json.length > 2000 ? { value: null, error: "Snapshot details are limited to 2,000 characters" } : { value: json };
}

export const LIMITS = {
  items: 100,
  variantsPerItem: 40,
  partsPerVariant: 20,
  palette: 24,
  followups: 100,
  assetsPerItem: 20,
  languages: 10,
} as const;

export type Row = Record<string, string | number | null>;
export type Clean<T> = { value: T; errors: string[] };

type FieldSpec =
  | { kind: "text"; max: number; notNull?: boolean }
  | { kind: "bool" }
  | { kind: "enum"; values: readonly string[] }
  | { kind: "id" }
  | { kind: "int"; min: number; max: number }
  | { kind: "date" }
  | { kind: "hex" };

const text = (max: number, notNull = false): FieldSpec => ({ kind: "text", max, notNull });
const LONG = 4000;

export const HEADER_FIELDS: Record<string, FieldSpec> = {
  title: text(200, true),
  product_type: text(120),
  notes: text(LONG),
  deadline: { kind: "date" },
  account: text(120),
  meeting_date: { kind: "date" },
  round: { kind: "int", min: 1, max: 99 },
  default_brand: text(80),
  status: { kind: "enum", values: REQUEST_STATUSES },
};

export const ITEM_FIELDS: Record<string, FieldSpec> = {
  name: text(200, true),
  option_label: text(60),
  item_number: text(40),
  stock_image_id: text(40),
  category: text(80),
  is_new: { kind: "bool" },
  vendor: text(200),
  dimensions: text(400),
  render_1to1: { kind: "bool" },
  product_logo: text(80),
  finish_text: text(400),
  material_slug: text(40),
  finish_id: { kind: "id" },
  logo_finish_id: { kind: "id" },
  graphic_id: { kind: "id" },
  arrangement: { kind: "enum", values: ARRANGEMENTS },
  packaging_state: { kind: "enum", values: PACKAGING_STATES },
  notes: text(LONG),
  render_each_palette_color: { kind: "bool" },
  packaging_needed: { kind: "enum", values: PACKAGING_NEEDED },
  packaging_type: text(80),
  peggable: { kind: "bool" },
  packaging_brand: text(80),
  dieline_status: { kind: "enum", values: DIELINE_STATUSES },
  dieline_item_id: { kind: "id" },
  dieline_note: text(400),
  packaging_arrangement: text(400),
  reuse_render_note: text(400),
  status: { kind: "enum", values: ITEM_STATUSES },
  assignee_id: { kind: "id" },
};

export const VARIANT_FIELDS: Record<string, FieldSpec> = {
  label: text(80, true),
  print_name: text(120),
  quantity: { kind: "int", min: 1, max: 999 },
  notes: text(1000),
};

export const PART_FIELDS: Record<string, FieldSpec> = {
  part: text(80, true),
  color_kind: { kind: "enum", values: COLOR_KINDS },
  pantone: text(40),
  hex: { kind: "hex" },
  palette_id: { kind: "id" },
  finish_id: { kind: "id" },
  material_text: text(120),
  needs_help: { kind: "bool" },
};

export const PALETTE_FIELDS: Record<string, FieldSpec> = {
  name: text(80, true),
  pantone: text(40),
  hex: { kind: "hex" },
  finish_id: { kind: "id" },
};

export const FOLLOWUP_FIELDS: Record<string, FieldSpec> = {
  what: text(400, true),
  item_id: { kind: "id" },
  owner_id: { kind: "id" },
  due_date: { kind: "date" },
  done: { kind: "bool" },
};

/** Fields stored as 0/1 that the API returns as true/false. */
export const BOOL_FIELDS = new Set(
  [ITEM_FIELDS, PART_FIELDS]
    .flatMap((spec) => Object.entries(spec))
    .filter(([, s]) => s.kind === "bool")
    .map(([k]) => k),
);

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function isDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** "#abc", "ABC123", "#aabbcc" → "#aabbcc"; anything else is null. */
export function normalizeHex(v: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return `#${h.length === 3 ? [...h].map((c) => c + c).join("") : h}`;
}

function cleanValue(key: string, spec: FieldSpec, v: unknown): { value?: string | number | null; error?: string } {
  const blank = v === null || v === undefined || v === "";
  switch (spec.kind) {
    case "text": {
      if (blank) return { value: spec.notNull ? "" : null };
      if (typeof v !== "string") return { error: `${key} must be text` };
      const t = v.replace(/\r\n/g, "\n").trim();
      if (t.length > spec.max) return { error: `${key} is limited to ${spec.max} characters` };
      return { value: t || (spec.notNull ? "" : null) };
    }
    case "bool":
      if (blank || v === false || v === 0) return { value: 0 };
      if (v === true || v === 1) return { value: 1 };
      return { error: `${key} must be true or false` };
    case "enum":
      if (blank) return { value: null };
      if (typeof v !== "string" || !spec.values.includes(v)) {
        return { error: `${key} must be one of ${spec.values.join(", ")}` };
      }
      return { value: v };
    case "id":
      if (blank) return { value: null };
      if (typeof v !== "string" || v.length > 64) return { error: `${key} must be an id` };
      return { value: v };
    case "int": {
      if (blank) return { value: null };
      const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;
      if (typeof n !== "number" || !Number.isInteger(n) || n < spec.min || n > spec.max) {
        return { error: `${key} must be a whole number from ${spec.min} to ${spec.max}` };
      }
      return { value: n };
    }
    case "date":
      if (blank) return { value: null };
      if (typeof v !== "string" || !isDate(v)) return { error: `${key} must be a date (YYYY-MM-DD)` };
      return { value: v };
    case "hex": {
      if (blank) return { value: null };
      const h = typeof v === "string" ? normalizeHex(v) : null;
      return h ? { value: h } : { error: `${key} must be a hex color like #a1b2c3` };
    }
  }
}

/**
 * Clean the fields present in `input` (a PATCH sends only what changed). Unknown keys are errors
 * unless listed in `extra`, so a typo does not silently drop a change.
 */
export function cleanFields(
  input: unknown,
  spec: Record<string, FieldSpec>,
  extra: readonly string[] = [],
): Clean<Row> {
  const value: Row = {};
  const errors: string[] = [];
  if (!isObject(input)) return { value, errors: ["Send a JSON object"] };
  for (const [key, v] of Object.entries(input)) {
    const s = spec[key];
    if (!s) {
      if (!extra.includes(key)) errors.push(`Unknown field: ${key}`);
      continue;
    }
    const r = cleanValue(key, s, v);
    if (r.error) errors.push(r.error);
    else value[key] = r.value as string | number | null;
  }
  return { value, errors };
}

export interface PackagingBrief {
  style: string | null;
  languages: string[];
  brand: string | null;
}

/** The packaging brief, stored as JSON. All blank → null (no brief). */
export function cleanPackagingBrief(input: unknown): Clean<string | null> {
  if (input === null || input === undefined) return { value: null, errors: [] };
  if (!isObject(input)) return { value: null, errors: ["packaging_brief must be an object"] };
  const { value: row, errors } = cleanFields(
    { style: input.style, brand: input.brand },
    { style: text(2000), brand: text(80) },
  );
  for (const key of Object.keys(input)) {
    if (!["style", "brand", "languages"].includes(key)) errors.push(`Unknown packaging_brief field: ${key}`);
  }
  let languages: string[] = [];
  if (input.languages !== undefined && input.languages !== null) {
    if (!Array.isArray(input.languages) || input.languages.some((l) => typeof l !== "string")) {
      errors.push("packaging_brief.languages must be a list of languages");
    } else {
      languages = [...new Set((input.languages as string[]).map((l) => l.trim()).filter(Boolean))];
      if (languages.length > LIMITS.languages || languages.some((l) => l.length > 40)) {
        errors.push(`packaging_brief.languages is limited to ${LIMITS.languages} languages`);
      }
    }
  }
  const brief: PackagingBrief = { style: (row.style as string) ?? null, languages, brand: (row.brand as string) ?? null };
  const empty = !brief.style && !brief.brand && !brief.languages.length;
  return { value: empty ? null : JSON.stringify(brief), errors };
}

export function parsePackagingBrief(stored: string | null): PackagingBrief | null {
  if (!stored) return null;
  try {
    const b = JSON.parse(stored);
    return isObject(b)
      ? { style: (b.style as string) ?? null, languages: Array.isArray(b.languages) ? b.languages : [], brand: (b.brand as string) ?? null }
      : null;
  } catch {
    return null;
  }
}

/** A list of child rows (palette entries, colorway parts). Each keeps its optional `id`. */
export function cleanList(
  input: unknown,
  spec: Record<string, FieldSpec>,
  max: number,
  label: string,
): Clean<(Row & { id?: string })[]> {
  if (!Array.isArray(input)) return { value: [], errors: [`${label} must be a list`] };
  if (input.length > max) return { value: [], errors: [`${label} is limited to ${max} entries`] };
  const value: (Row & { id?: string })[] = [];
  const errors: string[] = [];
  input.forEach((entry, i) => {
    const r = cleanFields(entry, spec, ["id"]);
    errors.push(...r.errors.map((e) => `${label}[${i + 1}]: ${e}`));
    const id = isObject(entry) && typeof entry.id === "string" && entry.id ? entry.id : undefined;
    value.push(id ? { ...r.value, id } : r.value);
  });
  return { value, errors };
}

/** A new or updated colorway, with its parts when sent (parts replace the whole list). */
export function cleanVariant(input: unknown): Clean<{ fields: Row; parts?: Row[] }> {
  const r = cleanFields(input, VARIANT_FIELDS, ["parts", "id"]);
  if (!isObject(input) || input.parts === undefined) return { value: { fields: r.value }, errors: r.errors };
  const parts = cleanList(input.parts, PART_FIELDS, LIMITS.partsPerVariant, "parts");
  return { value: { fields: r.value, parts: parts.value }, errors: [...r.errors, ...parts.errors] };
}

/** An item; `variants` may come along on create and duplicate. */
export function cleanItem(input: unknown, { withVariants = false } = {}): Clean<{ fields: Row; variants: { fields: Row; parts?: Row[] }[] }> {
  const r = cleanFields(input, ITEM_FIELDS, withVariants ? ["variants"] : []);
  const variants: { fields: Row; parts?: Row[] }[] = [];
  const errors = [...r.errors];
  if (withVariants && isObject(input) && input.variants !== undefined) {
    if (!Array.isArray(input.variants) || input.variants.length > LIMITS.variantsPerItem) {
      errors.push(`variants must be a list of up to ${LIMITS.variantsPerItem}`);
    } else {
      input.variants.forEach((v, i) => {
        const c = cleanVariant(v);
        errors.push(...c.errors.map((e) => `variants[${i + 1}]: ${e}`));
        variants.push(c.value);
      });
    }
  }
  return { value: { fields: r.value, variants }, errors };
}

/** A reorder must name every existing id exactly once. */
export function cleanReorder(input: unknown, existing: readonly string[]): Clean<string[]> {
  if (!Array.isArray(input) || input.some((id) => typeof id !== "string")) {
    return { value: [], errors: ["ids must be a list of ids"] };
  }
  const ids = input as string[];
  const same = ids.length === existing.length && new Set(ids).size === ids.length && ids.every((id) => existing.includes(id));
  return same ? { value: ids, errors: [] } : { value: [], errors: ["ids must list every item exactly once"] };
}

// ---------------------------------------------------------------------------------------------
// Add option, duplicate and "render in every palette color"
// ---------------------------------------------------------------------------------------------

const OPTION_RE = /^option\s+(\d+)$/i;

/**
 * Adding an option to an item: the item becomes "Option 1" if it had no option label, and the new
 * copy takes the next number among items with the same name.
 */
export function planOption(
  sourceLabel: string | null,
  siblingLabels: readonly (string | null)[],
): { sourceLabel: string | null; newLabel: string } {
  const relabel = sourceLabel && sourceLabel.trim() ? null : "Option 1";
  const labels = [...siblingLabels, relabel ?? sourceLabel];
  const max = labels.reduce((m, l) => {
    const n = l ? OPTION_RE.exec(l.trim()) : null;
    return n ? Math.max(m, Number(n[1])) : m;
  }, 1);
  return { sourceLabel: relabel, newLabel: `Option ${max + 1}` };
}

/** The name a duplicate gets: "Mug" → "Mug (copy)", "Mug (copy)" → "Mug (copy 2)". */
export function copyName(name: string, existing: readonly string[]): string {
  const base = name.replace(/\s*\(copy(?: \d+)?\)$/i, "").trim() || "Untitled item";
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  let candidate = `${base} (copy)`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} (copy ${n})`;
  return candidate;
}

export interface PaletteEntry {
  id: string;
  name: string;
  pantone: string | null;
  hex: string | null;
}

export interface VariantPlan {
  label: string;
  parts: Row[];
}

/**
 * "Render in every palette color": one colorway per palette color the item doesn't have yet.
 * A color already counts when a colorway carries its name as the label or uses it for a part.
 */
export function expandPaletteVariants(
  palette: readonly PaletteEntry[],
  existing: readonly { label: string; palette_ids: readonly (string | null)[] }[],
  part = "All",
): VariantPlan[] {
  const labels = new Set(existing.map((v) => v.label.trim().toLowerCase()).filter(Boolean));
  const used = new Set(existing.flatMap((v) => v.palette_ids).filter(Boolean));
  return palette
    .map((p, i) => ({ p, label: p.name.trim() || p.pantone?.trim() || `Color ${i + 1}` }))
    .filter(({ p, label }) => !used.has(p.id) && !labels.has(label.toLowerCase()))
    .map(({ p, label }) => ({
      label,
      parts: [
        {
          part: part.trim() || "All",
          color_kind: "palette",
          palette_id: p.id,
          pantone: p.pantone,
          hex: p.hex,
          finish_id: null,
          material_text: null,
          needs_help: 0,
        },
      ],
    }));
}

// ---------------------------------------------------------------------------------------------
// Submit checks
// ---------------------------------------------------------------------------------------------

export interface Problem {
  field: string;
  message: string;
  item_id?: string;
  variant_id?: string;
}

export interface SubmitPart {
  part: string;
  color_kind: string | null;
  pantone: string | null;
  hex: string | null;
  palette_id: string | null;
  finish_id: string | null;
  material_text: string | null;
  needs_help: number | boolean;
}

export interface SubmitItem {
  id: string;
  name: string;
  arrangement: string | null;
  packaging_needed: string | null;
  packaging_type: string | null;
  packaging_brand: string | null;
  dieline_status: string | null;
  dieline_item_id: string | null;
  dieline_note: string | null;
  render_each_palette_color: number | boolean;
  /** Item images and reference renders, uploaded or as a legacy path. */
  image_count: number;
  variants: { id: string; label: string; parts: SubmitPart[] }[];
}

export interface SubmitRequest {
  title: string | null;
  account: string | null;
  meeting_date: string | null;
  deadline: string | null;
  default_brand: string | null;
  palette_count: number;
  items: SubmitItem[];
}

function partHasColor(p: SubmitPart): boolean {
  switch (p.color_kind) {
    case "pantone":
      return !!(p.pantone || p.hex);
    case "palette":
      return !!p.palette_id;
    case "finish":
      return !!p.finish_id;
    case "material":
      return !!p.material_text;
    default:
      return false;
  }
}

/**
 * What a request needs before it can be submitted. Each problem names its field (and item or
 * colorway) so the review step can link straight to it.
 */
export function validateForSubmit(req: SubmitRequest): Problem[] {
  const problems: Problem[] = [];
  const need = (field: string, ok: unknown, message: string) => {
    if (!ok) problems.push({ field, message });
  };
  need("title", req.title?.trim(), "Add the program or meeting name");
  need("account", req.account?.trim(), "Choose the account");
  need("meeting_date", req.meeting_date, "Add the meeting date");
  need("deadline", req.deadline, "Add the due date");
  if (!req.items.length) problems.push({ field: "items", message: "Add at least one item" });

  const itemIds = new Set(req.items.map((i) => i.id));
  for (const item of req.items) {
    const add = (field: string, message: string, variant_id?: string) =>
      problems.push({ field, message, item_id: item.id, ...(variant_id ? { variant_id } : {}) });
    const name = item.name.trim() || "An item";
    if (!item.name.trim()) add("name", "Name this item");
    if (!item.arrangement) add("arrangement", `${name}: choose single, lineup, nested or group`);
    if (!item.image_count) add("images", `${name}: add an item image or a reference path`);
    if (!item.packaging_needed) add("packaging_needed", `${name}: say whether packaging is needed`);
    if (item.packaging_needed === "yes") {
      if (!item.packaging_type) add("packaging_type", `${name}: choose the packaging type`);
      if (!item.packaging_brand && !req.default_brand) add("packaging_brand", `${name}: choose the packaging brand`);
      if (!item.dieline_status) add("dieline_status", `${name}: say whether there's a dieline`);
      if (item.dieline_status === "reuse_item" && (!item.dieline_item_id || !itemIds.has(item.dieline_item_id))) {
        add("dieline_item_id", `${name}: pick the item whose dieline to reuse`);
      }
      if (item.dieline_status === "reuse_other" && !item.dieline_note?.trim()) {
        add("dieline_note", `${name}: say which program's dieline to reuse`);
      }
    }
    if (item.render_each_palette_color && !req.palette_count) {
      add("render_each_palette_color", `${name}: add the program palette, or turn off "render in every palette color"`);
    }
    item.variants.forEach((v, i) => {
      const label = v.label.trim() || `Colorway ${i + 1}`;
      if (!v.label.trim()) add("label", `${name}: name colorway ${i + 1}`, v.id);
      v.parts.forEach((p, j) => {
        if (!p.part.trim()) add("part", `${name}, ${label}: name part ${j + 1}`, v.id);
        if (!p.needs_help && !partHasColor(p)) {
          add("color", `${name}, ${label}: pick a color for ${p.part.trim() || `part ${j + 1}`}, or ask ID to help`, v.id);
        }
      });
    });
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Response shape
// ---------------------------------------------------------------------------------------------

/** 0/1 columns → true/false for the API. */
export function withBooleans<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of Object.keys(out)) if (BOOL_FIELDS.has(key)) out[key] = !!out[key];
  return out as T;
}

type Child = Record<string, unknown> & { id: string };

/** Nest colorways (with parts) and assets under their items, in sort order. */
export function assembleItems(
  items: readonly (Child & { sort: number })[],
  variants: readonly (Child & { item_id: string; sort: number })[],
  parts: readonly (Child & { variant_id: string; sort: number })[],
  assets: readonly (Child & { item_id: string | null })[] = [],
): Record<string, unknown>[] {
  const bySort = (a: { sort: number }, b: { sort: number }) => a.sort - b.sort;
  const partsBy = new Map<string, Record<string, unknown>[]>();
  for (const p of [...parts].sort(bySort)) {
    const list = partsBy.get(p.variant_id) ?? [];
    list.push(withBooleans(p));
    partsBy.set(p.variant_id, list);
  }
  const variantsBy = new Map<string, Record<string, unknown>[]>();
  for (const v of [...variants].sort(bySort)) {
    const list = variantsBy.get(v.item_id) ?? [];
    list.push({ ...v, parts: partsBy.get(v.id) ?? [] });
    variantsBy.set(v.item_id, list);
  }
  const assetsBy = new Map<string, Record<string, unknown>[]>();
  for (const a of assets) {
    if (!a.item_id) continue;
    const list = assetsBy.get(a.item_id) ?? [];
    list.push(a);
    assetsBy.set(a.item_id, list);
  }
  return [...items].sort(bySort).map((item) => ({
    ...withBooleans(item),
    variants: variantsBy.get(item.id) ?? [],
    assets: assetsBy.get(item.id) ?? [],
  }));
}
