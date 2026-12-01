/**
 * The render request read view's logic without the page: due dates in words, progress, item
 * filters and search, fact rows and colorway rows. Pure, so it is unit tested in Node
 * (test/request-view-model.test.mjs). Used by request-view.js.
 */
import { arrangementLabel, dielineLabel, effectiveBrand, packagingStateLabel, partColor } from "./request-form-model.js";

const DAY = 24 * 60 * 60 * 1000;

function dayNumber(date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
}

/** "Due in 3 days", "Due today", "Due tomorrow", "2 days overdue"; tone for styling. */
export function dueLabel(deadline, now = new Date()) {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return { text: "No due date", tone: "none", days: null };
  const [y, m, d] = deadline.split("-").map(Number);
  const days = Math.round(Date.UTC(y, m - 1, d) / DAY) - dayNumber(now);
  if (days === 0) return { text: "Due today", tone: "soon", days };
  if (days === 1) return { text: "Due tomorrow", tone: "soon", days };
  if (days > 1) return { text: `Due in ${days} days`, tone: days <= 3 ? "soon" : "ok", days };
  return { text: `${-days} day${days === -1 ? "" : "s"} overdue`, tone: "late", days };
}

/** An item counts as done once it is approved. */
export const DONE_STATUSES = new Set(["Approved"]);

export function progress(items) {
  const total = items.length;
  const done = items.filter((i) => DONE_STATUSES.has(i.status)).length;
  return { done, total, text: total ? `${done} of ${total} item${total === 1 ? "" : "s"} done` : "No items" };
}

/** True when any colorway part asks ID to help pick a color. */
export function needsColorHelp(item) {
  return (item.variants ?? []).some((v) => (v.parts ?? []).some((p) => p.needs_help));
}

/**
 * Filter and search items. Filters are optional: status, packaging ("yes" = needs packaging),
 * arrangement, help (true = needs color help), q (name, option, item number or stock image ID).
 */
