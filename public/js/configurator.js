import { getStoredTheme, setLuminaTheme } from "./components/core-home-navbar.js";
import {
  initPreview,
  updatePreview,
  zoomPreview,
  setPreviewAutoRotate,
  setPreviewInsets,
  setPreviewView,
  getPreviewView,
  snapshotPreview,
} from "./configurator-preview.js";
import { prepareFile, uploadFile } from "./request-files.js";
import { snapshotCaption } from "./snapshot-labels.js";
import { renderGraphicThumbs } from "./graphic-thumbs.js";
import { takesLogoFinish } from "./graphic-application-spec.js";
import { openFolderPicker } from "./folder-picker.js";
import { createFinishWheel } from "./finish-wheel.js";
import { materialThumbHtml } from "./library-icons.js";
import {
  browseFinishes,
  COLOR_GROUPS,
  FINISH_SORT_OPTIONS,
  focusIndexForBrowse,
  STYLE_FILTER_FAMILIES,
  uniqueFinishProcesses,
} from "./finish-wheel-filters.js";

const API = "/api";


const state = {
  luminaTheme: "light",
  material: "stainless_steel",
  catalog: null,
  finishes: [],
  filteredFinishes: [],
  finishIndex: 0,
  finishId: null,
  graphicId: null,
  previewReady: false,
  previewAutoRotate: false,
  // The finish wheel edits one product zone at a time; the logo follows the body until picked.
  activeZone: "body",
  bodyFinishId: null,
  logoFinishId: null,
  zoneEntryFinishId: null,
  finishSearchQuery: "",
  finishSort: "name-az",
  finishFilterProcess: "",
  finishFilterStyle: "",
  finishFilterColor: "",
};

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    headers: { Accept: "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function setBanner(message, type = "") {
  const el = document.getElementById("page-banner");
  if (!el) return;
  el.textContent = message;
  el.className = `status-banner${type ? ` ${type}` : ""}`;
  el.hidden = !message;
}

function applyTheme(mode) {
  state.luminaTheme = mode;
  setLuminaTheme(mode);
  syncPreview();
}

function selectedGraphic(finish) {
  const graphics = compatibleGraphics(finish);
  return graphics.find((g) => g.id === state.graphicId) ?? graphics[0] ?? null;
}

function finishById(id) {
  return id ? state.finishes.find((f) => f.id === id) ?? null : null;
}

function recordZoneFinish(current) {
  if (!current) return;
  if (state.activeZone === "body") {
    state.bodyFinishId = current.id;
  } else if (current.id !== state.zoneEntryFinishId) {
    state.logoFinishId = current.id;
    state.zoneEntryFinishId = null;
  }
}

/** The body's finish: the wheel's while painting the body, the one recorded for it otherwise. */
function bodyFinish() {
  const current = selectedFinish();
  return state.activeZone === "body" ? current : finishById(state.bodyFinishId) ?? current;
}

/**
 * Body / Logo toggle state, and a line under it saying what the wheel is doing. The logo finish
 * colours the logo itself (its ink or foil); processes that show the material itself can't take one.
 */
function updateZoneControls() {
  document.querySelectorAll(".preview-zone-btn").forEach((btn) => {
    btn.setAttribute("aria-checked", String(btn.dataset.zone === state.activeZone));
  });
  const reset = document.getElementById("preview-zone-reset");
  if (reset) reset.hidden = !state.logoFinishId;
  const hint = document.getElementById("preview-zone-hint");
  if (!hint) return;
  let text = "";
  if (state.activeZone === "logo") {
    const graphic = selectedGraphic(bodyFinish());
    const logo = finishById(state.logoFinishId);
    if (!graphic) text = "This finish has no logo application, so there's no logo to finish.";
    else if (!takesLogoFinish(graphic)) {
      text = `${graphic.uiLabel ?? graphic.label} shows the material itself, so the logo can't take a finish. Pick a printed or foil application on the shelf.`;
    } else if (logo) text = `Logo in ${logo.name}. Turn the finish wheel to change it.`;
    else text = "Turn the finish wheel to choose the logo's finish.";
  }
  hint.textContent = text;
  hint.hidden = !text;
}

function syncPreview() {
  const current = selectedFinish();
  recordZoneFinish(current);
  updateZoneControls();
  if (!state.previewReady) return;
  const body = bodyFinish();
  updatePreview({
    materialSlug: state.material,
    finish: body,
    logoFinish: finishById(state.logoFinishId),
    graphic: selectedGraphic(body),
    theme: state.luminaTheme,
  });
}

