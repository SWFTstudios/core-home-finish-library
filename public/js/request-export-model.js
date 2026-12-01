/**
 * The PDF export's logic without the page: which items are exported, which images go on each page,
 * and the label / value rows in the order of the old render request deck (so PD and ID recognize
 * it), leaving out labels with nothing to say. Pure, so it is unit tested in Node
 * (test/request-export-model.test.mjs). Used by request-export.js.
 */
import { arrangementLabel, dielineLabel, effectiveBrand, packagingStateLabel, partColor } from "./request-form-model.js";

/** Images per item page: the deck had room for about three; four still read at letter size. */
export const MAX_PAGE_IMAGES = 4;
const IMAGE_ORDER = { snapshot: 0, item_image: 1, reference_render: 2, reference_graphic: 3 };

/** Items to export, in request order: all, or only the chosen ids. */
export function exportItems(items, chosenIds = null) {
  if (!chosenIds || !chosenIds.length) return [...items];
  const chosen = new Set(chosenIds);
  return items.filter((i) => chosen.has(i.id));
}

/** The images for an item's page (uploaded images only), and how many didn't fit. */
export function pageImages(item) {
  const all = (item.assets ?? [])
    .filter((a) => a.has_file && String(a.mime ?? "").startsWith("image/") && a.kind in IMAGE_ORDER)
    .sort((a, b) => IMAGE_ORDER[a.kind] - IMAGE_ORDER[b.kind] || (a.sort ?? 0) - (b.sort ?? 0));
  return { images: all.slice(0, MAX_PAGE_IMAGES), more: Math.max(0, all.length - MAX_PAGE_IMAGES), paths: (item.assets ?? []).filter((a) => !a.has_file && a.legacy_path) };
}

const yesNo = { yes: "Yes", no: "No", na: "N/A" };

/** Label / value rows in the deck's order; blank labels are left out. */
export function pageRows(item, request = {}, items = []) {
  const logo = effectiveBrand(item.product_logo, request.default_brand);
  const brand = effectiveBrand(item.packaging_brand, request.default_brand);
  const finish = item.finish_text || [item.finish_name, item.material_label].filter(Boolean).join(" · ") || null;
  const graphic = item.graphic_label ? `${item.graphic_label}${item.logo_finish_name ? ` (logo in ${item.logo_finish_name})` : ""}` : null;
  const layout = [arrangementLabel(item.arrangement), packagingStateLabel(item.packaging_state)].filter(Boolean).join(" · ") || null;
  const reused = item.dieline_status === "reuse_item" ? items.find((i) => i.id === item.dieline_item_id) : null;
  const dieline =
    item.dieline_status === "reuse_item" && reused
      ? `Reuse ${[reused.name, reused.option_label].filter(Boolean).join(" · ")}'s`
      : item.dieline_status === "reuse_other" && item.dieline_note
        ? `Reuse: ${item.dieline_note}`
        : dielineLabel(item.dieline_status);
  const packaging = item.packaging_needed === "yes";
  const rows = [
    ["Logo", logo.value],
    ["Finish for all renders", finish],
    ["Graphic", graphic],
    ["Layout", layout],
    ["Render at 1:1", item.render_1to1 ? "Yes" : null],
    ["Dimensions", item.dimensions],
    ["Packaging needed", yesNo[item.packaging_needed] ?? null],
    ["Packaging type", packaging && item.packaging_type ? `${item.packaging_type}${item.peggable ? " (peggable)" : ""}` : null],
    ["Packaging brand", packaging ? brand.value : null],
    ["Dieline", packaging ? dieline : null],
    ["Packaging arrangement", packaging ? item.packaging_arrangement : null],
    ["Reuse a render", item.reuse_render_note],
    ["Vendor", item.vendor],
  ];
  return rows.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "").map(([label, value]) => ({ label, value: String(value) }));
}

/** The small line under an item's title: number, option, category, new. */
export function pageSubtitle(item) {
  return [item.item_number ? `#${item.item_number}` : null, item.option_label, item.category, item.is_new ? "New" : null].filter(Boolean).join(" · ");
}

/** Colorway rows for the export table: one per part, the colorway named on its first row. */
export function colorwayTable(item, palette = []) {
  const rows = [];
  for (const v of item.variants ?? []) {
    const label = [v.label || "Colorway", v.print_name ? `Print: ${v.print_name}` : null, v.quantity ? `${v.quantity} pcs` : null].filter(Boolean).join(" · ");
    const parts = v.parts ?? [];
    if (!parts.length) rows.push({ colorway: label, span: 1, part: "—", color: "—", code: "", hex: null });
    parts.forEach((p, i) => {
      const c = partColor(p, palette);
      const pal = p.color_kind === "palette" ? palette.find((x) => x.id === p.palette_id) : null;
      const pantone = p.color_kind === "pantone" ? p.pantone : pal?.pantone ?? null;
      rows.push({
        colorway: i === 0 ? label : null,
        span: i === 0 ? parts.length : 0,
        part: p.part || "Part",
        color: c.text,
        code: [pantone && !c.text.includes(pantone) ? pantone : null, c.hex].filter(Boolean).join(" · "),
        hex: c.hex ?? null,
      });
    });
  }
  return rows;
}

/** "Sat, Mar 20, 2027" from "2027-03-20"; null for anything else. */
export function formatDay(v) {
  if (!v || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const [y, m, d] = v.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The cover's facts, in the deck's cover order. */
export function coverFacts(request) {
  const date = formatDay;
  return [
    ["Due date", date(request.deadline)],
    ["Program or meeting", request.title],
    ["Account", request.account],
    ["Meeting date", date(request.meeting_date)],
    ["Round", request.round ? String(request.round) : null],
    ["Default brand", request.default_brand],
  ]
    .filter(([, v]) => v)
    .map(([label, value]) => ({ label, value }));
}

/** A file name for the export: "Spring line review - round 2.pdf". */
export function exportFileName(request) {
  const base = [request.title || "Render request", request.round ? `round ${request.round}` : null].filter(Boolean).join(" - ");
  return `${base.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)}.pdf`;
}

/**
 * Whether an item's colorways and notes need a follow-on page, so nothing is cut off: a landscape
 * letter page holds the images, the label rows and about ten colorway rows with short notes.
 */
export function needsSecondPage(item, palette = []) {
  const rows = colorwayTable(item, palette).length;
  const notes = String(item.notes ?? "").length + String(item.reuse_render_note ?? "").length;
  return rows > 10 || notes > 500 || (rows > 6 && notes > 250);
}
