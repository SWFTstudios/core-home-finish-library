/**
 * The render request read view for ID (/requests/:id, /requests/:id/items/:itemId). Mobile first:
 * on phones the item list and an item's detail are separate screens; from 960px they sit side by
 * side. Logic without the page lives in request-view-model.js.
 */
import { ARRANGEMENTS, itemSummary } from "./request-form-model.js";
import { createUpdateBar } from "./request-updates.js";
import { mountFileDrop } from "./request-files.js";
import { mountPeoplePicker } from "./people-picker.js";
import { getMe } from "./session.js";
import { parseMeta, snapshotCaption } from "./snapshot-labels.js";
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
} from "./request-view-model.js";

const root = document.getElementById("rv");
const zoom = document.getElementById("rv-zoom");
const ITEM_STATUSES = ["Not Started", "In Progress", "Needs Info", "Ready for Review", "Changes Requested", "Approved"];
const wide = matchMedia("(min-width: 960px)");

const state = { id: null, me: null, data: null, filters: { q: "", status: "", packaging: "", arrangement: "", help: false } };

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

/** Fetch the request again and redraw in place (after an action). */
async function reload() {
  state.data = await api(`/requests/${encodeURIComponent(state.id)}`);
  render();
}

/** A short-lived message near the top of the page, read out to screen readers. */
function flash(message, type = "success") {
  const el = document.getElementById("rv-flash");
  if (!el) return;
  el.textContent = message;
  el.className = `status-banner ${type}`;
  el.hidden = !message;
}

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "value") node.value = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const swatch = (hex) =>
  h("span", { class: `rv-swatch${hex ? "" : " rv-swatch--none"}`, style: hex ? `background:${hex}` : null, "aria-hidden": "true" });