function setActiveZone(zone) {
  state.activeZone = zone;
  const targetId = zone === "logo" ? state.logoFinishId ?? state.bodyFinishId : state.bodyFinishId;
  const index = state.filteredFinishes.findIndex((f) => f.id === targetId);
  if (index >= 0 && index !== state.finishIndex) {
    state.finishIndex = index;
    state.finishId = targetId;
    updateWheelLayout();
    updateSpecs();
    renderCarousel();
  }
  state.zoneEntryFinishId = selectedFinish()?.id ?? null;
  syncPreview();
}

function resetZones() {
  state.activeZone = "body";
  state.bodyFinishId = null;
  state.logoFinishId = null;
  state.zoneEntryFinishId = null;
}

/** Open the request builder with the finishes currently chosen for each zone. */
function bindCreateRequest() {
  document.getElementById("create-render-request")?.addEventListener("click", () => {
    const body = state.bodyFinishId ?? selectedFinish()?.id ?? null;
    if (!body) {
      setBanner("Pick a finish first, then create a render request.", "error");
      return;
    }
    const params = new URLSearchParams({ material: state.material, body });
    if (state.logoFinishId) params.set("logo", state.logoFinishId);
    if (state.graphicId) params.set("graphic", state.graphicId);
    location.href = `/requests/new?${params}`;
  });
}

/** The Studio (/studio/) with this material's hero product in the body finish picked here. */
function bindOpenInStudio() {
  document.getElementById("open-in-studio")?.addEventListener("click", () => {
    const params = new URLSearchParams({ material: state.material });
    const body = state.bodyFinishId ?? selectedFinish()?.id ?? null;
    if (body) params.set("finish", body);
    location.href = `/studio/?${params}`;
  });
}

// ---------------------------------------------------------------------------------------------
// Snapshots for render requests: the current view, labelled with its angle and finishes
// ---------------------------------------------------------------------------------------------

/** ?request=&item= from the request form: the snapshot goes straight to that item. */
const snapshotTarget = (() => {
  const p = new URLSearchParams(location.search);
  return p.get("request") && p.get("item") ? { requestId: p.get("request"), itemId: p.get("item"), itemName: p.get("item_name") } : null;
})();

function snapshotMeta(shot) {
  const body = finishById(state.bodyFinishId) ?? selectedFinish();
  const logo = finishById(state.logoFinishId);
  const graphic = selectedGraphic(body);
  const material = (state.catalog?.materials ?? []).find((m) => m.slug === state.material);
  return {
    view: shot.view,
    product: shot.product || null,
    material: { slug: state.material, label: material?.label ?? state.material },
    body: body ? { id: body.id, name: body.name } : null,
    logo: logo && logo.id !== body?.id ? { id: logo.id, name: logo.name } : null,
    graphic: graphic ? { id: graphic.id, label: graphic.uiLabel ?? graphic.label } : null,
    camera: shot.camera,
    taken_at: new Date().toISOString(),
  };
}

async function uploadSnapshot(shot, meta, requestId, itemId) {
  const prepared = await prepareFile(new File([shot.blob], "snapshot.png", { type: "image/png" }));
  prepared.file = new File([prepared.file], `snapshot-${meta.body?.name ?? "view"}.${prepared.file.name.split(".").pop()}`.replace(/[^\p{L}\p{N}. -]+/gu, ""), { type: prepared.file.type });
  return uploadFile(requestId, prepared, { kind: "snapshot", itemId, meta });
}

