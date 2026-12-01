/**
 * What changed in a render request after it was sent, in words. A request is described as a flat
 * list of labelled values (the header, each item's fields, its colorways and files, the palette);
 * comparing the description before and after a save gives the changes, so every edit route is
 * covered without each one listing its own. No I/O: unit tested in Node (test/request-changes.test.ts).
 * Spec: docs/15-render-request-v2.md (phase 14).
 *
 * Status and assignment are left out on purpose: they have their own flow and notifications.
 */

/** One labelled value in a request's description. */
export interface Described {
  itemId: string | null;
  itemName: string | null;
  label: string;
  value: string | null;
}

export type Description = Record<string, Described>;

/** A change between two descriptions, as stored in request_changes. */
export interface Change {
  change_key: string;
  item_id: string | null;
  item_name: string | null;
  label: string;
  old_value: string | null;
  new_value: string | null;
}

/** Longest value kept for one change; notes beyond this are cut with an ellipsis. */
export const MAX_VALUE = 1000;

type AnyRow = Record<string, unknown>;

const HEADER: [string, string][] = [
  ["title", "Program or meeting"],
  ["account", "Account"],
  ["deadline", "Due date"],
  ["meeting_date", "Meeting date"],
  ["round", "Round"],
  ["default_brand", "Default brand"],
  ["product_type", "Product"],
  ["notes", "Notes"],
];

const ARRANGEMENTS: Record<string, string> = { single: "Single", lineup: "Lineup", nested: "Nested", group: "Group" };
const PACKAGING_STATES: Record<string, string> = { out: "Out of packaging", in: "In packaging", in_and_out: "In and out of packaging" };
const PACKAGING_NEEDED: Record<string, string> = { yes: "Yes", no: "No", na: "Not applicable" };
const DIELINES: Record<string, string> = {
  have: "We have it",
  need: "We need one",
  reuse_item: "Reuse another item's",
  reuse_other: "Reuse another program's",
  mock_white: "Mock up a white pack",
};

const pick = (map: Record<string, string>) => (v: unknown) => (v === null || v === undefined || v === "" ? null : map[String(v)] ?? String(v));

/** Item fields in the order the form shows them: [key, label, value from the loaded item]. */
const ITEM: [string, string, (item: AnyRow, items: AnyRow[]) => unknown][] = [
  ["name", "Name", (i) => i.name],
  ["option_label", "Option", (i) => i.option_label],
  ["item_number", "Item number", (i) => i.item_number],
  ["category", "Category", (i) => i.category],
  ["is_new", "New item", (i) => (i.is_new ? "Yes" : null)],
  ["vendor", "Vendor", (i) => i.vendor],
  ["dimensions", "Dimensions", (i) => i.dimensions],
  ["render_1to1", "Render at 1:1", (i) => (i.render_1to1 ? "Yes" : null)],
  ["product_logo", "Logo", (i) => i.product_logo],
  ["finish_text", "Finish for all renders", (i) => i.finish_text],
  ["material", "Material", (i) => i.material_label ?? i.material_slug],
  ["finish", "Finish", (i) => i.finish_name],
  ["logo_finish", "Logo color", (i) => i.logo_finish_name],
  ["graphic", "Graphic", (i) => i.graphic_label],
  ["arrangement", "Layout", (i) => pick(ARRANGEMENTS)(i.arrangement)],
  ["packaging_state", "Packed or unpacked", (i) => pick(PACKAGING_STATES)(i.packaging_state)],
  ["render_each_palette_color", "Render each palette color", (i) => (i.render_each_palette_color ? "Yes" : null)],
  ["packaging_needed", "Packaging needed", (i) => pick(PACKAGING_NEEDED)(i.packaging_needed)],
  ["packaging_type", "Packaging type", (i) => i.packaging_type],
  ["peggable", "Peggable", (i) => (i.peggable ? "Yes" : null)],
  ["packaging_brand", "Packaging brand", (i) => i.packaging_brand],
  ["dieline", "Dieline", (i, items) => dielineText(i, items)],
  ["packaging_arrangement", "Packaging arrangement", (i) => i.packaging_arrangement],
  ["reuse_render_note", "Reuse a render", (i) => i.reuse_render_note],
  ["notes", "Notes", (i) => i.notes],
  ["colorways", "Colorways", (i) => colorwaysText(i.variants as AnyRow[] | undefined)],
  ["files", "Files", (i) => filesText(i.assets as AnyRow[] | undefined)],
];