function formatDate(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function statusPill(status) {
  return h("span", { class: `status-pill ${String(status ?? "").toLowerCase().replace(/\s+/g, "-")}`, text: status ?? "Not Started" });
}

const itemUrl = (itemId) => `/requests/${encodeURIComponent(state.id)}/items/${encodeURIComponent(itemId)}`;
const requestUrl = () => `/requests/${encodeURIComponent(state.id)}`;

async function copyText(text, node, announce) {
  try {
    await navigator.clipboard.writeText(text);
    announce("Path copied");
  } catch {
    const range = document.createRange();
    range.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    announce("Path selected. Press Ctrl+C or ⌘C to copy it");
  }
}

// ---------------------------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Updates: what changed since the request was sent, and (for editors) telling everyone
// ---------------------------------------------------------------------------------------------

let updates = null;

/** The update bar, kept across redraws; refreshed when the request's status or editability changes. */
function updateBar() {
  const r = state.data.request;
  const canEdit = state.data.my_access === "edit";
  if (!updates || updates.canEdit !== canEdit) {
    updates = createUpdateBar({ requestId: state.id, canEdit, onSent: () => reload() });
    updates.canEdit = canEdit;
    updates.status = null;
  }
  if (updates.status !== r.status) {
    updates.status = r.status;
    updates.refresh(r.status);
  }
  return updates.el;
}

function renderSummary() {
  const r = state.data.request;
  const due = dueLabel(r.deadline);
  const prog = progress(state.data.items);
  const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
  const canEdit = state.data.my_access === "edit";
  return [
    h(
      "header",
      { class: "rv-head" },
      h("p", { class: "lumina-eyebrow" }, h("a", { href: "/dashboard.html", text: "Render requests" })),
      h("h1", { class: "rv-title", text: r.title }),
      h(
        "p",
        { class: "rv-head__meta" },
        statusPill(r.display_status ?? r.status),
        [r.account, r.round ? `Round ${r.round}` : null].filter(Boolean).join(" · ") || null,
      ),
      h(
        "div",
        { class: "rv-head__actions" },
        canEdit ? h("a", { class: "btn btn-secondary", href: `/requests/${encodeURIComponent(state.id)}/edit` , text: "Edit request" }) : null,
        state.data.my_role === "preparer" && r.status !== "Draft"
          ? h("button", {
              type: "button",
              class: "btn btn-secondary",
              text: r.archived_at ? "Unarchive" : "Archive",
              onclick: () =>
                api(`/requests/${encodeURIComponent(state.id)}`, { method: "PATCH", body: { archived: !r.archived_at } })
                  .then(() => reload())
                  .then(() => flash(r.archived_at ? "Moved back to your active requests." : "Archived. It no longer counts on the dashboard."))
                  .catch((err) => flash(err.message, "error")),
            })
          : null,
        h("a", { class: "btn btn-secondary", href: `/requests/${encodeURIComponent(state.id)}/export`, text: "Export PDF" }),
      ),
    ),
    h(
      "div",
      { class: "rv-bar", role: "group", "aria-label": "Due date and progress" },
      h(
        "p",
        { class: `rv-due rv-due--${due.tone}` },
        h("strong", { text: due.text }),
        r.deadline ? h("span", { text: ` · ${formatDate(r.deadline)}` }) : null,
      ),
      r.meeting_date ? h("p", { class: "rv-meeting", text: `Meeting ${formatDate(r.meeting_date)}` }) : null,
      h(
        "p",
        { class: "rv-progress" },
        h("span", { text: prog.text }),
        h("span", { class: "rv-progress__bar", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": prog.total, "aria-valuenow": prog.done, "aria-label": prog.text }, h("span", { style: `width:${pct}%` })),
      ),
    ),
  ];
}

function renderProgram() {
  const { palette, request: r, followups } = state.data;
  const brief = r.packaging_brief;
  const open = followups.filter((f) => !f.done_at);
  const blocks = [];
  const waiting = needsInfoList(state.data.items, state.data.comments);
  if (waiting.length) {
    blocks.push(
      h(
        "section",
        { class: "rv-block rv-needs", "aria-labelledby": "rv-needs-h" },
        h("h2", { id: "rv-needs-h", text: state.data.my_role === "preparer" ? `ID needs your answer (${waiting.length})` : `Waiting on PD (${waiting.length})` }),
        h(
          "ul",
          {},
          waiting.map((w) =>
            h(
              "li",
              {},
              w.itemId
                ? h("a", { href: itemUrl(w.itemId), onclick: (e) => (e.preventDefault(), navigate(itemUrl(w.itemId), "rv-thread-h")), text: w.name })
                : h("a", { href: "#rv-request-thread", text: w.name }),
              w.questions ? h("small", { text: ` · ${w.questions} open question${w.questions === 1 ? "" : "s"}` }) : null,
            ),
          ),
        ),
      ),
    );
  }
  if (palette.length) {
    blocks.push(
      h(
        "section",
        { class: "rv-block", "aria-labelledby": "rv-palette-h" },
        h("h2", { id: "rv-palette-h", text: "Palette" }),
        h(
          "ul",
          { class: "rv-chips" },
          palette.map((p) => h("li", { class: "rv-chip" }, swatch(p.hex), h("span", {}, h("strong", { text: p.name || "Unnamed" }), p.pantone ? ` ${p.pantone}` : null, p.hex ? h("small", { text: ` ${p.hex}` }) : null))),
        ),
      ),
    );
  }
  const briefFiles = (state.data.assets ?? []).filter((a) => ["stock_example", "color_story"].includes(a.kind));
  if (brief || briefFiles.length) {
    blocks.push(
      h(
        "details",
        { class: "rv-block rv-brief" },
        h("summary", {}, h("h2", { text: "Packaging brief" })),
        brief?.style ? h("p", { class: "rv-pre", text: brief.style }) : null,
        h(
          "dl",
          { class: "rv-facts" },
          brief?.brand ? [h("dt", { text: "Brand" }), h("dd", { text: brief.brand })] : null,
          brief?.languages?.length ? [h("dt", { text: "Languages" }), h("dd", { text: brief.languages.join(", ") })] : null,
        ),
        briefFiles.length ? renderFiles(briefFiles) : null,
      ),
    );
  }
  // Who it was sent to by name; the preparer can add or remove people (new people are emailed).
  const peopleBox = h("div");
  const manage = state.data.my_role === "preparer";
  queueMicrotask(() =>
    mountPeoplePicker(peopleBox, {
      people: state.data.people ?? [],
      domain: state.me?.email?.split("@")[1] ?? "corehome.com",
      canEdit: manage,
      onChange: async (list) => {
        try {
          const before = new Set((state.data.people ?? []).map((p) => p.email));
          const res = await api(`/requests/${encodeURIComponent(state.id)}/people`, { method: "PUT", body: { people: list } });
          const added = res.people.filter((p) => !before.has(p.email)).length;
          state.data.people = res.people;
          if (added) flash(state.data.request.status === "Draft" ? "Added. They'll be emailed when you submit." : `Added and emailed ${added} ${added === 1 ? "person" : "people"}.`);
        } catch (err) {
          flash(err.message, "error");
        }
      },
    }),
  );
  if (manage || (state.data.people ?? []).length) {
    blocks.push(h("section", { class: "rv-block", "aria-labelledby": "rv-people-h" }, h("h2", { id: "rv-people-h", text: "Sent to" }), peopleBox));
  }
  blocks.push(
    h(
      "section",
      { class: "rv-block", id: "rv-request-thread", "aria-labelledby": "rv-rthread-h" },
      h("h2", { id: "rv-rthread-h", text: "Comments on the request" }),
      renderThread(null),
    ),
  );
  if (open.length) {
    blocks.push(
      h(
        "section",
        { class: "rv-block", "aria-labelledby": "rv-fu-h" },
        h("h2", { id: "rv-fu-h", text: `Promised by PD (${open.length})` }),
        h(
          "ul",
          { class: "rv-followups" },
          open.map((f) => h("li", {}, h("span", { text: f.what }), f.due_date ? h("small", { text: ` by ${formatDate(f.due_date)}` }) : null)),
        ),
      ),
    );
  }
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Item list
// ---------------------------------------------------------------------------------------------

function renderList(selectedId) {
  const items = state.data.items;
  const f = state.filters;
  const list = h("ol", { class: "rv-items", "aria-label": "Items" });
  const count = h("p", { class: "rv-count", role: "status", "aria-live": "polite" });

  const draw = () => {
    const shown = filterItems(items, f);
    count.textContent = shown.length === items.length ? `${items.length} item${items.length === 1 ? "" : "s"}` : `Showing ${shown.length} of ${items.length}`;
    list.replaceChildren(
      ...shown.map((item) => {
        const s = itemSummary(item);
        const index = items.indexOf(item) + 1;
        return h(
          "li",
          { class: "rv-card" },
          h(
            "a",
            {
              class: "rv-card__link",
              href: itemUrl(item.id),
              "aria-current": item.id === selectedId ? "page" : null,
              onclick: (e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                navigate(itemUrl(item.id));
              },
            },
            s.thumbAssetId
              ? h("img", { class: "rv-card__thumb", src: `/api/assets/${encodeURIComponent(s.thumbAssetId)}?size=thumb`, alt: "", loading: "lazy", decoding: "async", width: 64, height: 64 })
              : h("span", { class: "rv-card__thumb rv-card__thumb--n", "aria-hidden": "true", text: String(index) }),
            h(
              "span",
              { class: "rv-card__body" },
              h("span", { class: "rv-card__title", text: s.title }),
              h("span", { class: "rv-card__meta", text: [item.item_number ? `#${item.item_number}` : null, s.arrangement, s.colorways].filter(Boolean).join(" · ") }),
              h(
                "span",
                { class: "rv-card__tags" },
                statusPill(item.status),
                item.packaging_needed === "yes" ? h("span", { class: "rv-tag", text: "Packaging" }) : null,
                needsColorHelp(item) ? h("span", { class: "rv-tag rv-tag--help", text: "Needs color help" }) : null,
              ),
            ),
          ),
        );
      }),
    );
    if (!shown.length) list.append(h("li", { class: "empty-state", text: "No items match." }));
  };

  const select = (label, key, options) => {
    const el = h("select", { "aria-label": label }, h("option", { value: "", text: label }), options.map(([v, t]) => h("option", { value: v, text: t })));
    el.value = f[key];
    el.addEventListener("change", () => ((f[key] = el.value), draw()));
    return el;
  };
  const search = h("input", { type: "search", placeholder: "Search name or number", "aria-label": "Search items by name or number", value: f.q });
  search.addEventListener("input", () => ((f.q = search.value), draw()));
  const help = h("input", { type: "checkbox" });
  help.checked = f.help;
  help.addEventListener("change", () => ((f.help = help.checked), draw()));

  draw();
  return h(
    "section",
    { class: "rv-block rv-list", "aria-labelledby": "rv-items-h" },
    h("h2", { id: "rv-items-h", text: "Items" }),
    h(
      "div",
      { class: "rv-filters" },
      search,
      select("Any status", "status", ITEM_STATUSES.map((s) => [s, s])),
      select("Packaging: any", "packaging", [["yes", "Needs packaging"], ["no", "No packaging"]]),
      select("Any layout", "arrangement", ARRANGEMENTS),
      h("label", { class: "rv-check" }, help, h("span", { text: "Needs color help" })),
    ),
    count,
    list,
  );
}

// ---------------------------------------------------------------------------------------------
// Item detail
// ---------------------------------------------------------------------------------------------

function renderFiles(files) {
  return h(
    "ul",
    { class: "rv-files" },
    files.map((a) =>
      h("li", {}, h("a", { href: `/api/assets/${encodeURIComponent(a.id)}`, target: "_blank", rel: "noopener", text: a.filename || "File" }), a.mime === "application/pdf" ? " (PDF)" : null),
    ),
  );
}

function openZoom(images, index) {
  let i = index;
  const img = h("img", { class: "rv-zoom__img", alt: "" });
  const caption = h("p", { class: "rv-zoom__caption" });
  const show = () => {
    const a = images[i];
    img.src = `/api/assets/${encodeURIComponent(a.id)}`;
    img.alt = a.filename || `Image ${i + 1}`;
    img.classList.remove("is-zoomed");
    const snap = snapshotCaption(parseMeta(a.meta));
    caption.textContent = `${i + 1} of ${images.length}${snap.length ? ` · ${snap.join(" · ")}` : a.filename ? ` · ${a.filename}` : ""}`;
  };
  img.addEventListener("click", (e) => {
    // Tap to zoom in at the tapped point, tap again to fit.
    const r = img.getBoundingClientRect();
    img.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
    img.classList.toggle("is-zoomed");
  });
  const step = (d) => () => {
    i = (i + d + images.length) % images.length;
    show();
  };
  zoom.replaceChildren(
    h(
      "div",
      { class: "rv-zoom__inner" },
      h("div", { class: "rv-zoom__stage" }, img),
      h(
        "div",
        { class: "rv-zoom__bar" },
        images.length > 1 ? h("button", { type: "button", class: "rv-icon-btn", "aria-label": "Previous image", text: "←", onclick: step(-1) }) : null,
        caption,
        images.length > 1 ? h("button", { type: "button", class: "rv-icon-btn", "aria-label": "Next image", text: "→", onclick: step(1) }) : null,
        h("button", { type: "button", class: "rv-icon-btn", "aria-label": "Close", text: "✕", onclick: () => zoom.close() }),
      ),
    ),
  );
  zoom.onkeydown = (e) => {
    if (e.key === "ArrowRight" && images.length > 1) step(1)();
    if (e.key === "ArrowLeft" && images.length > 1) step(-1)();
  };
  const back = document.activeElement;
  zoom.addEventListener("close", () => back?.focus?.(), { once: true });
  show();
  zoom.showModal();
}

function renderGallery(item) {
  const { images, documents, paths } = galleryOf(item);
  const parts = [];
  if (images.length) {
    parts.push(
      h(
        "ul",
        { class: "rv-gallery", "aria-label": "Images. Swipe or scroll sideways for more" },
        images.map((a, i) =>
          h(
            "li",
            {},
            h(
              "button",
              {
                type: "button",
                class: "rv-gallery__btn",
                "aria-label": `Open image ${i + 1} of ${images.length}${snapshotCaption(parseMeta(a.meta))[0] ? `: 3D snapshot, ${snapshotCaption(parseMeta(a.meta))[0]}` : a.filename ? `: ${a.filename}` : ""}`,
                onclick: () => openZoom(images, i),
              },
              h("img", {
                src: `/api/assets/${encodeURIComponent(a.id)}${a.has_thumb ? "?size=thumb" : ""}`,
                alt: "",
                loading: i < 2 ? "eager" : "lazy",
                decoding: "async",
                width: 480,
                height: a.width && a.height ? Math.round((480 * a.height) / a.width) : 360,
              }),
            ),
            snapshotCaption(parseMeta(a.meta)).length
              ? h("ul", { class: "rv-snap-caption" }, h("li", { class: "rv-tag", text: "3D snapshot" }), snapshotCaption(parseMeta(a.meta)).map((line) => h("li", { text: line })))
              : null,
          ),
        ),
      ),
    );
  }
  if (documents.length) parts.push(renderFiles(documents));
  if (paths.length) {
    const status = h("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
    const announce = (m) => (status.textContent = m);
    parts.push(
      h(
        "ul",
        { class: "rv-paths" },
        paths.map((a) => {
          const code = h("code", { text: a.legacy_path });
          return h(
            "li",
            {},
            h("span", { class: "rv-paths__text" }, code, h("small", { text: "Office network only" })),
            h("button", { type: "button", class: "btn btn-secondary", text: "Copy", "aria-label": `Copy server path ${a.legacy_path}`, onclick: () => copyText(a.legacy_path, code, announce) }),
          );
        }),
      ),
      status,
    );
  }
  if (!parts.length) parts.push(h("p", { class: "rv-muted", text: "No images yet." }));
  return parts;
}

function renderColorways(item) {
  const palette = state.data.palette;
  const variants = item.variants ?? [];
  if (!variants.length) return [h("p", { class: "rv-muted", text: item.render_each_palette_color ? "Render in every palette color." : "No colorways." })];

  // Desktop: one table. Phones: one card per colorway (CSS shows one or the other).
  const table = h(
    "table",
    { class: "rv-cw-table" },
    h("thead", {}, h("tr", {}, ["Colorway", "Part", "Color", "Pantone", "Hex"].map((t) => h("th", { scope: "col", text: t })))),
    h(
      "tbody",
      {},
      variants.flatMap((v) => {
        const rows = colorRows(v, palette);
        const label = [v.label || "Colorway", v.print_name ? `Print: ${v.print_name}` : null, v.quantity ? `${v.quantity} pcs` : null].filter(Boolean).join(" · ");
        if (!rows.length) return [h("tr", {}, h("th", { scope: "row", text: label }), h("td", { colspan: 4, class: "rv-muted", text: "No parts listed" }))];
        return rows.map((r, i) =>
          h(
            "tr",
            {},
            i === 0 ? h("th", { scope: "rowgroup", rowspan: rows.length, text: label }) : null,
            h("td", { text: r.part }),
            h("td", { class: r.help ? "rv-help" : null }, swatch(r.hex), h("span", { text: r.color })),
            h("td", { text: r.pantone ?? "—" }),
            h("td", { class: "rv-mono", text: r.hex ?? "—" }),
          ),
        );
      }),
    ),
  );
  const cards = h(
    "ul",
    { class: "rv-cw-cards" },
    variants.map((v) =>
      h(
        "li",
        { class: "rv-cw-card" },
        h("h4", {}, v.label || "Colorway", v.print_name ? h("small", { text: ` Print: ${v.print_name}` }) : null, v.quantity ? h("small", { text: ` · ${v.quantity} pcs` }) : null),
        h(
          "ul",
          {},
          colorRows(v, palette).map((r) =>
            h(
              "li",
              { class: `rv-cw-part${r.help ? " rv-help" : ""}` },
              swatch(r.hex),
              h(
                "span",
                { class: "rv-cw-part__text" },
                h("strong", { text: r.part }),
                h("span", { text: r.color }),
                // Codes not already in the color's name (a palette color's name includes its Pantone).
                (() => {
                  const codes = [r.pantone && !r.color.includes(r.pantone) ? r.pantone : null, r.hex].filter(Boolean);
                  return codes.length ? h("small", { class: "rv-mono", text: codes.join(" · ") }) : null;
                })(),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  return [item.render_each_palette_color ? h("p", { class: "rv-muted", text: "Render in every palette color." }) : null, table, cards];
}

function factList(rows) {
  return h("dl", { class: "rv-facts" }, rows.map((r) => [h("dt", { text: r.label }), h("dd", { text: r.value })]));
}

// ---------------------------------------------------------------------------------------------
// Working on an item: assignment, status, questions, delivered renders, comments
// ---------------------------------------------------------------------------------------------

function renderWork(item) {
  const role = state.data.my_role;
  const actions = itemActions(role, item, state.me?.id);
  const who = item.assignee_name ? `With ${item.assignee_name}` : "Not assigned yet";
  const when = item.status_changed_at ? ` · status changed ${new Date(item.status_changed_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "";
  const box = h("div", { class: "rv-work" }, h("p", { class: "rv-muted", text: `${who}${when}` }));
  if (!actions.length) return box;

  const form = h("form", { class: "rv-ask", hidden: true });
  const run = async (action, note) => {
    try {
      const base = `/requests/${encodeURIComponent(state.id)}`;
      if (note) {
        await api(`${base}/comments`, { method: "POST", body: { body: note, item_id: item.id, needs_info: action.ask === "question" } });
      }
      if (action.kind === "assign") {
        await api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { assignee_id: action.assignee } });
      } else {
        await api(`${base}/items/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { status: action.status } });
      }
      await reload();
      flash(action.kind === "assign" ? (action.assignee ? "Assigned to you." : "Unassigned.") : `Marked ${action.status.toLowerCase()}.`);
    } catch (err) {
      flash(err.message, "error");
    }
  };
  const buttons = actions.map((a) =>
    h("button", {
      type: "button",
      class: `btn${a.primary ? "" : " btn-secondary"}`,
      text: a.label,
      onclick: () => {
        if (!a.ask) return run(a);
        // Questions and change requests need a sentence first.
        const area = h("textarea", { rows: 3, required: true, "aria-label": a.ask === "question" ? "Your question for PD" : "What should change" });
        form.replaceChildren(
          h("label", { text: a.ask === "question" ? "What do you need to know?" : "What should change?" }),
          area,
          h("div", { class: "rv-ask__row" }, h("button", { type: "submit", class: "btn", text: a.ask === "question" ? "Ask PD" : "Send to the render team" }), h("button", { type: "button", class: "btn btn-secondary", text: "Cancel", onclick: () => (form.hidden = true) })),
        );
        form.onsubmit = (e) => {
          e.preventDefault();
          if (area.value.trim()) run(a, area.value.trim());
        };
        form.hidden = false;
        area.focus();
      },
    }),
  );
  box.append(h("div", { class: "rv-work__actions" }, buttons), form);
  return box;
}

function renderDelivered(item, section) {
  const delivered = deliveredOf(item);
  const canAdd = ["renderer", "preparer"].includes(state.data.my_role);
  if (!delivered.length && !canAdd) return null;
  const box = h("div");
  if (canAdd) {
    queueMicrotask(() =>
      mountFileDrop(box, {
        requestId: state.id,
        itemId: item.id,
        kind: "delivered_render",
        label: "Delivered renders",
        assets: delivered,
        canEdit: true,
        onChange: (list) => (item.assets = [...(item.assets ?? []).filter((a) => a.kind !== "delivered_render"), ...list]),
      }),
    );
  } else {
    const images = delivered.filter((a) => a.has_file && a.mime?.startsWith("image/"));
    box.append(
      h(
        "ul",
        { class: "rv-gallery", "aria-label": "Delivered renders" },
        images.map((a, i) =>
          h("li", {}, h("button", { type: "button", class: "rv-gallery__btn", "aria-label": `Open delivered render ${i + 1}`, onclick: () => openZoom(images, i) }, h("img", { src: `/api/assets/${encodeURIComponent(a.id)}${a.has_thumb ? "?size=thumb" : ""}`, alt: "", loading: "lazy", width: 480, height: 360 }))),
        ),
      ),
    );
  }
  return section("delivered", `Delivered renders${delivered.length ? ` (${delivered.length})` : ""}`, box);
}

function renderThread(itemId) {
  const comments = (state.data.comments ?? []).filter((c) => (c.item_id ?? null) === itemId);
  const canComment = ["commenter", "renderer", "preparer"].includes(state.data.my_role);
  const list = h(
    "ol",
    { class: "rv-thread" },
    comments.map((c) =>
      h(
        "li",
        { class: `rv-comment${c.needs_info && !c.resolved_at ? " is-open" : ""}` },
        h(
          "p",
          { class: "rv-comment__meta" },
          h("strong", { text: c.author_name || "Someone" }),
          c.author_department ? ` · ${c.author_department}` : "",
          ` · ${new Date(`${String(c.created_at).replace(" ", "T")}Z`).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`,
          c.needs_info ? h("span", { class: `rv-tag${c.resolved_at ? "" : " rv-tag--help"}`, text: c.resolved_at ? "Answered" : "Needs info" }) : null,
        ),
        h("p", { class: "rv-pre", text: c.body }),
        c.needs_info && canComment
          ? h("button", {
              type: "button",
              class: "rv-text-btn",
              text: c.resolved_at ? "Reopen question" : "Mark answered",
              onclick: () =>
                api(`/requests/${encodeURIComponent(state.id)}/comments/${encodeURIComponent(c.id)}`, { method: "PATCH", body: { resolved: !c.resolved_at } })
                  .then(reload)
                  .catch((err) => flash(err.message, "error")),
            })
          : null,
      ),
    ),
  );
  if (!comments.length) list.append(h("li", { class: "rv-muted", text: "No comments yet." }));
  if (!canComment) return list;
  const area = h("textarea", { rows: 2, "aria-label": itemId ? "Comment on this item" : "Comment on the request", placeholder: "Write a comment" });
  const ask = h("input", { type: "checkbox" });
  const form = h(
    "form",
    { class: "rv-comment-form" },
    area,
    h(
      "div",
      { class: "rv-ask__row" },
      state.data.my_role !== "preparer" ? h("label", { class: "rv-check" }, ask, h("span", { text: "This is a question for PD" })) : null,
      h("button", { type: "submit", class: "btn", text: "Post" }),
    ),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!area.value.trim()) return area.focus();
    try {
      await api(`/requests/${encodeURIComponent(state.id)}/comments`, { method: "POST", body: { body: area.value.trim(), item_id: itemId, needs_info: ask.checked } });
      await reload();
    } catch (err) {
      flash(err.message, "error");
    }
  });
  return h("div", { class: "rv-thread-wrap" }, list, form);
}

function renderDetail(item) {
  const items = state.data.items;
  const index = items.indexOf(item);
  const s = itemSummary(item);
  const pack = packagingFacts(item, state.data.request, items);
  const facts = itemFacts(item, state.data.request);
  const section = (id, title, ...children) => h("section", { class: "rv-section", "aria-labelledby": `rv-${id}` }, h("h3", { id: `rv-${id}`, text: title }), ...children);
  const prev = items[index - 1];
  const next = items[index + 1];
  const navLink = (target, text) =>
    target ? h("a", { href: itemUrl(target.id), text, onclick: (e) => (e.preventDefault(), navigate(itemUrl(target.id))) }) : h("span");

  return h(
    "article",
    { class: "rv-item", "aria-labelledby": "rv-item-title" },
    h("p", { class: "rv-back" }, h("a", { href: requestUrl(), onclick: (e) => (e.preventDefault(), navigate(requestUrl())), text: "← All items" })),
    h("p", { class: "rv-kicker" }, `Item ${index + 1} of ${items.length}`, statusPill(item.status)),
    h("h2", { id: "rv-item-title", class: "rv-item__title", tabindex: "-1", text: s.title }),
    renderWork(item),
    section("images", "Images", ...renderGallery(item)),
    facts.length ? section("facts", "Details", factList(facts)) : null,
    section("colorways", `Colorways${item.variants?.length ? ` (${item.variants.length})` : ""}`, ...renderColorways(item)),
    item.notes || item.reuse_render_note
      ? section(
          "notes",
          "Notes",
          item.notes ? h("p", { class: "rv-pre", text: item.notes }) : null,
          item.reuse_render_note ? h("p", { class: "rv-pre" }, h("strong", { text: "Reuse a render: " }), item.reuse_render_note) : null,
        )
      : null,
    section("packaging", "Packaging", h("p", { class: "rv-muted", text: pack.needed }), pack.rows.length ? factList(pack.rows) : null),
    renderDelivered(item, section),
    section("thread", "Comments", renderThread(item.id)),
    h("p", { class: "rv-export-item" }, h("a", { href: `/requests/${encodeURIComponent(state.id)}/export?items=${encodeURIComponent(item.id)}`, text: "Export this item as a PDF" })),
    h("nav", { class: "rv-pager", "aria-label": "Other items" }, navLink(prev, prev ? `← ${itemSummary(prev).title}` : ""), navLink(next, next ? `${itemSummary(next).title} →` : "")),
  );
}

// ---------------------------------------------------------------------------------------------
// Routing and layout
// ---------------------------------------------------------------------------------------------

function routeItemId() {
  return location.pathname.match(/^\/requests\/[A-Za-z0-9-]+\/items\/([A-Za-z0-9-]+)\/?$/)?.[1] ?? null;
}

function navigate(url, focusId = null) {
  history.pushState(null, "", url);
  render({ focusDetail: true });
  if (focusId) document.getElementById(focusId)?.scrollIntoView({ block: "start" });
}

addEventListener("popstate", () => render({ focusDetail: true }));
wide.addEventListener("change", () => render());

function render({ focusDetail = false } = {}) {
  const items = state.data.items;
  const routed = routeItemId();
  const item = routed ? items.find((i) => i.id === routed) : null;
  // On a wide screen the first item fills the detail pane until one is chosen.
  const shown = item ?? (wide.matches ? items[0] : null);
  const showDetail = !!item || wide.matches;
  const scrollY = scrollY_();

  const side = h("div", { class: "rv-side" }, ...renderProgram(), renderList(shown?.id));
  const detail = h(
    "div",
    { class: "rv-detail" },
    shown ? renderDetail(shown) : h("p", { class: "empty-state", text: routed ? "That item isn't in this request." : "This request has no items yet." }),
  );
  const flashEl = document.getElementById("rv-flash");
  root.replaceChildren(
    ...renderSummary(),
    flashEl ?? h("div", { id: "rv-flash", class: "status-banner", role: "status", hidden: true }),
    updateBar(),
    h("div", { class: `rv-layout${item ? " is-item" : ""}` }, wide.matches || !item ? side : null, showDetail ? detail : null),
  );
  document.title = `${shown && item ? `${itemSummary(shown).title} — ` : ""}${state.data.request.title} — Core Home`;

  if (focusDetail) {
    if (item) {
      const heading = root.querySelector("#rv-item-title");
      heading?.focus({ preventScroll: wide.matches });
      if (!wide.matches) scrollTo(0, 0);
      else root.querySelector(".rv-detail")?.scrollIntoView({ block: "nearest" });
    } else {
      root.querySelector("#rv-items-h")?.scrollIntoView({ block: "start" });
    }
  } else if (scrollY) {
    scrollTo(0, scrollY);
  }
}

const scrollY_ = () => window.scrollY;

async function start() {
  const id = location.pathname.match(/^\/requests\/([A-Za-z0-9-]+)/)?.[1];
  state.id = id;
  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(id)}`, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
    state.data = data;
    state.me = await getMe().catch(() => null);
    render({ focusDetail: !!routeItemId() });
  } catch (err) {
    root.replaceChildren(
      h("h1", { class: "rv-title", text: err.status === 404 ? "Request not found" : "Couldn't open this request" }),
      h("p", { text: err.status === 404 ? "It may have been deleted, it's still a draft, or your team doesn't have access." : err.message }),
      h("p", {}, h("a", { href: "/dashboard.html", text: "Back to render requests" })),
    );
  }
}

start();