function el(tag, attrs = {}, ...children) {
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

/** Pick a request you can edit and one of its items (or a new item from this look), then save. */
async function openSnapshotDialog(shot, meta) {
  const dialog = el("dialog", { class: "snap-dialog", "aria-labelledby": "snap-title" });
  document.body.append(dialog);
  const url = URL.createObjectURL(shot.blob);
  const status = el("p", { class: "snap-status", role: "status", "aria-live": "polite" });
  const requestSel = el("select", { id: "snap-request" }, el("option", { value: "", text: "Loading your requests…" }));
  const itemSel = el("select", { id: "snap-item", disabled: true }, el("option", { value: "", text: "Choose a request first" }));
  const save = el("button", { type: "submit", class: "btn-add-folder", text: "Add to the request", disabled: true });

  const loadItems = async () => {
    itemSel.disabled = true;
    itemSel.replaceChildren(el("option", { value: "__new", text: "A new item from this look" }));
    if (!requestSel.value) return;
    const { items } = await api(`/requests/${encodeURIComponent(requestSel.value)}/items`);
    for (const it of items) itemSel.add(new Option([it.name || "Untitled item", it.option_label].filter(Boolean).join(" · "), it.id));
    itemSel.value = items[0]?.id ?? "__new";
    itemSel.disabled = false;
    save.disabled = false;
  };
  requestSel.addEventListener("change", () => loadItems().catch((e) => (status.textContent = e.message)));

  const form = el(
    "form",
    { class: "snap-form", method: "dialog" },
    el("h2", { id: "snap-title", text: "Add this view to a render request" }),
    el("img", { class: "snap-preview", src: url, alt: "The snapshot" }),
    el("ul", { class: "snap-caption" }, snapshotCaption(meta).map((line) => el("li", { text: line }))),
    el("label", { for: "snap-request", text: "Request" }),
    requestSel,
    el("label", { for: "snap-item", text: "Item" }),
    itemSel,
    status,
    el("div", { class: "snap-actions" }, el("button", { type: "button", class: "btn-add-folder btn-add-folder--secondary", text: "Cancel", onclick: () => dialog.close() }), save),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    save.disabled = true;
    status.textContent = "Saving…";
    try {
      const requestId = requestSel.value;
      let itemId = itemSel.value;
      if (itemId === "__new") {
        const { item } = await api(`/requests/${encodeURIComponent(requestId)}/items`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: [meta.body?.name, meta.material?.label].filter(Boolean).join(" · ") || "Snapshot",
            material_slug: state.material,
            finish_id: meta.body?.id ?? null,
            logo_finish_id: meta.logo?.id ?? null,
            graphic_id: meta.graphic?.id ?? null,
          }),
        });
        itemId = item.id;
      }
      await uploadSnapshot(shot, meta, requestId, itemId);
      const href = `/requests/${encodeURIComponent(requestId)}/edit#step=items&item=${encodeURIComponent(itemId)}&section=images`;
      status.replaceChildren("Added. ", el("a", { href, text: "Open the item" }));
      save.textContent = "Add another";
      save.disabled = false;
    } catch (err) {
      status.textContent = err.message;
      save.disabled = false;
    }
  });
  dialog.append(form);
  dialog.addEventListener("close", () => {
    URL.revokeObjectURL(url);
    dialog.remove();
    document.getElementById("snapshot-to-request")?.focus();
  });
  dialog.showModal();

  try {
    const { requests } = await api("/requests");
    const editable = requests.filter((r) => r.access === "edit" && !r.archived_at && r.status !== "Delivered");
    requestSel.replaceChildren(
      el("option", { value: "", text: editable.length ? "Choose a request" : "You have no requests you can edit" }),
      ...editable.map((r) => el("option", { value: r.id, text: `${r.title}${r.status === "Draft" ? " (draft)" : ""}` })),
    );
    if (editable.length) {
      requestSel.value = editable[0].id;
      await loadItems();
    }
    requestSel.focus();
  } catch (err) {
    status.textContent = err.message;
  }
}

function bindSnapshot() {
  const btn = document.getElementById("snapshot-to-request");
  if (!btn) return;
  if (snapshotTarget) {
    btn.textContent = `Add snapshot to ${snapshotTarget.itemName || "the item"}`;
    setBanner(`Set up the view, then use "Add snapshot" to attach it to ${snapshotTarget.itemName || "the item"}.`);
  }
  const label = btn.innerHTML;
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = snapshotTarget ? "Saving snapshot…" : "Taking snapshot…";
    try {
      const shot = await snapshotPreview();
      if (!shot?.blob) throw new Error("The preview isn't ready yet. Try again in a moment.");
      const meta = snapshotMeta(shot);
      if (snapshotTarget) {
        await uploadSnapshot(shot, meta, snapshotTarget.requestId, snapshotTarget.itemId);
        const back = `/requests/${encodeURIComponent(snapshotTarget.requestId)}/edit#step=items&item=${encodeURIComponent(snapshotTarget.itemId)}&section=images`;
        const banner = document.getElementById("page-banner");
        setBanner("Snapshot added. ", "success");
        banner?.append(Object.assign(document.createElement("a"), { href: back, textContent: "Back to the request" }));
      } else {
        await openSnapshotDialog(shot, meta);
      }
    } catch (err) {
      setBanner(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  });
}