/** Keys whose values are lists (one entry per line), told apart as "added" and "removed". */
const LIST_KEYS = /(^palette$|:files$|^request:files$)/;

function clean(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE - 1)}…` : s;
}

/** "Whisk · Option 1" */
export function itemTitle(item: AnyRow): string {
  return [item.name, item.option_label].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean).join(" · ") || "Untitled item";
}

function dielineText(item: AnyRow, items: AnyRow[]): string | null {
  const status = item.dieline_status as string | null;
  if (!status) return null;
  if (status === "reuse_item") {
    const other = items.find((i) => i.id === item.dieline_item_id);
    return other ? `Reuse ${itemTitle(other)}'s` : DIELINES.reuse_item;
  }
  if (status === "reuse_other" && item.dieline_note) return `Reuse: ${item.dieline_note}`;
  return DIELINES[status] ?? status;
}

function partText(p: AnyRow): string {
  const color = p.palette_name ?? p.pantone ?? p.finish_name ?? p.material_text ?? p.hex ?? null;
  return [p.part, color].filter((v) => v !== null && v !== undefined && v !== "").join(" ");
}

/** "Colorway 1: Shell Crepe, Button Warm Gray 7 C; Set 2 (print Wavecrest, 4 pcs)" */
export function colorwaysText(variants: AnyRow[] | undefined): string | null {
  if (!variants?.length) return null;
  return variants
    .map((v) => {
      const extra = [v.print_name ? `print ${v.print_name}` : null, v.quantity ? `${v.quantity} pcs` : null].filter(Boolean).join(", ");
      const parts = ((v.parts as AnyRow[] | undefined) ?? []).map(partText).filter(Boolean).join(", ");
      return `${v.label || "Colorway"}${extra ? ` (${extra})` : ""}${parts ? `: ${parts}` : ""}`;
    })
    .join("; ");
}

function fileName(a: AnyRow): string {
  return String(a.filename ?? a.legacy_path ?? a.kind ?? "file");
}

/** One file name per line, sorted, so reordering isn't a change. */
export function filesText(assets: AnyRow[] | undefined): string | null {
  if (!assets?.length) return null;
  return assets.map(fileName).sort((a, b) => a.localeCompare(b)).join("\n");
}

function paletteText(palette: AnyRow[] | undefined): string | null {
  if (!palette?.length) return null;
  return palette.map((p) => `${p.name || "Color"}${p.pantone ? ` (${p.pantone})` : ""}${p.hex ? ` ${p.hex}` : ""}`).join("\n");
}

/** The request as labelled values: header, palette, request files, then each item. */
export function describeRequest(request: AnyRow, tree: { palette?: AnyRow[]; items?: AnyRow[]; assets?: AnyRow[] }): Description {
  const out: Description = {};
  const put = (key: string, label: string, value: unknown, itemId: string | null = null, itemName: string | null = null) => {
    out[key] = { itemId, itemName, label, value: clean(value) };
  };
  for (const [field, label] of HEADER) put(`request:${field}`, label, request[field]);
  put("palette", "Program palette", paletteText(tree.palette));
  put("request:files", "Request files", filesText(tree.assets));
  const items = tree.items ?? [];
  for (const item of items) {
    const id = String(item.id);
    const name = itemTitle(item);
    put(`item:${id}`, "Item", name, id, name);
    for (const [key, label, read] of ITEM) put(`item:${id}:${key}`, label, read(item, items), id, name);
  }
  return out;
}

/**
 * The changes from one description to the next. An item that was added or removed is one change
 * ("Added item …"), not one per field.
 */
export function diffDescriptions(before: Description, after: Description): Change[] {
  const changes: Change[] = [];
  const keys = [...Object.keys(before), ...Object.keys(after).filter((k) => !(k in before))];
  for (const key of keys) {
    const b = before[key];
    const a = after[key];
    const d = (a ?? b)!;
    const itemKey = d.itemId ? `item:${d.itemId}` : null;
    if (itemKey && key !== itemKey && (!before[itemKey] || !after[itemKey])) continue;
    const old = b?.value ?? null;
    const next = a?.value ?? null;
    if (old === next) continue;
    changes.push({ change_key: key, item_id: d.itemId, item_name: (a ?? b)!.itemName, label: d.label, old_value: old, new_value: next });
  }
  return changes;
}

