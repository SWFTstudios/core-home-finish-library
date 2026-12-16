/**
 * The Core Home "look" in the Studio: which hero product (material), which finish on its body and
 * its logo, and which graphic application, picked with the finish wheel, the material tabs, the
 * Body / Logo toggle and the graphic shelf, as in the retired configurator. Also the finish
 * details, finish search and filters, the 3D / 2D toggle, snapshots for render requests, Add to
 * Folder and Create render request.
 *
 * Each hero product in the scene keeps its own look (model.userData.look), so switching material
 * and back finds it as it was.
 *
 * The selection is the edit target. Selecting a hero product, its Body (or handle) or its Logo
 * edits that product's look. Selecting any other part (a lid, a straw, a part of an imported
 * model, or a whole imported model) edits that part on its own: the wheel and the material tabs
 * put a finish on it, and the Logo toggle and the graphic shelf say logos go on the body.
 * Spec: docs/16-studio.md (Looks).
 */
import { createFinishWheel } from "../finish-wheel.js";
import {
  COLOR_GROUPS,
  FINISH_SORT_OPTIONS,
  STYLE_FILTER_FAMILIES,
  browseFinishes,
  focusIndexForBrowse,
  uniqueFinishProcesses,
} from "../finish-wheel-filters.js";
import { renderGraphicThumbs } from "../graphic-thumbs.js";
import { graphicRenderSpec, takesLogoFinish } from "../graphic-application-spec.js";
import { finishRenderSpec, renderDataFor } from "../finish-render-spec.js";
import { createGraphicMaterial, disposeFinishMaterial } from "../finish-material-3d.js";
import { loadRenderData } from "../finish-render-data.js";
import { LOGO_PHI } from "../product-models-3d.js";
import { azimuthFrom, elevationFrom } from "../snapshot-labels.js";
import { materialThumbHtml } from "../library-icons.js";
import { openFolderPicker } from "../folder-picker.js";
import { itemImagesHref, openSnapshotDialog, snapshotTargetFromUrl, uploadSnapshot } from "../request-snapshot.js";
import { getStoredTheme } from "../components/core-home-navbar.js";
import { applyFinish, applyStudioMaterial, loadCatalog, meshesOf, modelOf, studioData } from "./studio-finishes.js";

const MATERIALS = [
  { slug: "ceramic", label: "Ceramic" },
  { slug: "glass", label: "Glass" },
  { slug: "stainless_steel", label: "S. Steel" },
  { slug: "plastic", label: "Plastic" },
];

/** The finish a hero product starts in (a plain, representative one). Glass starts as clear glass. */
const DEFAULT_FINISH = {
  stainless_steel: /^matte powder|powder coat|^matte\b/i,
  ceramic: /^glossy glaze/i,
  plastic: /^high-gloss/i,
};

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rating = (v, max = 5) => (Math.round(Number(v) || 0) > 0 ? `${Math.round(Number(v))}/${max}` : "—");

/**
 * @param {{
 *   studio: ReturnType<import("./studio-engine.js").createStudio>,
 *   ensureProduct: (slug: string) => Promise<import("three").Group>,  // the hero product for a material, added if missing
 *   onChange: () => void,                                              // outliner / panels to refresh
 *   message: (text: string, opts?: { error?: boolean, sticky?: boolean }) => void,
 * }} deps
 */