/** Open on a given look: ?material=&body=&logo=&graphic= (ids), e.g. from the request form. */
function applyLookDeepLink() {
  const p = new URLSearchParams(location.search);
  const body = p.get("body");
  if (!body) return;
  const index = state.filteredFinishes.findIndex((f) => f.id === body);
  if (index >= 0) selectFinishIndex(index);
  state.bodyFinishId = finishById(body)?.id ?? state.bodyFinishId;
  const logo = finishById(p.get("logo"));
  if (logo) state.logoFinishId = logo.id;
  const graphic = p.get("graphic");
  if (graphic && compatibleGraphics(finishById(body)).some((g) => g.id === graphic)) state.graphicId = graphic;
  renderCarousel();
}

/** Save the current look (material, body and logo finish, graphic) to one of your folders. */
function bindAddToFolder() {
  const btn = document.getElementById("add-to-folder");
  btn?.addEventListener("click", () => {
    const body = finishById(state.bodyFinishId) ?? selectedFinish();
    if (!body) {
      setBanner("Pick a finish first, then save it to a folder.", "error");
      return;
    }
    const logo = finishById(state.logoFinishId);
    const graphic = selectedGraphic(body);
    openFolderPicker(btn, {
      material_slug: state.material,
      finish_id: body.id,
      logo_finish_id: logo && logo.id !== body.id ? logo.id : null,
      graphic_id: graphic?.id ?? null,
      summary: [body.name, logo && logo.id !== body.id ? `logo: ${logo.name}` : null, graphic?.uiLabel ?? graphic?.label]
        .filter(Boolean)
        .join(" · "),
    });
  });
}

function bindZoneToggle() {
  document.querySelectorAll(".preview-zone-btn").forEach((btn) => {
    btn.addEventListener("click", () => setActiveZone(btn.dataset.zone));
  });
  document.getElementById("preview-zone-reset")?.addEventListener("click", () => {
    state.logoFinishId = null;
    setActiveZone("body");
  });
}

async function ensurePreview() {
  const el = document.getElementById("preview-stage");
  if (!el || state.previewReady) return;
  try {
    const ok = await initPreview(el, {
      onReady: () => {
        state.previewReady = true;
        syncPreview();
      },
      onError: (msg) => setBanner(msg, "error"),
    });
    if (ok === false) state.previewReady = false;
  } catch (err) {
    console.error("Preview unavailable", err);
    setBanner("Preview could not load. Finish details still work.", "error");
  }
}

function selectedFinish() {
  return state.filteredFinishes[state.finishIndex] ?? null;
}

function compatibleGraphics(finish) {
  if (!finish || !state.catalog) return [];
  const ids = new Set(finish.compatibleGraphics ?? []);
  return state.catalog.graphicApplicationTypes.filter((g) => ids.has(g.id));
}

function formatRating(value, max = 5) {
  const n = Math.round(Number(value) || 0);
  if (n <= 0) return "—";
  return `${n}/${max}`;
}

function updateSpecs() {
  const finish = selectedFinish();
  const name = document.getElementById("specs-name");
  const durability = document.getElementById("durability-value");
  const cost = document.getElementById("cost-value");
  const notes = document.getElementById("specs-notes");

  if (!finish) {
    name.textContent = "Select a finish";
    name.removeAttribute("title");
    durability.textContent = "—";
    cost.textContent = "—";
    cost.removeAttribute("title");
    notes.textContent = "";
    notes.removeAttribute("title");
    return;
  }

  state.finishId = finish.id;
  name.textContent = finish.name;
  name.title = finish.name;
  durability.textContent = formatRating(finish.durabilityScore);
  cost.textContent = formatRating(finish.costTier);
  if (finish.costNote) cost.title = finish.costNote;
  else cost.removeAttribute("title");
  const noteText = finish.durabilityNotes || finish.description || "";
  notes.textContent = noteText;
  notes.title = noteText;
}

function wheelViewport() {
  return document.getElementById("wheel-viewport");
}

