/**
 * Render request PDF export (/requests/:id/export, ?items=a,b for some items): a cover page, then
 * a landscape letter page per item laid out like the old deck, with full-size images and the
 * colorway table. "Download PDF" opens the browser's print dialog (Save as PDF) once every image has
 * loaded. Logic without the page lives in request-export-model.js.
 */
import {
  colorwayTable,
  coverFacts,
  exportFileName,
  exportItems,
  formatDay,
  needsSecondPage,
  pageImages,
  pageRows,
  pageSubtitle,
} from "./request-export-model.js";
import { parseMeta, snapshotCaption } from "./snapshot-labels.js";

const toolbar = document.getElementById("ex-toolbar");
const pagesEl = document.getElementById("ex-pages");
const requestId = location.pathname.match(/^\/requests\/([A-Za-z0-9-]+)\/export/)?.[1];

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const swatch = (hex) => h("span", { class: `ex-swatch${hex ? "" : " ex-swatch--none"}`, style: hex ? `background:${hex}` : null });

function page(kind, ...children) {
  return h("section", { class: `ex-page ex-page--${kind}` }, h("div", { class: "ex-page__body" }, ...children), h("footer", { class: "ex-page__foot" }));
}

function coverPage(data, items) {
  const r = data.request;
  const brief = r.packaging_brief;
  const open = (data.followups ?? []).filter((f) => !f.done_at);
  return page(
    "cover",
    h("p", { class: "ex-eyebrow", text: "Core Home · Render request" }),
    h("h1", { class: "ex-cover-title", text: r.title }),
    h("dl", { class: "ex-cover-facts" }, coverFacts(r).map((f) => h("div", {}, h("dt", { text: f.label }), h("dd", { text: f.value })))),
    data.palette.length
      ? h(
          "div",
          { class: "ex-cover-block" },
          h("h2", { text: "Palette" }),
          h("ul", { class: "ex-palette" }, data.palette.map((p) => h("li", {}, swatch(p.hex), h("span", {}, h("strong", { text: p.name || "Unnamed" }), h("small", { text: [p.pantone, p.hex].filter(Boolean).join(" · ") }))))),
        )
      : null,
    brief
      ? h(
          "div",
          { class: "ex-cover-block" },
          h("h2", { text: "Packaging brief" }),
          brief.style ? h("p", { class: "ex-pre", text: brief.style }) : null,
          h("p", { class: "ex-muted", text: [brief.brand ? `Brand: ${brief.brand}` : null, brief.languages?.length ? `Languages: ${brief.languages.join(", ")}` : null].filter(Boolean).join(" · ") }),
        )
      : null,
    open.length ? h("div", { class: "ex-cover-block" }, h("h2", { text: "To follow from PD" }), h("ul", { class: "ex-list" }, open.map((f) => h("li", { text: `${f.what}${f.due_date ? ` (by ${formatDay(f.due_date)})` : ""}` })))) : null,
    h("div", { class: "ex-cover-block ex-index" }, h("h2", { text: `Items (${items.length})` }), h("ol", {}, items.map((i) => h("li", { text: [i.name || "Untitled item", i.option_label].filter(Boolean).join(" · ") })))),
  );
}

function figure(a) {
  const caption = snapshotCaption(parseMeta(a.meta));
  return h(
    "figure",
    { class: "ex-figure" },
    h("img", { src: `/api/assets/${encodeURIComponent(a.id)}`, alt: caption[0] ? `3D snapshot: ${caption[0]}` : a.filename || "Item image", decoding: "async" }),
    caption.length ? h("figcaption", {}, h("strong", { text: "3D snapshot: " }), caption.join(" · ")) : null,
  );
}

function colorwaysBlock(item, palette, big = false) {
  const rows = colorwayTable(item, palette);
  if (!rows.length) return item.render_each_palette_color ? h("p", { class: "ex-muted", text: "Render in every palette color." }) : null;
  return h(
    "div",
    { class: `ex-colorways${big ? " ex-colorways--big" : ""}` },
    h("h3", { text: "Colorways" }),
    h(
      "table",
      {},
      h("thead", {}, h("tr", {}, ["Colorway", "Part", "Color", "Code"].map((t) => h("th", { text: t })))),
      h(
        "tbody",
        {},
        rows.map((row) =>
          h(
            "tr",
            {},
            row.span ? h("th", { rowspan: row.span, text: row.colorway }) : null,
            h("td", { text: row.part }),
            h("td", {}, swatch(row.hex), h("span", { text: row.color })),
            h("td", { text: row.code }),
          ),
        ),
      ),
    ),
  );
}

function notesBlock(item) {
  if (!item.notes) return null;
  return h("div", { class: "ex-notes" }, h("h3", { text: "Notes" }), h("p", { class: "ex-pre", text: item.notes }));
}