export function createLookController({ studio, ensureProduct, onChange, message }) {
  const state = {
    hero: "stainless_steel", // the hero product whose look is shown (and edited, unless a part is)
    heroCatalog: null, // that product's catalog: its look's finishes and graphic applications
    material: "stainless_steel", // the catalog on the wheel: the hero's, or the edited part's
    catalog: null,
    /** @type {null | { obj: import("three").Object3D, meshes: import("three").Mesh[], owner: import("three").Object3D | null }} */
    part: null, // a part edited on its own (see the header); null edits the hero's look
    finishes: [],
    filtered: [],
    index: 0,
    zone: "body",
    browse: { query: "", sort: "name-az", process: "", styleFamily: "", colorGroup: "" },
    view: "3d",
  };
  const target = snapshotTargetFromUrl();
  let wheel = null;
  let applyToken = 0;
  let targetToken = 0;
  let module2d = null;

  // ---------------------------------------------------------------- look per product
  const lookOf = (model) => (model.userData.look ??= { material: model.userData.studioModel.builtIn, bodyId: null, logoId: null, graphicId: null });
  const heroProduct = (slug) => studio.root.children.find((m) => m.userData.studioModel?.builtIn === slug) ?? null;
  const finishById = (id) => state.heroCatalog?.finishes?.find((f) => f.id === id) ?? null;
  const currentLook = () => {
    const model = heroProduct(state.hero);
    return model ? lookOf(model) : { material: state.hero, bodyId: null, logoId: null, graphicId: null };
  };
  const bodyFinish = () => finishById(currentLook().bodyId);
  const logoFinish = () => finishById(currentLook().logoId);
  function compatibleGraphics(finish) {
    if (!finish || !state.heroCatalog) return [];
    const ids = new Set(finish.compatibleGraphics ?? []);
    return (state.heroCatalog.graphicApplicationTypes ?? []).filter((g) => ids.has(g.id));
  }
  const selectedGraphic = () => {
    const look = currentLook();
    return compatibleGraphics(bodyFinish()).find((g) => g.id === look.graphicId) ?? null;
  };

  // ---------------------------------------------------------------- applying a look to its product
  async function specFor(finish, slug) {
    if (!finish) return null;
    const { renderData, overrides } = await loadRenderData();
    const { sampled, override } = renderDataFor(renderData, overrides, slug, finish.slug);
    return finishRenderSpec(finish, slug, sampled, override);
  }

  /** Put the current look on its product: body finish, logo badge in its application and colour. */
  async function applyLook() {
    const token = ++applyToken;
    const slug = state.hero;
    const model = await ensureProduct(slug);
    if (token !== applyToken) return;
    const look = lookOf(model);
    const body = bodyFinish();
    const logo = logoFinish();
    const graphic = selectedGraphic();
    const parts = model.children.filter((c) => c.isMesh);
    const bodyMeshes = parts.filter((m) => m.userData.zone === "body");
    const badge = parts.find((m) => m.userData.zone === "graphic");
    const key = [look.bodyId, look.logoId, graphic?.id].join("|");
    if (model.userData.appliedLook !== key) {
      if (body && model.userData.appliedBody !== body.id) {
        await Promise.all(bodyMeshes.map((m) => applyFinish(m, body, slug)));
        model.userData.appliedBody = body.id;
      } else if (!body && model.userData.appliedBody !== "clear-glass" && slug === "glass") {
        bodyMeshes.forEach((m) => applyStudioMaterial(m, "clear-glass"));
        model.userData.appliedBody = "clear-glass";
      }
      if (badge) {
        if (graphic) {
          const material = await createGraphicMaterial(graphicRenderSpec(graphic, await specFor(body, slug), await specFor(logo, slug)));
          if (token !== applyToken) return disposeFinishMaterial(material);
          // Full Studio state (original geometry and material kept), so the Material tab's
          // mapping buttons and "Use model material" work on the logo like on any part.
          const data = studioData(badge);
          const old = badge.material;
          badge.material = material;
          if (old && old !== material && old !== data.original.material) disposeFinishMaterial(old);
          data.finish = { name: graphic.uiLabel ?? graphic.label };
        }
        badge.visible = Boolean(graphic);
      }
      model.userData.appliedLook = key;
      studio.materialsChanged();
      studio.sceneChanged("look");
      onChange();
    }
    if (state.view === "2d") update2d();
  }

  // ---------------------------------------------------------------- material tabs
  function renderMaterials() {
    const row = $("material-row");
    if (!row) return;
    row.innerHTML = MATERIALS.map(
      (m) => `<button type="button" class="studio-material-tab" role="tab" aria-selected="${m.slug === state.material}" data-material="${m.slug}">
        ${materialThumbHtml(m.slug, m.label)}<span>${esc(m.label)}</span></button>`,
    ).join("");
  }

  /** Put a material's catalog on the wheel and in the filters. */
  function useCatalog(slug, catalog) {
    state.material = slug;
    state.catalog = catalog;
    state.finishes = catalog.finishes ?? [];
    populateFilters();
    state.filtered = browseFinishes(state.finishes, state.browse);
  }

  /** Edit a hero product's look (body, logo, graphic application). */
  async function loadMaterial(slug) {
    const token = ++targetToken;
    const catalog = await loadCatalog(slug);
    if (token !== targetToken) return;
    state.hero = slug;
    state.heroCatalog = catalog;
    state.part = null;
    useCatalog(slug, catalog);
    const model = await ensureProduct(slug);
    const look = lookOf(model);
    // A product added just now starts in its default finish and first graphic application.
    if (!look.initialised) {
      look.initialised = true;
      if (slug !== "glass") {
        const first = state.finishes.find((f) => DEFAULT_FINISH[slug]?.test(f.name)) ?? state.finishes[0];
        look.bodyId = first?.id ?? null;
        look.graphicId = compatibleGraphics(first)[0]?.id ?? null;
      }
    }
    state.zone = "body";
    syncWheel();
    renderMaterials();
    renderAll();
    await applyLook();
  }

  // ---------------------------------------------------------------- a part on its own
  const partName = () => {
    const { obj, owner } = state.part;
    return obj.name || (owner && obj !== owner ? "Part" : "Model");
  };
  /** The part's catalog finish, when it wears one from the catalog on the wheel. */
  function partFinish() {
    const f = state.part?.meshes[0]?.userData.studio?.finish;
    return f?.id && f.materialSlug === state.material ? (state.finishes.find((x) => x.id === f.id) ?? null) : null;
  }

  /** Make a part (or a whole imported model) the edit target. */
  async function editPart(obj) {
    const token = ++targetToken;
    const meshes = meshesOf(obj);
    const owner = modelOf(obj);
    const worn = meshes[0]?.userData.studio?.finish;
    // The wheel opens on the catalog the part already wears, else its product's, else the current.
    const slug = worn?.materialSlug ?? (worn?.preset ? "glass" : null) ?? owner?.userData.studioModel?.builtIn ?? state.material;
    const catalog = await loadCatalog(slug);
    if (token !== targetToken) return;
    state.part = { obj, meshes, owner };
    state.zone = "body";
    useCatalog(slug, catalog);
    syncWheel();
    renderMaterials();
    renderAll();
  }

  /** The material tabs while a part is edited: its catalog changes, and it takes that material. */
  async function setPartMaterial(slug) {
    const token = ++targetToken;
    const catalog = await loadCatalog(slug);
    if (token !== targetToken || !state.part) return;
    useCatalog(slug, catalog);
    syncWheel();
    if (!partFinish() && state.part.meshes.length) {
      const first = state.finishes.find((f) => DEFAULT_FINISH[slug]?.test(f.name)) ?? (slug === "glass" ? null : state.finishes[0]);
      if (first) {
        queuePartFinish(first);
        state.index = Math.max(state.filtered.indexOf(first), 0);
      } else if (slug === "glass") {
        state.part.meshes.forEach((m) => applyStudioMaterial(m, "clear-glass"));
        partChanged();
      }
    }
    renderMaterials();
    renderAll();
  }

  function partChanged() {
    studio.materialsChanged();
    studio.sceneChanged("look");
    onChange();
  }

  // Finishes go on in the order they were picked, and only the latest of a quick spin is applied.
  let pendingPart = null;
  let partBusy = false;
  function queuePartFinish(finish) {
    pendingPart = { meshes: state.part.meshes, finish, slug: state.material };
    if (partBusy) return;
    partBusy = true;
    (async () => {
      while (pendingPart) {
        const { meshes, finish: f, slug } = pendingPart;
        pendingPart = null;
        try {
          await Promise.all(meshes.map((m) => applyFinish(m, f, slug)));
        } catch (err) {
          message(`Couldn't apply ${f.name}: ${err.message}`, { error: true });
        }
        partChanged();
        if (state.part?.meshes === meshes) renderSpecs();
      }
      partBusy = false;
    })();
  }

  /** Switch the look to a material: its hero product is selected and framed. */
  async function setMaterial(slug, { frame = true } = {}) {
    if (!MATERIALS.some((m) => m.slug === slug)) return;
    await loadMaterial(slug);
    const model = heroProduct(slug);
    if (model && frame && state.hero === slug) {
      studio.select(model);
      studio.frameSelected();
    }
  }

  // ---------------------------------------------------------------- finish wheel
  function renderSwatch(finish) {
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

  function ensureWheel() {
    if (wheel) return wheel;
    const viewport = $("wheel-viewport");
    const list = $("wheel-list");
    const root = viewport?.closest(".finish-dial");
    if (!viewport || !list || !root) return null;
    wheel = createFinishWheel({ root, viewport, list, renderSwatch, onSelect: (i) => pick(i, { fromWheel: true }), edge: $("studio-viewport"), maxRadius: 250 });
    return wheel;
  }

  /** The finish the edit target wears: the part's, or the active zone's (body or logo). */
  function targetFinishId() {
    if (state.part) return partFinish()?.id ?? null;
    const look = currentLook();
    return state.zone === "logo" ? (look.logoId ?? look.bodyId) : look.bodyId;
  }

  /** Point the wheel at the finish the edit target wears. */
  function syncWheel() {
    const i = state.filtered.findIndex((f) => f.id === targetFinishId());
    state.index = i >= 0 ? i : 0;
  }

  /** The wheel (or arrows / keys) picked a finish: it goes on the active zone. */
  function pick(index, { fromWheel = false } = {}) {
    if (index < 0 || index >= state.filtered.length) return;
    state.index = index;
    const finish = state.filtered[index];
    document.dispatchEvent(new CustomEvent("studio:finish"));
    if (state.part) {
      if (!fromWheel) wheel?.setIndex(index);
      if (!state.part.meshes.length) return message(`${partName()} has no surfaces to finish.`, { error: true });
      queuePartFinish(finish);
      renderSpecs();
      return;
    }
    const look = currentLook();
    if (state.zone === "logo") {
      look.logoId = finish.id;
    } else {
      look.bodyId = finish.id;
      // The application must suit the body finish; keep it if it does, else the first that does.
      const graphics = compatibleGraphics(finish);
      if (!graphics.some((g) => g.id === look.graphicId)) look.graphicId = graphics[0]?.id ?? null;
    }
    if (!fromWheel) wheel?.setIndex(index);
    renderSpecs();
    renderZone();
    renderShelf();
    applyLook().catch((err) => message(`Couldn't apply ${finish.name}: ${err.message}`, { error: true }));
  }

  // ---------------------------------------------------------------- Body / Logo
  function setZone(zone) {
    if (state.part) return; // a part on its own has no logo
    state.zone = zone === "logo" && selectedGraphic() ? "logo" : "body";
    syncWheel();
    wheel?.setIndex(state.index);
    renderZone();
    renderSpecs();
  }

  function renderZone() {
    const part = state.part;
    const graphic = part ? null : selectedGraphic();
    const look = currentLook();
    document.querySelectorAll(".preview-zone-btn").forEach((b) => {
      b.setAttribute("aria-checked", String(b.dataset.zone === state.zone));
      if (b.dataset.zone === "body") {
        // While a part is edited on its own, this button names it.
        b.textContent = part ? partName() : "Body";
        b.title = part ? `The wheel finishes the ${partName()}` : "Pick a finish for the body";
      }
      if (b.dataset.zone === "logo") {
        b.disabled = !graphic;
        b.title = part ? `The ${partName()} can't take a logo` : graphic ? "Pick a finish for the logo" : "Pick a graphic application first";
      }
    });
    const reset = $("preview-zone-reset");
    if (reset) reset.hidden = Boolean(part) || !look.logoId;
    const hint = $("preview-zone-hint");
    if (hint) {
      let text = "";
      if (part && isHeroPart()) text = `The ${partName()} can't take a logo. Select the Body for logos.`;
      else if (!part && state.zone === "logo" && graphic && !takesLogoFinish(graphic))
        text = `${graphic.uiLabel ?? graphic.label} shows the material itself, so the logo finish doesn't change it.`;
      hint.textContent = text;
      hint.hidden = !text;
    }
    renderTarget();
  }

  const isHeroPart = () => Boolean(state.part?.owner?.userData.studioModel?.builtIn);

  /** "Editing …": what the wheel, the tabs and the panel are changing right now. */
  function renderTarget() {
    const el = $("edit-target");
    const title = $("finish-panel-title");
    let what;
    let where;
    if (state.part) {
      const { obj, owner, meshes } = state.part;
      what = partName();
      where = owner && obj !== owner ? owner.name : meshes.length > 1 ? `all ${meshes.length} parts` : "";
    } else {
      what = heroProduct(state.hero)?.name ?? MATERIALS.find((m) => m.slug === state.hero)?.label ?? "";
      where = state.zone === "logo" ? "Logo" : "Body";
    }
    if (el) {
      el.innerHTML = `<span class="studio-edit-target-label">Editing</span> <strong>${esc(what)}</strong>${where ? ` <span>· ${esc(where)}</span>` : ""}`;
      el.hidden = !what;
    }
    if (title) title.textContent = state.part ? `Finish · ${what}` : `Finish · ${where}`;
  }

  // ---------------------------------------------------------------- graphic shelf
  function renderShelf() {
    const track = $("carousel-track");
    if (!track) return;
    if (state.part) {
      track.innerHTML = `<p class="empty-state">${
        isHeroPart()
          ? `Graphic applications go on the body. Select the ${esc(state.part.owner.name)}'s Body to change them.`
          : "Graphic applications are for Core Home products. Select one to change its logo."
      }</p>`;
      return;
    }
    const body = bodyFinish();
    const graphics = compatibleGraphics(body);
    const look = currentLook();
    if (!graphics.length) {
      track.innerHTML = `<p class="empty-state">${body ? "No graphic applications for this finish." : "Pick a finish to see its graphic applications."}</p>`;
      return;
    }
    track.innerHTML = "";
    const thumbs = [];
    for (const g of [{ id: null, uiLabel: "No logo" }, ...graphics]) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "graphic-card";
      card.setAttribute("role", "option");
      card.setAttribute("aria-selected", String((look.graphicId ?? null) === g.id));
      card.innerHTML = `<div class="graphic-card-thumb">${g.id ? '<canvas width="192" height="128" aria-hidden="true"></canvas>' : '<span class="graphic-card-none" aria-hidden="true">∅</span>'}</div>
        <span class="graphic-card-label">${esc(g.uiLabel ?? g.label)}</span>`;
      if (g.id) thumbs.push({ graphic: g, canvas: card.querySelector("canvas") });
      card.addEventListener("click", () => {
        document.dispatchEvent(new CustomEvent("studio:graphic"));
        look.graphicId = g.id;
        if (!g.id && state.zone === "logo") state.zone = "body";
        renderShelf();
        renderZone();
        applyLook();
      });
      track.appendChild(card);
    }
    renderGraphicThumbs({ materialSlug: state.hero, finish: body, logoFinish: logoFinish(), items: thumbs }).catch((err) =>
      console.warn("Graphic thumbnails", err),
    );
  }

  // ---------------------------------------------------------------- finish details
  function renderSpecs() {
    const el = $("look-specs");
    if (!el) return;
    const part = state.part;
    const body = part ? null : bodyFinish();
    const shown = part ? partFinish() : state.zone === "logo" ? (logoFinish() ?? body) : body;
    const graphic = part ? null : selectedGraphic();
    const materialLabel = MATERIALS.find((m) => m.slug === state.material)?.label ?? state.material;
    if (part && !shown) {
      const worn = part.meshes[0]?.userData.studio?.finish;
      const name = partName();
      el.innerHTML = !part.meshes.length
        ? `<p class="studio-specs-name">${esc(name)}</p><p class="studio-note">This object has no surfaces to finish.</p>`
        : `<p class="studio-specs-name">${esc(worn?.name ?? "Model material")}</p>
        <p class="studio-note">${esc(materialLabel)} · ${esc(name)}${part.meshes.length > 1 ? ` · ${part.meshes.length} parts` : ""}</p>
        <p class="studio-note">Spin the wheel to give the ${esc(name)} a ${esc(materialLabel)} finish, or pick another material above.</p>`;
      return;
    }
    if (!shown) {
      el.innerHTML = `<p class="studio-specs-name">${state.material === "glass" ? "Clear glass" : "Pick a finish"}</p>
        <p class="studio-note">${state.material === "glass" ? "Physically based clear glass (Studio material). Spin the wheel for the glass catalog's tints and decorations." : "Spin the wheel to choose."}</p>`;
      return;
    }
    const rows = [
      ["Durability", rating(shown.durabilityScore)],
      ["Cost", rating(shown.costTier)],
      ["Process", shown.finishProcess || shown.category],
      ["Price band", shown.priceBand],
      ["Process steps", shown.processSteps],
      ["Matte / glossy OK", shown.matteGlossyOk],
      ["Printing limits", shown.printingLimitations],
      ["Microwave safe", shown.microwaveSafe],
      ["Dishwasher safe", shown.dishwasherSafe],
      ["Graphic adhesion", shown.graphicAdhesion],
      ...(part ? [] : [["Logo", graphic ? (graphic.uiLabel ?? graphic.label) : "None"]]),
    ].filter(([, v]) => v !== undefined && v !== null && v !== "");
    const notes = shown.durabilityNotes || shown.description || "";
    el.innerHTML = `<div class="studio-specs-head">
        <span class="studio-specs-swatch">${shown.imageUrl ? `<img src="${esc(shown.imageUrl)}" alt="" />` : ""}</span>
        <div><p class="studio-specs-name" id="specs-name">${esc(shown.name)}</p>
        <p class="studio-note">${esc(materialLabel)} · ${esc(part ? partName() : state.zone === "logo" ? "Logo" : "Body")}${part && part.meshes.length > 1 ? ` · ${part.meshes.length} parts` : ""}</p></div>
      </div>
      <dl class="studio-specs-rows">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${notes && notes !== "/" ? `<p class="studio-specs-notes" id="specs-notes">${esc(notes)}</p>` : ""}
      ${shown.costNote ? `<p class="studio-note">${esc(shown.costNote)}</p>` : ""}`;
  }

  // ---------------------------------------------------------------- search and filters
  function fill(select, options, selected) {
    if (!select) return;
    select.innerHTML = options.map((o) => `<option value="${esc(o.id)}" ${o.id === selected ? "selected" : ""}>${esc(o.label)}</option>`).join("");
  }
  function populateFilters() {
    fill($("finish-sort"), FINISH_SORT_OPTIONS, state.browse.sort);
    fill($("finish-filter-color"), COLOR_GROUPS, state.browse.colorGroup);
    fill($("finish-filter-style"), [{ id: "", label: "All styles" }, ...STYLE_FILTER_FAMILIES.map((f) => ({ id: f.id, label: f.label }))], state.browse.styleFamily);
    fill(
      $("finish-filter-process"),
      [{ id: "", label: "All processes" }, ...uniqueFinishProcesses(state.finishes).map((p) => ({ id: p.slug, label: p.label }))],
      state.browse.process,
    );
  }
  function applyBrowse() {
    state.browse = {
      query: $("finish-search")?.value ?? "",
      sort: $("finish-sort")?.value ?? "name-az",
      process: $("finish-filter-process")?.value ?? "",
      styleFamily: $("finish-filter-style")?.value ?? "",
      colorGroup: $("finish-filter-color")?.value ?? "",
    };
    state.filtered = browseFinishes(state.finishes, state.browse);
    const status = $("finish-search-status");
    const filtering = state.browse.query.trim() || state.browse.process || state.browse.styleFamily || state.browse.colorGroup;
    if (status) {
      status.hidden = !filtering;
      status.textContent = !state.filtered.length ? "No finishes match." : `Showing ${state.filtered.length} of ${state.finishes.length}.`;
    }
    const keep = state.filtered.findIndex((f) => f.id === targetFinishId());
    state.index = keep >= 0 ? keep : focusIndexForBrowse(state.filtered, state.browse.query);
    ensureWheel()?.setItems(state.filtered, state.index);
  }

  // ---------------------------------------------------------------- 2D view
  async function setView(view) {
    state.view = view === "2d" ? "2d" : "3d";
    const el2d = $("studio-2d");
    document.querySelectorAll(".preview-view-btn").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.view === state.view)));
    $("studio-viewport")?.classList.toggle("is-2d", state.view === "2d");
    if (state.view === "2d") {
      module2d ??= await import("../configurator-preview-2d.js");
      el2d.hidden = false;
      module2d.initPreview2d(el2d, { onError: (msg) => message(msg, { error: true }) });
      update2d();
    } else if (module2d) {
      module2d.disposePreview2d();
      el2d.hidden = true;
    }
  }
  function update2d() {
    module2d?.updatePreview2d({
      materialSlug: state.hero,
      finish: bodyFinish() ?? { name: "Clear glass", slug: "clear", materialSlug: "glass" },
      logoFinish: logoFinish(),
      graphic: selectedGraphic(),
      theme: getStoredTheme(),
    });
  }

  // ---------------------------------------------------------------- snapshot, folder, request
  function snapshotMeta(shot) {
    const body = bodyFinish();
    const logo = logoFinish();
    const graphic = selectedGraphic();
    const material = MATERIALS.find((m) => m.slug === state.hero);
    const model = heroProduct(state.hero);
    // Parts finished on their own (a lid, a straw), so the request shows the whole product.
    const parts = (model?.children ?? [])
      .filter((m) => m.isMesh && !m.userData.zone && m.userData.studio?.finish?.name)
      .map((m) => ({ part: m.name, finish: m.userData.studio.finish.name, material: m.userData.studio.finish.materialSlug ?? null }));
    return {
      view: shot.view,
      product: model?.name ?? null,
      material: { slug: state.hero, label: material?.label ?? state.hero },
      body: body ? { id: body.id, name: body.name } : null,
      logo: logo && logo.id !== body?.id ? { id: logo.id, name: logo.name } : null,
      graphic: graphic ? { id: graphic.id, label: graphic.uiLabel ?? graphic.label } : null,
      ...(parts.length ? { parts } : {}),
      camera: shot.camera,
      taken_at: new Date().toISOString(),
    };
  }

  async function takeSnapshot() {
    if (state.view === "2d") return module2d?.snapshot2d();
    const model = heroProduct(state.hero);
    const shot = await studio.snapshot({ front: model, frontRad: LOGO_PHI });
    const [x, y, z] = shot.offset;
    return { ...shot, camera: { azimuth: azimuthFrom(x, z, shot.frontDeg), elevation: elevationFrom(x, y, z), zoom: 100 } };
  }

  async function snapshotToRequest(btn) {
    const label = btn?.innerHTML;
    if (btn) {
      btn.disabled = true;
      btn.textContent = target ? "Saving snapshot…" : "Taking snapshot…";
    }
    try {
      const shot = await takeSnapshot();
      if (!shot?.blob) throw new Error("The view isn't ready yet. Try again in a moment.");
      const meta = snapshotMeta(shot);
      if (target) {
        await uploadSnapshot(shot, meta, target.requestId, target.itemId);
        message(`Snapshot added to ${target.itemName || "the item"}.`, { sticky: true });
        const back = $("snapshot-back");
        if (back) {
          back.href = itemImagesHref(target.requestId, target.itemId);
          back.hidden = false;
        }
      } else {
        await openSnapshotDialog(shot, meta, { returnFocus: btn });
      }
    } catch (err) {
      message(err.message, { error: true });
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = label;
      }
    }
  }

  function addToFolder(btn) {
    const body = bodyFinish();
    if (!body) return message("Pick a finish first, then save it to a folder.", { error: true });
    const logo = logoFinish();
    const graphic = selectedGraphic();
    openFolderPicker(btn, {
      material_slug: state.hero,
      finish_id: body.id,
      logo_finish_id: logo && logo.id !== body.id ? logo.id : null,
      graphic_id: graphic?.id ?? null,
      summary: [body.name, logo && logo.id !== body.id ? `logo: ${logo.name}` : null, graphic?.uiLabel ?? graphic?.label].filter(Boolean).join(" · "),
    });
  }

  function createRequest() {
    const body = bodyFinish();
    if (!body) return message("Pick a finish first, then create a render request.", { error: true });
    const params = new URLSearchParams({ material: state.hero, body: body.id });
    const look = currentLook();
    if (look.logoId) params.set("logo", look.logoId);
    if (look.graphicId) params.set("graphic", look.graphicId);
    // Practising in the Academy: open a private [Training] draft, never a real request.
    if (document.documentElement.dataset.academy) params.set("training", "1");
    location.href = `/requests/new?${params}`;
  }

  // ---------------------------------------------------------------- wheel: slide away / back
  const WHEEL_KEY = "studioWheelCollapsed";
  function setWheelCollapsed(collapsed, { remember = true } = {}) {
    const viewportEl = $("studio-viewport");
    const btn = $("wheel-toggle");
    viewportEl?.classList.toggle("is-wheel-collapsed", collapsed);
    if (btn) {
      btn.setAttribute("aria-expanded", String(!collapsed));
      btn.title = collapsed ? "Show the finish wheel (tap, or swipe left)" : "Hide the finish wheel (tap, or swipe right)";
    }
    if (remember) {
      try {
        localStorage.setItem(WHEEL_KEY, collapsed ? "1" : "0");
      } catch {
        // Private browsing: the choice just isn't remembered.
      }
    }
    if (!collapsed) setTimeout(() => wheel?.setIndex(state.index, { animate: false }), 380);
  }
  const wheelCollapsed = () => $("studio-viewport")?.classList.contains("is-wheel-collapsed");

  /** Tap the tab to toggle; drag it sideways to swipe the wheel away (right) or back (left). */
  function bindWheelToggle() {
    const btn = $("wheel-toggle");
    if (!btn) return;
    let start = null;
    let swiped = false;
    btn.addEventListener("pointerdown", (e) => {
      start = { x: e.clientX, y: e.clientY };
      swiped = false;
      btn.setPointerCapture(e.pointerId);
    });
    btn.addEventListener("pointermove", (e) => {
      if (!start || swiped) return;
      const dx = e.clientX - start.x;
      if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
        swiped = true;
        setWheelCollapsed(dx > 0);
      }
    });
    btn.addEventListener("pointerup", () => (start = null));
    btn.addEventListener("click", () => {
      if (swiped) return (swiped = false);
      setWheelCollapsed(!wheelCollapsed());
    });
    let saved;
    try {
      saved = localStorage.getItem(WHEEL_KEY);
    } catch {
      saved = null;
    }
    // Phones start with the wheel tucked away so the product has the screen.
    const collapsed = saved === null ? window.matchMedia("(max-width: 767px)").matches : saved === "1";
    setWheelCollapsed(collapsed, { remember: false });
  }

  // ---------------------------------------------------------------- wiring
  function renderAll() {
    ensureWheel()?.setItems(state.filtered, state.index);
    renderZone();
    renderSpecs();
    renderShelf();
  }

  function bind() {
    $("material-row")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-material]");
      if (!b) return;
      (state.part ? setPartMaterial(b.dataset.material) : setMaterial(b.dataset.material)).catch((err) => message(err.message, { error: true }));
    });
    document.querySelectorAll(".preview-zone-btn").forEach((b) => b.addEventListener("click", () => setZone(b.dataset.zone)));
    $("preview-zone-reset")?.addEventListener("click", () => {
      currentLook().logoId = null;
      setZone("body");
      renderShelf();
      applyLook();
    });
    $("wheel-up")?.addEventListener("click", () => pick(state.index - 1));
    $("wheel-down")?.addEventListener("click", () => pick(state.index + 1));
    let t = 0;
    $("finish-search")?.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(applyBrowse, 120);
    });
    for (const id of ["finish-sort", "finish-filter-color", "finish-filter-style", "finish-filter-process"]) $(id)?.addEventListener("change", applyBrowse);
    document.querySelectorAll(".preview-view-btn").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
    bindWheelToggle();
    $("snapshot-to-request")?.addEventListener("click", (e) => snapshotToRequest(e.currentTarget));
    $("add-to-folder")?.addEventListener("click", (e) => addToFolder(e.currentTarget));
    $("create-render-request")?.addEventListener("click", createRequest);
    document.addEventListener("lumina-theme-change", () => state.view === "2d" && update2d());
    if (target) {
      const btn = $("snapshot-to-request");
      if (btn) btn.textContent = `Add snapshot to ${target.itemName || "the item"}`;
      message(`Frame the view, then "Add snapshot" sends it to ${target.itemName || "the item"}.`, { sticky: true });
    }
  }

  /**
   * Open on a look from the URL: ?material=&finish= (slug or id), or ?body=&logo=&graphic= (ids,
   * from the request form).
   */
  async function start(params = new URLSearchParams(location.search)) {
    bind();
    const wanted = params.get("material");
    for (const m of MATERIALS) if (m.slug !== wanted) await loadMaterial(m.slug);
    await loadMaterial(MATERIALS.some((m) => m.slug === wanted) ? wanted : "stainless_steel");
    const look = currentLook();
    const want = params.get("body") ?? params.get("finish");
    const finish = state.finishes.find((f) => f.id === want || f.slug === want);
    if (finish) {
      look.bodyId = finish.id;
      const graphics = compatibleGraphics(finish);
      const g = params.get("graphic");
      look.graphicId = graphics.some((x) => x.id === g) ? g : (graphics[0]?.id ?? null);
      const logo = state.finishes.find((f) => f.id === params.get("logo"));
      if (logo) look.logoId = logo.id;
      syncWheel();
      renderAll();
      await applyLook();
    }
    if (params.get("view") === "2d") await setView("2d");
  }

  /**
   * The selection (viewport or outliner) is the edit target. A hero product, its Body (or handle)
   * or its Logo: that product's look, on the matching zone. Any other part, or an imported model:
   * that object on its own. Nothing selected: back to the current hero product's look.
   */
  function onSelect(obj) {
    const fail = (err) => message(err.message, { error: true });
    if (!obj) {
      if (state.part) loadMaterial(state.hero).catch(fail);
      return;
    }
    const model = modelOf(obj);
    const slug = model?.userData.studioModel?.builtIn;
    const zone = obj.isMesh ? obj.userData.zone : null;
    if (slug && (obj === model || zone === "body" || zone === "graphic")) {
      const wanted = zone === "graphic" ? "logo" : zone === "body" ? "body" : null;
      if (state.part || slug !== state.hero) {
        loadMaterial(slug)
          .then(() => wanted === "logo" && state.hero === slug && !state.part && setZone("logo"))
          .catch(fail);
      } else if (wanted) {
        setZone(wanted);
        wheel?.setIndex(state.index);
      }
      return;
    }
    editPart(obj).catch(fail);
  }

  /** Refresh the wheel layout after the viewport is resized. */
  function relayout() {
    wheel?.setIndex(state.index);
  }

  return {
    start,
    setMaterial,
    onSelect,
    relayout,
    setView,
    toggleWheel: () => setWheelCollapsed(!wheelCollapsed()),
    snapshotToRequest,
    /** The hero product whose look is shown. */
    get material() {
      return state.hero;
    },
    get view() {
      return state.view;
    },
    pickNext: (d) => pick(state.index + d),
  };
}