function wheelList() {
  return document.getElementById("wheel-list");
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function finishBrowseOptions() {
  return {
    query: state.finishSearchQuery,
    sort: state.finishSort,
    process: state.finishFilterProcess,
    styleFamily: state.finishFilterStyle,
    colorGroup: state.finishFilterColor,
  };
}

function readFinishBrowseControls() {
  state.finishSearchQuery = document.getElementById("finish-search")?.value ?? "";
  state.finishSort = document.getElementById("finish-sort")?.value ?? "name-az";
  state.finishFilterProcess = document.getElementById("finish-filter-process")?.value ?? "";
  state.finishFilterStyle = document.getElementById("finish-filter-style")?.value ?? "";
  state.finishFilterColor = document.getElementById("finish-filter-color")?.value ?? "";
}

function fillSelectOptions(select, options, selected) {
  if (!select) return;
  select.innerHTML = "";
  for (const opt of options) {
    const el = document.createElement("option");
    el.value = opt.id;
    el.textContent = opt.label;
    if (opt.id === selected) el.selected = true;
    select.appendChild(el);
  }
}

function populateFinishBrowseControls() {
  fillSelectOptions(
    document.getElementById("finish-sort"),
    FINISH_SORT_OPTIONS,
    state.finishSort,
  );
  fillSelectOptions(
    document.getElementById("finish-filter-color"),
    COLOR_GROUPS,
    state.finishFilterColor,
  );
  fillSelectOptions(
    document.getElementById("finish-filter-style"),
    [{ id: "", label: "All styles" }, ...STYLE_FILTER_FAMILIES.map((f) => ({ id: f.id, label: f.label }))],
    state.finishFilterStyle,
  );
  fillSelectOptions(
    document.getElementById("finish-filter-process"),
    [{ id: "", label: "All processes" }, ...uniqueFinishProcesses(state.finishes).map((p) => ({ id: p.slug, label: p.label }))],
    state.finishFilterProcess,
  );
}

function updateFinishSearchStatus() {
  const status = document.getElementById("finish-search-status");
  if (!status) return;

  const count = state.filteredFinishes.length;
  const total = state.finishes.length;
  const query = state.finishSearchQuery.trim();
  const hasFilter =
    query ||
    state.finishFilterProcess ||
    state.finishFilterStyle ||
    state.finishFilterColor ||
    state.finishSort !== "name-az";

  if (!hasFilter) {
    status.hidden = true;
    status.textContent = "";
    return;
  }

  status.hidden = false;
  if (!count) {
    status.textContent = "No finishes match your search and filters.";
    return;
  }
  const parts = [`Showing ${count} of ${total}`];
  if (query) parts.push(`for “${query}”`);
  status.textContent = `${parts.join(" ")}.`;
}

function applyFinishBrowse({ keepSelection = false } = {}) {
  readFinishBrowseControls();
  state.filteredFinishes = browseFinishes(state.finishes, finishBrowseOptions());
  updateFinishSearchStatus();

  if (!state.filteredFinishes.length) {
    state.finishIndex = 0;
    state.finishId = null;
    state.graphicId = null;
    renderWheel();
    updateSpecs();
    syncPreview();
    renderCarousel();
    return;
  }

  let index = focusIndexForBrowse(state.filteredFinishes, state.finishSearchQuery);
  if (keepSelection && state.finishId) {
    const current = state.filteredFinishes.findIndex((f) => f.id === state.finishId);
    if (current >= 0) index = current;
  }

  const finish = state.filteredFinishes[index];
  state.finishIndex = index;
  state.finishId = finish?.id ?? null;
  const graphics = compatibleGraphics(finish);
  state.graphicId = graphics[0]?.id ?? null;
  renderWheel();
  updateSpecs();
  syncPreview();
  renderCarousel();
}

function resetFinishBrowse() {
  state.finishSearchQuery = "";
  state.finishSort = "name-az";
  state.finishFilterProcess = "";
  state.finishFilterStyle = "";
  state.finishFilterColor = "";
  const input = document.getElementById("finish-search");
  if (input) input.value = "";
  populateFinishBrowseControls();
  updateFinishSearchStatus();
}

function bindFinishSearch() {
  populateFinishBrowseControls();

  const input = document.getElementById("finish-search");
  const runBrowse = debounce(() => applyFinishBrowse(), 120);
  input?.addEventListener("input", runBrowse);
  input?.addEventListener("search", runBrowse);

  input?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      resetFinishBrowse();
      applyFinishBrowse();
      input.blur();
    }
  });

  for (const id of ["finish-sort", "finish-filter-color", "finish-filter-style", "finish-filter-process"]) {
    document.getElementById(id)?.addEventListener("change", () => applyFinishBrowse());
  }
}

let finishWheel = null;

/** Round swatch for a finish: its photo / render, else the catalog colour. */
function renderFinishSwatch(finish) {
  const swatch = document.createElement("span");
  swatch.className = "finish-swatch";
  if (finish.imageUrl) {
    swatch.classList.add("has-render");
    if (finish.imageSource === "factory_photo") swatch.classList.add("is-photo");
    const img = document.createElement("img");
    img.src = finish.imageUrl;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    swatch.appendChild(img);
  } else {
    swatch.style.background = finish.hexColor || "#d8d1c4";
  }
  return swatch;
}