export interface PendingChange extends Change {
  id: string;
}

/**
 * Fold new changes into the ones not yet sent: the same thing changed again keeps its first "before"
 * and takes the latest "after"; changed back to how it was, it drops out.
 */
export function mergePending(pending: readonly PendingChange[], incoming: readonly Change[]) {
  const byKey = new Map(pending.map((p) => [p.change_key, p]));
  const inserts: Change[] = [];
  const updates: { id: string; new_value: string | null; item_name: string | null }[] = [];
  const deletes: string[] = [];
  for (const c of incoming) {
    const p = byKey.get(c.change_key);
    if (!p) {
      inserts.push(c);
      continue;
    }
    if (p.old_value === c.new_value) deletes.push(p.id);
    else updates.push({ id: p.id, new_value: c.new_value, item_name: c.item_name ?? p.item_name });
  }
  return { inserts, updates, deletes };
}

function short(value: string, max = 120): string {
  const one = value.replace(/\s*\n\s*/g, ", ");
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

const lines = (v: string | null) => (v ? v.split("\n").filter(Boolean) : []);

/** One change in words: "Whisk · Option 1: Finish: Matte Black → Gold". */
export function changeLine(c: Pick<Change, "change_key" | "item_id" | "item_name" | "label" | "old_value" | "new_value">): string {
  if (c.item_id && c.change_key === `item:${c.item_id}`) {
    if (c.old_value === null) return `Added item ${c.new_value}`;
    if (c.new_value === null) return `Removed item ${c.old_value}`;
    return `Renamed item ${c.old_value} to ${c.new_value}`;
  }
  const where = c.item_name ? `${c.item_name}: ` : "";
  if (LIST_KEYS.test(c.change_key)) {
    const was = lines(c.old_value);
    const now = lines(c.new_value);
    const added = now.filter((x) => !was.includes(x));
    const removed = was.filter((x) => !now.includes(x));
    const parts = [added.length ? `added ${short(added.join(", "), 90)}` : null, removed.length ? `removed ${short(removed.join(", "), 90)}` : null];
    return `${where}${c.label}: ${parts.filter(Boolean).join("; ") || "changed"}`;
  }
  if (c.old_value === null) return `${where}${c.label} set to ${short(c.new_value ?? "")}`;
  if (c.new_value === null) return `${where}${c.label} cleared (was ${short(c.old_value)})`;
  return `${where}${c.label}: ${short(c.old_value, 60)} → ${short(c.new_value, 60)}`;
}

/** The first few changes in words, and a line for the rest, for an email or a notification. */
export function summarizeChanges(changes: readonly Change[], max = 8): string[] {
  const out = changes.slice(0, max).map(changeLine);
  if (changes.length > max) out.push(`and ${changes.length - max} more change${changes.length - max === 1 ? "" : "s"}`);
  return out;
}

/** A sent request's edits are recorded; a draft's aren't (nobody has seen it yet). */
export function tracksChanges(status: string | null | undefined): boolean {
  return !!status && status !== "Draft";
}

/** Paths under /api/requests/:id whose writes can change what the request asks for. */
export function isTrackedWrite(method: string, sub: string | undefined): boolean {
  if (method === "GET" || method === "HEAD") return false;
  if (!sub) return method === "PATCH";
  return /^(items|variants|assets)(\/|$)/.test(sub);
}

/** Who hears about an update: everyone linked to the request, once each, minus whoever sent it. */
export function updateRecipients(
  people: readonly { email: string }[],
  preparerEmail: string | null,
  assigneeEmails: readonly (string | null)[],
  senderEmail: string,
): string[] {
  const all = [preparerEmail, ...people.map((p) => p.email), ...assigneeEmails]
    .filter((e): e is string => !!e)
    .map((e) => e.trim().toLowerCase());
  return [...new Set(all)].filter((e) => e !== senderEmail.trim().toLowerCase());
}