function itemPages(item, index, data) {
  const { images, more, paths } = pageImages(item);
  const second = needsSecondPage(item, data.palette);
  const title = [item.name || "Untitled item"].join("");
  const head = (suffix = "") =>
    h(
      "header",
      { class: "ex-item-head" },
      h("p", { class: "ex-eyebrow", text: `Item ${index + 1}` }),
      h("h2", { class: "ex-item-title", text: `${title}${suffix}` }),
      pageSubtitle(item) ? h("p", { class: "ex-muted", text: pageSubtitle(item) }) : null,
    );
  const first = page(
    "item",
    head(),
    h(
      "div",
      { class: "ex-item-grid" },
      h(
        "div",
        { class: "ex-images" },
        images.length
          ? h("div", { class: `ex-figures ex-figures--${Math.min(images.length, 4)}${paths.length || more ? " ex-figures--short" : ""}` }, images.map(figure))
          : h("p", { class: "ex-muted ex-noimage", text: "No uploaded image." }),
        more ? h("p", { class: "ex-muted", text: `+ ${more} more image${more === 1 ? "" : "s"} in the request` }) : null,
        paths.length ? h("ul", { class: "ex-paths" }, paths.map((p) => h("li", { text: `Office server: ${p.legacy_path}` }))) : null,
      ),
      h(
        "div",
        { class: "ex-facts" },
        h("dl", {}, pageRows(item, data.request, data.items).map((r) => [h("dt", { text: r.label }), h("dd", { text: r.value })])),
        second ? h("p", { class: "ex-muted", text: "Colorways and notes continue on the next page." }) : [colorwaysBlock(item, data.palette), notesBlock(item)],
      ),
    ),
  );
  if (!second) return [first];
  return [first, page("item", head(" (continued)"), colorwaysBlock(item, data.palette, true), notesBlock(item))];
}

function numberPages(request) {
  const pages = [...pagesEl.querySelectorAll(".ex-page")];
  const due = coverFacts(request).find((f) => f.label === "Due date")?.value ?? null;
  pages.forEach((p, i) => {
    p.querySelector(".ex-page__foot").replaceChildren(
      h("span", { text: [request.title, request.round ? `Round ${request.round}` : null].filter(Boolean).join(" · ") }),
      h("span", { text: due ? `Due ${due}` : "" }),
      h("span", { text: `${i + 1} / ${pages.length}` }),
    );
  });
}

async function waitForImages(onProgress) {
  const imgs = [...pagesEl.querySelectorAll("img")];
  let done = 0;
  onProgress(done, imgs.length);
  await Promise.all(
    imgs.map((img) =>
      (img.complete
        ? Promise.resolve()
        : new Promise((r) => {
            img.addEventListener("load", r, { once: true });
            img.addEventListener("error", r, { once: true });
          }))
        .then(() => img.decode?.().catch(() => {}))
        .finally(() => onProgress(++done, imgs.length)),
    ),
  );
}

function renderToolbar(data, chosen) {
  const status = h("p", { class: "ex-status", role: "status", "aria-live": "polite" });
  const print = h("button", { type: "button", class: "ex-btn ex-btn--primary", text: "Download PDF", disabled: true, onclick: () => window.print() });
  const boxes = data.items.map((i) => {
    const input = h("input", { type: "checkbox", value: i.id });
    input.checked = !chosen.length || chosen.includes(i.id);
    return h("label", { class: "ex-choice" }, input, h("span", { text: [i.name || "Untitled item", i.option_label].filter(Boolean).join(" · ") }));
  });
  const apply = () => {
    const ids = boxes.map((b) => b.querySelector("input")).filter((x) => x.checked).map((x) => x.value);
    const url = new URL(location.href);
    if (ids.length && ids.length < data.items.length) url.searchParams.set("items", ids.join(","));
    else url.searchParams.delete("items");
    location.href = url.toString();
  };
  toolbar.replaceChildren(
    h("a", { class: "ex-btn", href: `/requests/${encodeURIComponent(requestId)}`, text: "← Back to the request" }),
    h("div", { class: "ex-toolbar__main" }, h("strong", { text: data.request.title }), status),
    h(
      "details",
      { class: "ex-choose" },
      h("summary", { class: "ex-btn", text: chosen.length ? `${chosen.length} of ${data.items.length} items` : `All ${data.items.length} items` }),
      h("div", { class: "ex-choose__panel" }, h("div", { class: "ex-choose__list" }, boxes), h("button", { type: "button", class: "ex-btn ex-btn--primary", text: "Show these items", onclick: apply })),
    ),
    print,
    h("p", { class: "ex-hint", text: "In the print window, choose “Save as PDF”. Pages are landscape letter." }),
  );
  return { status, print };
}

async function start() {
  try {
    const res = await fetch(`/api/requests/${encodeURIComponent(requestId)}`, { headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 404 ? "Request not found, or you don't have access to it." : data.error || res.statusText);
    const chosen = (new URLSearchParams(location.search).get("items") ?? "").split(",").filter(Boolean);
    const items = exportItems(data.items, chosen);
    // The print dialog names the file after the page title.
    document.title = exportFileName(data.request).replace(/\.pdf$/, "");
    const { status, print } = renderToolbar(data, chosen);
    pagesEl.replaceChildren(coverPage(data, items), ...items.flatMap((item) => itemPages(item, data.items.indexOf(item), data)));
    numberPages(data.request);
    await waitForImages((done, total) => (status.textContent = total && done < total ? `Loading images ${done} of ${total}…` : `${pagesEl.querySelectorAll(".ex-page").length} pages ready`));
    print.disabled = false;
    document.body.dataset.ready = "true";
  } catch (err) {
    pagesEl.replaceChildren(h("p", { class: "ex-loading", text: err.message }));
  }
}

start();