function ensureFinishWheel() {
  if (finishWheel) return finishWheel;
  const viewport = wheelViewport();
  const list = wheelList();
  const root = viewport?.closest(".finish-dial");
  if (!viewport || !list || !root) return null;
  finishWheel = createFinishWheel({
    root,
    viewport,
    list,
    renderSwatch: renderFinishSwatch,
    onSelect: (index) => selectFinishIndex(index, { fromWheel: true }),
  });
  return finishWheel;
}

/** Point the wheel at state.finishIndex (after a change made outside the wheel). */
function updateWheelLayout() {
  ensureFinishWheel()?.setIndex(state.finishIndex);
}

function buildWheelItems() {
  ensureFinishWheel()?.setItems(state.filteredFinishes, state.finishIndex);
}

function renderWheel() {
  buildWheelItems();
  updateWheelLayout();
  updateSpecs();
  syncPreview();
  renderCarousel();
}

function selectFinishIndex(index, { fromWheel = false } = {}) {
  if (index < 0 || index >= state.filteredFinishes.length) return;
  if (index === state.finishIndex) return;
  state.finishIndex = index;
  const finish = state.filteredFinishes[index];
  state.finishId = finish?.id ?? null;
  const graphics = compatibleGraphics(finish);
  state.graphicId = graphics[0]?.id ?? null;
  if (!fromWheel) updateWheelLayout();
  updateSpecs();
  syncPreview();
  renderCarousel();
}

function bindFinishWheel() {
  ensureFinishWheel();
  document.getElementById("wheel-up")?.addEventListener("click", () => {
    selectFinishIndex(state.finishIndex - 1);
  });
  document.getElementById("wheel-down")?.addEventListener("click", () => {
    selectFinishIndex(state.finishIndex + 1);
  });
}

function catalogForMaterial(data, materialSlug) {
  const material = materialSlug ?? data.material ?? state.material;
  const finishes = (data.finishes ?? []).filter(
    (f) =>
      (!f.materialSlug || f.materialSlug === material) && f.availability !== "not_offered",
  );
  const graphicApplicationTypes = (data.graphicApplicationTypes ?? []).filter(
    (g) => !g.materialSlug || g.materialSlug === material,
  );
  return { ...data, material, finishes, graphicApplicationTypes };
}

async function loadFinishesForMaterial() {
  const data = await api(`/catalog?material=${encodeURIComponent(state.material)}`);
  state.catalog = catalogForMaterial(data, state.material);
  state.finishes = state.catalog.finishes ?? [];
  resetFinishBrowse();
  resetZones();
  state.filteredFinishes = browseFinishes(state.finishes, finishBrowseOptions());
  state.finishIndex = 0;
  state.finishId = state.finishes[0]?.id ?? null;
  const g0 = compatibleGraphics(state.finishes[0])[0];
  state.graphicId = g0?.id ?? null;
  populateFinishBrowseControls();
  renderWheel();
  syncPreview();
}

function renderMaterials() {
  const row = document.getElementById("material-row");
  row.innerHTML = "";
  const materials = state.catalog?.materials ?? [];

  for (const mat of materials) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "material-tab";
    btn.setAttribute("role", "tab");
    const enabled = mat.enabled === 1 || mat.enabled === true;
    if (!enabled) {
      btn.disabled = true;
      btn.title = "Coming soon";
    }
    const selected = mat.slug === state.material;
    btn.setAttribute("aria-selected", selected);

    const shortLabel =
      mat.slug === "stainless_steel" ? "S. Steel" : mat.label?.replace("Stainless Steel", "S. Steel") ?? mat.label;

    btn.innerHTML = `
      ${materialThumbHtml(mat.slug, shortLabel)}
      <span>${shortLabel}</span>
    `;

    if (enabled) {
      btn.addEventListener("click", async () => {
        if (state.material === mat.slug) return;
        state.material = mat.slug;
        renderMaterials();
        await loadFinishesForMaterial();
      });
    }
    row.appendChild(btn);
  }
}