export function filterItems(items, { status = "", packaging = "", arrangement = "", help = false, q = "" } = {}) {
  const needle = String(q ?? "").trim().toLowerCase();
  return items.filter((item) => {
    if (status && (item.status ?? "Not Started") !== status) return false;
    if (packaging === "yes" && item.packaging_needed !== "yes") return false;
    if (packaging === "no" && item.packaging_needed === "yes") return false;
    if (arrangement && item.arrangement !== arrangement) return false;
    if (help && !needsColorHelp(item)) return false;
    if (needle) {
      const hay = [item.name, item.option_label, item.item_number, item.stock_image_id].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

/** Label / value rows for an item's facts, leaving out anything blank. */
export function itemFacts(item, request = {}) {
  const logo = effectiveBrand(item.product_logo, request.default_brand);
  const rows = [
    ["Item number", item.item_number],
    ["Option", item.option_label],
    ["Category", item.category],
    ["New item", item.is_new ? "Yes" : null],
    ["Layout", arrangementLabel(item.arrangement)],
    ["Packed", packagingStateLabel(item.packaging_state)],
    ["Render at 1:1", item.render_1to1 ? "Yes" : null],
    ["Material", item.material_label ?? item.material_slug],
    ["Finish", item.finish_text],
    ["Body finish", item.finish_name],
    ["Logo finish", item.logo_finish_name],
    ["Graphic", item.graphic_label],
    ["Logo on product", logo.value ? `${logo.value}${logo.isDefault ? " (program default)" : ""}` : null],
    ["Dimensions", item.dimensions],
    ["Vendor", item.vendor],
    ["Stock image ID", item.stock_image_id],
  ];
  return rows.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "").map(([label, value]) => ({ label, value: String(value) }));
}

/** Packaging in rows; null when no packaging is needed or it isn't set. */
export function packagingFacts(item, request = {}, items = []) {
  if (item.packaging_needed !== "yes") {
    return { needed: item.packaging_needed === "no" ? "No packaging" : item.packaging_needed === "na" ? "Packaging not applicable" : "Packaging not set", rows: [] };
  }
  const brand = effectiveBrand(item.packaging_brand, request.default_brand);
  const reused = item.dieline_item_id ? items.find((i) => i.id === item.dieline_item_id) : null;
  let dieline = dielineLabel(item.dieline_status);
  if (item.dieline_status === "reuse_item" && reused) dieline = `Reuse ${[reused.name, reused.option_label].filter(Boolean).join(" · ")}'s`;
  if (item.dieline_status === "reuse_other" && item.dieline_note) dieline = `Reuse: ${item.dieline_note}`;
  const rows = [
    ["Type", item.packaging_type ? `${item.packaging_type}${item.peggable ? " (peggable)" : ""}` : null],
    ["Brand", brand.value ? `${brand.value}${brand.isDefault ? " (program default)" : ""}` : null],
    ["Dieline", dieline],
    ["Arrangement", item.packaging_arrangement],
  ];
  return {
    needed: "Packaging needed",
    rows: rows.filter(([, v]) => v).map(([label, value]) => ({ label, value })),
  };
}

/** One row per colorway part: the color in words, its Pantone code and hex, and a swatch. */
export function colorRows(variant, palette = []) {
  return (variant.parts ?? []).map((p) => {
    const c = partColor(p, palette);
    const pal = p.color_kind === "palette" ? palette.find((x) => x.id === p.palette_id) : null;
    const pantone = p.color_kind === "pantone" ? p.pantone : pal?.pantone ?? null;
    return {
      part: p.part || "Part",
      color: c.text,
      pantone: pantone || null,
      hex: c.hex || null,
      help: !!p.needs_help,
      empty: !!c.empty,
    };
  });
}

/** Item images first (uploaded), then references; server paths separately. Delivered renders are separate. */
export function galleryOf(item) {
  const assets = (item.assets ?? []).filter((a) => a.kind !== "delivered_render");
  const order = { item_image: 0, snapshot: 1, reference_render: 2, reference_graphic: 3 };
  const files = assets
    .filter((a) => a.has_file && a.mime?.startsWith("image/"))
    .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || (a.sort ?? 0) - (b.sort ?? 0));
  const documents = assets.filter((a) => a.has_file && !a.mime?.startsWith("image/"));
  const paths = assets.filter((a) => !a.has_file && a.legacy_path);
  return { images: files, documents, paths };
}

/** Renders ID has delivered for an item, newest first. */
export function deliveredOf(item) {
  return (item.assets ?? [])
    .filter((a) => a.kind === "delivered_render")
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
}

/**
 * The buttons a person gets on an item, by role (my_role from the API) and the item's status.
 * `ask` means the button needs a comment first (a question for PD, or the changes wanted).
 */
export function itemActions(role, item, viewerId) {
  const status = item.status ?? "Not Started";
  const actions = [];
  if (role === "renderer" || role === "preparer") {
    if (!item.assignee_id) actions.push({ kind: "assign", label: "Assign to me", assignee: viewerId });
    else if (item.assignee_id === viewerId) actions.push({ kind: "assign", label: "Unassign me", assignee: null });
  }
  if (role === "renderer") {
    if (status === "Approved") return actions;
    if (["Not Started", "Needs Info", "Changes Requested"].includes(status)) actions.push({ kind: "status", label: status === "Not Started" ? "Start" : "Back to work", status: "In Progress" });
    if (status !== "Needs Info") actions.push({ kind: "status", label: "Ask PD a question", status: "Needs Info", ask: "question" });
    if (["In Progress", "Changes Requested"].includes(status)) actions.push({ kind: "status", label: "Ready for review", status: "Ready for Review", primary: true });
  }
  if (role === "preparer") {
    if (status === "Ready for Review") {
      actions.push({ kind: "status", label: "Approve", status: "Approved", primary: true });
      actions.push({ kind: "status", label: "Ask for changes", status: "Changes Requested", ask: "changes" });
    }
    if (status === "Approved") actions.push({ kind: "status", label: "Reopen: ask for changes", status: "Changes Requested", ask: "changes" });
  }
  return actions;
}

/**
 * What needs PD's answer: items marked Needs Info, and open questions (comments asking for info),
 * one row per item (or the request itself).
 */
export function needsInfoList(items, comments) {
  const rows = new Map();
  for (const item of items) {
    if (item.status === "Needs Info") rows.set(item.id, { itemId: item.id, questions: 0 });
  }
  for (const c of comments ?? []) {
    if (!c.needs_info || c.resolved_at) continue;
    const key = c.item_id ?? "request";
    const row = rows.get(key) ?? { itemId: c.item_id ?? null, questions: 0 };
    row.questions += 1;
    rows.set(key, row);
  }
  return [...rows.values()].map((r) => {
    const item = items.find((i) => i.id === r.itemId);
    return { ...r, name: item ? [item.name, item.option_label].filter(Boolean).join(" · ") || "Untitled item" : "The request" };
  });
}