function renderCarousel() {
  const track = document.getElementById("carousel-track");
  track.innerHTML = "";

  // Which applications are possible depends on the body, even while the wheel picks the logo.
  const finish = bodyFinish();
  const graphics = compatibleGraphics(finish);

  if (!graphics.length) {
    track.innerHTML = '<p class="empty-state">No graphic applications for this finish.</p>';
    state.graphicId = null;
    syncPreview();
    return;
  }

  if (!graphics.some((g) => g.id === state.graphicId)) {
    state.graphicId = graphics[0].id;
  }

  const thumbs = [];
  graphics.forEach((g) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "graphic-card";
    card.setAttribute("role", "option");
    card.setAttribute("aria-selected", g.id === state.graphicId);

    // Thumbnail: the product in this finish wearing the logo in this application's style.
    card.innerHTML = `
      <div class="graphic-card-thumb">
        <canvas width="192" height="128" aria-hidden="true"></canvas>
      </div>
      <span class="graphic-card-label">${g.uiLabel}</span>
    `;
    thumbs.push({ graphic: g, canvas: card.querySelector("canvas") });

    card.addEventListener("click", () => {
      state.graphicId = g.id;
      renderCarousel();
      syncPreview();
    });
    track.appendChild(card);
  });
  renderGraphicThumbs({ materialSlug: state.material, finish, logoFinish: finishById(state.logoFinishId), items: thumbs }).catch((err) =>
    console.warn("Graphic thumbnails", err),
  );
}

function bindHudMobileDock() {
  const dock = document.querySelector(".hud-mobile-dock");
  if (!dock) return;

  const panels = {
    specs: document.querySelector('[data-hud-panel-id="specs"]'),
    finish: document.querySelector('[data-hud-panel-id="finish"]'),
    graphics: document.querySelector('[data-hud-panel-id="graphics"]'),
  };

  const mq = window.matchMedia("(max-width: 1023px)");
  const phone = window.matchMedia("(max-width: 767px)");

  /**
   * Phones / tablets: the open panel covers part of the 3D view (the finish wheel takes the right
   * edge, the filter strip or shelf the bottom). Tell the stage, so the product sits in the rest.
   */
  const measureInsets = () => {
    // The 3D canvas fills .viewport-stage; measure that so a hidden (2D) canvas still works.
    const stageEl = document.querySelector(".viewport-stage");
    if (!stageEl) return;
    if (!mq.matches) {
      for (const side of ["top", "right", "bottom"]) stageEl.style.removeProperty(`--preview-inset-${side}`);
      return setPreviewInsets({});
    }
    const box = stageEl.getBoundingClientRect();
    const open = Object.values(panels).find((el) => el?.classList.contains("is-mobile-open"));
    const tops = [dock.getBoundingClientRect().top];
    let right = 0;
    if (open === panels.finish) {
      const lefts = [".finish-wheel-disc", ".wheel-controls"]
        .map((sel) => open.querySelector(sel)?.getBoundingClientRect())
        .filter((r) => r && r.width > 0)
        .map((r) => r.left);
      if (lefts.length) right = box.right - Math.min(...lefts);
      const filters = open.querySelector(".finish-dial-search")?.getBoundingClientRect();
      if (filters?.height) tops.push(filters.top);
    } else if (open) {
      const card = open.firstElementChild?.getBoundingClientRect();
      if (card?.height) tops.push(card.top);
    }
    // Phones: the view toggle and zoom row sit just above the open panel.
    if (phone.matches) {
      for (const sel of [".preview-view-toggle", ".preview-zoom"]) {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        if (r?.height) tops.push(r.top);
      }
    }
    // Top: below the material tabs and the Body / Logo toggle (hidden in 2D, so check both).
    const bottoms = ["#material-row", ".preview-zone"]
      .map((sel) => document.querySelector(sel)?.getBoundingClientRect())
      .filter((r) => r && r.height > 0)
      .map((r) => r.bottom);
    const insets = {
      top: Math.max(0, bottoms.length ? Math.max(...bottoms) - box.top : 0),
      right: Math.max(0, right),
      bottom: Math.max(0, box.bottom - Math.min(...tops)),
    };
    // The 2D view lays itself out in the same free area (CSS reads these).
    for (const [side, px] of Object.entries(insets)) {
      stageEl.style.setProperty(`--preview-inset-${side}`, `${Math.round(px)}px`);
    }
    setPreviewInsets(insets);
  };
  let insetFrame = 0;
  const syncInsets = () => {
    cancelAnimationFrame(insetFrame);
    // Wait a frame so panel layout (and the wheel's own measuring) has settled.
    insetFrame = requestAnimationFrame(() => requestAnimationFrame(measureInsets));
  };
  window.addEventListener("resize", syncInsets);
  // The wheel sizes itself once finishes load; re-measure when it does.
  // Re-measure when the wheel sizes itself (finishes load) or the Body / Logo toggle shows or
  // hides (3D / 2D switch).
  if ("ResizeObserver" in window) {
    const watch = new ResizeObserver(syncInsets);
    for (const el of [panels.finish?.querySelector(".finish-dial"), document.querySelector(".preview-zone")]) {
      if (el) watch.observe(el);
    }
  }

  const syncPanels = () => {
    syncInsets();
    if (!mq.matches) {
      for (const el of Object.values(panels)) {
        el?.classList.remove("is-mobile-open");
      }
      return;
    }
    const active =
      dock.querySelector('.hud-mobile-dock-btn[aria-expanded="true"]')?.dataset.hudPanel ?? "finish";
    for (const [id, el] of Object.entries(panels)) {
      el?.classList.toggle("is-mobile-open", id === active);
    }
  };

  dock.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-hud-panel]");
    if (!btn || !mq.matches) return;
    const id = btn.dataset.hudPanel;
    dock.querySelectorAll("[data-hud-panel]").forEach((b) => {
      b.setAttribute("aria-expanded", String(b === btn));
    });
    for (const [pid, el] of Object.entries(panels)) {
      el?.classList.toggle("is-mobile-open", pid === id);
    }
    syncInsets();
  });

  mq.addEventListener("change", syncPanels);
  syncPanels();
}

function bindPreviewZoom() {
  document.getElementById("preview-zoom-in")?.addEventListener("click", () => zoomPreview(0.12));
  document.getElementById("preview-zoom-out")?.addEventListener("click", () => zoomPreview(-0.12));

  const btn360 = document.getElementById("preview-zoom-360");
  btn360?.addEventListener("click", () => {
    state.previewAutoRotate = !state.previewAutoRotate;
    setPreviewAutoRotate(state.previewAutoRotate);
    btn360.setAttribute("aria-pressed", String(state.previewAutoRotate));
    btn360.classList.toggle("is-active", state.previewAutoRotate);
  });
}

function bindViewToggle() {
  document.querySelectorAll(".preview-view-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const view = btn.dataset.view;
      if (!view || view === getPreviewView()) return;
      state.previewReady = false;
      const ok = await setPreviewView(view);
      state.previewReady = Boolean(ok);
      if (ok) syncPreview();
    });
  });
}

function bindControls() {
  ensurePreview();
  bindHudMobileDock();
  bindPreviewZoom();
  bindViewToggle();
  bindZoneToggle();
  bindCreateRequest();
  bindOpenInStudio();
  bindAddToFolder();
  bindSnapshot();
  bindFinishWheel();
  bindFinishSearch();

  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea")) return;
    const onWheel = document.activeElement === wheelViewport();
    if (!onWheel && e.target.matches("button:not(#wheel-up):not(#wheel-down)")) return;
    if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      selectFinishIndex(state.finishIndex - 1);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      selectFinishIndex(state.finishIndex + 1);
    }
  });

}

function finishIndexFromSlug(slug) {
  if (!slug) return -1;
  const needle = String(slug).trim().toLowerCase();
  return state.filteredFinishes.findIndex((f) => String(f.slug).toLowerCase() === needle);
}

function applyFinishDeepLink() {
  const slug = new URLSearchParams(location.search).get("finish");
  if (!slug) return;
  let index = finishIndexFromSlug(slug);
  if (index < 0) {
    resetFinishBrowse();
    state.filteredFinishes = browseFinishes(state.finishes, finishBrowseOptions());
    populateFinishBrowseControls();
    index = finishIndexFromSlug(slug);
  }
  if (index < 0) return;
  selectFinishIndex(index);
}

async function loadCatalog() {
  const wanted = new URLSearchParams(location.search).get("material");
  if (wanted && /^[a-z_]+$/.test(wanted)) state.material = wanted;
  const data = await api(`/catalog?material=${encodeURIComponent(state.material)}`);
  state.catalog = catalogForMaterial(data, state.material);
  state.finishes = state.catalog.finishes ?? [];
  resetFinishBrowse();
  state.filteredFinishes = browseFinishes(state.finishes, finishBrowseOptions());
  state.finishIndex = 0;
  state.finishId = state.finishes[0]?.id ?? null;
  const g0 = compatibleGraphics(state.finishes[0])[0];
  state.graphicId = g0?.id ?? null;

  renderMaterials();
  populateFinishBrowseControls();
  renderWheel();
  applyFinishDeepLink();
  applyLookDeepLink();
  syncPreview();
}

document.addEventListener("lumina-theme-change", (e) => {
  state.luminaTheme = e.detail.mode;
  syncPreview();
});

document.addEventListener("DOMContentLoaded", () => {
  applyTheme(getStoredTheme());
  bindControls();
  loadCatalog().catch((err) => setBanner(err.message, "error"));
});
