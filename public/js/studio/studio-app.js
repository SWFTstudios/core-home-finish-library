/**
 * Studio page (/studio/): wires the viewport (studio-engine.js), model import (studio-import.js)
 * and catalog finishes (studio-finishes.js) to a Blender-style interface: header menus and tools,
 * outliner, properties editor (Render, Camera, World, Object, Material) and status bar.
 * Spec: docs/16-studio.md.
 */
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { createStudio, HDRIS, TONE_MAPPINGS } from "./studio-engine.js";
import { timeLeft } from "./studio-render-budget.js";
import { applyImportSettings, filesFromDrop, importLibraryModel, importLocalFiles, UNITS } from "./studio-import.js";
import {
  STUDIO_MATERIALS,
  SURFACE_FIELDS,
  applyFinish,
  applyStudioMaterial,
  findByPath,
  loadCatalog,
  meshesOf,
  modelOf,
  objectPath,
  partState,
  primaryMaterial,
  resetMaterial,
  restorePart,
  setProjection,
  setSurface,
} from "./studio-finishes.js";
import { buildProduct } from "../product-models-3d.js";
import { createLookController } from "./studio-look.js";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MATERIAL_LABELS = { stainless_steel: "S. Steel", ceramic: "Ceramic", glass: "Glass", plastic: "Plastic" };
/** Surface fields that only mean something on see-through materials. */
const GLASS_ONLY = new Set(["thickness", "attenuationDistance", "dispersion"]);
const mb = (bytes) => `${(bytes / 1048576).toFixed(bytes > 10 * 1048576 ? 0 : 1)} MB`;

const state = {
  tab: "product",
  render: { toneMapping: "neutral", exposure: 0, samples: 512, bounces: 8, transmissiveBounces: 10 },
  finishMaterial: "stainless_steel",
  finishQuery: "",
  expanded: new Set(),
  filter: "",
  busy: 0,
};

const viewportEl = $("#studio-viewport");
const panel = $("#studio-panel");
const tree = $("#studio-tree");

// ------------------------------------------------------------------ status
let messageTimer = null;
function message(text, { error = false, sticky = false } = {}) {
  const el = $("#studio-message");
  el.textContent = text;
  el.classList.toggle("is-error", error);
  clearTimeout(messageTimer);
  if (!sticky) messageTimer = setTimeout(() => (el.textContent = ""), error ? 9000 : 4500);
}

async function busy(label, fn) {
  const chip = $("#studio-busy");
  state.busy++;
  chip.hidden = false;
  chip.textContent = label;
  try {
    return await fn();
  } finally {
    state.busy--;
    if (!state.busy) chip.hidden = true;
  }
}

function updateStats() {
  const s = studio.stats();
  const text = `Objects ${s.objects.toLocaleString()} · Verts ${s.vertices.toLocaleString()} · Tris ${s.triangles.toLocaleString()}`;
  // Only touch the page when the numbers change: this runs on a timer.
  if ($("#studio-stats").textContent !== text) $("#studio-stats").textContent = text;
  $("#studio-empty").hidden = studio.root.children.length > 0;
}

// ------------------------------------------------------------------ viewport
/** The look controller (studio-look.js), made once the viewport exists. */
let look = null;
const studio = createStudio(viewportEl, {
  onSelect: (obj) => {
    look?.onSelect(obj);
    renderTree();
    renderPanel();
  },
  onSamples: (n, max) => {
    const chip = $("#studio-samples");
    chip.hidden = n < 0;
    if (n >= 0) chip.textContent = n >= max ? `Path tracing · ${max} samples · done` : `Path tracing · sample ${n} / ${max}`;
  },
  onGpu: (state) => {
    // The browser resets WebGL when the GPU stops responding or runs out of memory. The Studio
    // rebuilds its GPU state when the context comes back, so this is a pause, not a crash.
    if (state === "lost") message("The graphics card stopped responding. Recovering the viewport…", { sticky: true });
    else if (state === "restored") message("Viewport recovered. Your scene is unchanged.");
    else message("The graphics card has not come back. Save your work, then reload the page.", { error: true, sticky: true });
  },
  onChange: (kind) => {
    if (kind === "add" || kind === "remove") {
      renderTree();
      updateStats();
    }
    if (kind === "transform" && studio.selected) {
      studio.selected.userData.studioMoved = true;
      if (state.tab === "object") renderPanel();
    }
  },
});
window.__studio = studio; // handy for QA from the console

// ------------------------------------------------------------------ outliner
const ICON = {
  collection: '<svg viewBox="0 0 24 24"><rect x="4" y="6" width="16" height="13" rx="1.5"/><path d="M4 10h16"/></svg>',
  model: '<svg viewBox="0 0 24 24"><path d="M12 3.5 20 8v8l-8 4.5L4 16V8z"/><path d="M4 8l8 4.5L20 8M12 12.5v8"/></svg>',
  group: '<svg viewBox="0 0 24 24"><path d="M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z"/></svg>',
  mesh: '<svg viewBox="0 0 24 24"><path d="M12 4 20 18H4z"/><path d="M12 4v14M4 18l8-6 8 6"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.8"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" opacity=".35"/><path d="M4 20 20 4"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  finish: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/></svg>',
};

function iconFor(obj) {
  if (obj.parent?.userData.studioCollection) return ICON.model;
  if (obj.isMesh) return ICON.mesh;
  return ICON.group;
}

/** The objects the outliner lists under a node (wrapper groups made by the importer are skipped). */
function childrenOf(obj) {
  return obj.children.flatMap((c) => (c.name === "__import" ? childrenOf(c) : c.userData.studioHelper ? [] : [c]));
}

function matchesFilter(obj, q) {
  if (!q) return true;
  if ((obj.name || "").toLowerCase().includes(q)) return true;
  return childrenOf(obj).some((c) => matchesFilter(c, q));
}

const treeIndex = new Map();
function renderTree() {
  treeIndex.clear();
  const q = state.filter.trim().toLowerCase();
  const sel = studio.selected;
  // Keep the selected object's ancestors open so it is visible.
  for (let p = sel?.parent; p && p !== studio.root; p = p.parent) state.expanded.add(p.uuid);
  let id = 0;
  const row = (obj, depth) => {
    if (!matchesFilter(obj, q)) return "";
    const kids = childrenOf(obj);
    const open = state.expanded.has(obj.uuid) || Boolean(q);
    const key = `n${id++}`;
    treeIndex.set(key, obj);
    const finish = obj.userData.studio?.finish;
    const meshes = obj.isMesh ? 1 : 0;
    const label = esc(obj.name || (meshes ? "Mesh" : "Object"));
    const hidden = !obj.visible;
    return `<li role="treeitem" aria-selected="${obj === sel}" aria-expanded="${kids.length ? open : ""}" data-key="${key}" class="studio-tree-row${obj === sel ? " is-selected" : ""}${hidden ? " is-hidden" : ""}" style="--depth:${depth}">
      <button type="button" class="studio-tree-twist" data-twist="${key}" ${kids.length ? "" : "disabled"} aria-label="${open ? "Collapse" : "Expand"}">${kids.length ? ICON.chevron : ""}</button>
      <span class="studio-tree-icon">${iconFor(obj)}</span>
      <span class="studio-tree-name" title="${label}">${label}</span>
      ${finish ? `<span class="studio-tree-finish" title="Finish: ${esc(finish.name)}">${ICON.finish}${esc(finish.name)}</span>` : ""}
      <button type="button" class="studio-tree-eye" data-eye="${key}" aria-label="${hidden ? "Show" : "Hide"} ${label}" aria-pressed="${!hidden}">${hidden ? ICON.eyeOff : ICON.eye}</button>
    </li>${open ? kids.map((k) => row(k, depth + 1)).join("") : ""}`;
  };
  const models = studio.root.children;
  tree.innerHTML = `<li role="treeitem" class="studio-tree-row studio-tree-row--collection" style="--depth:0" aria-expanded="true">
      <span class="studio-tree-twist"></span><span class="studio-tree-icon">${ICON.collection}</span><span class="studio-tree-name">Scene Collection</span>
    </li>${models.map((m) => row(m, 1)).join("")}${models.length ? "" : '<li class="studio-tree-empty">Nothing here yet. Open a model or add a Core Home product.</li>'}`;
}

tree.addEventListener("click", (e) => {
  const twist = e.target.closest("[data-twist]");
  if (twist) {
    const obj = treeIndex.get(twist.dataset.twist);
    if (state.expanded.has(obj.uuid)) state.expanded.delete(obj.uuid);
    else state.expanded.add(obj.uuid);
    renderTree();
    return;
  }
  const eye = e.target.closest("[data-eye]");
  if (eye) {
    const obj = treeIndex.get(eye.dataset.eye);
    obj.visible = !obj.visible;
    studio.sceneChanged("visibility");
    renderTree();
    return;
  }
  const rowEl = e.target.closest("[data-key]");
  if (rowEl) studio.select(treeIndex.get(rowEl.dataset.key));
});
tree.addEventListener("dblclick", (e) => {
  const rowEl = e.target.closest("[data-key]");
  if (rowEl) studio.frameSelected();
});
$("#outliner-filter").addEventListener("input", (e) => {
  state.filter = e.target.value;
  renderTree();
});

// ------------------------------------------------------------------ properties: helpers
function slider({ id, label, value, min, max, step, unit = "" }) {
  return `<label class="studio-field studio-field--slider"><span>${esc(label)}</span>
    <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}" />
    <output for="${id}">${fmt(value, step)}${unit}</output></label>`;
}
const fmt = (v, step = 0.01) => {
  const n = Number(v);
  const dp = String(step).includes(".") ? String(step).split(".")[1].length : 0;
  return Number.isFinite(n) ? n.toFixed(Math.min(dp, 3)) : v;
};
function section(title, body, { open = true } = {}) {
  return `<details class="studio-section" ${open ? "open" : ""}><summary>${esc(title)}</summary><div class="studio-section-body">${body}</div></details>`;
}
function select(id, label, options, value) {
  return `<label class="studio-field"><span>${esc(label)}</span><select class="studio-input" id="${id}">${options
    .map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? "selected" : ""}>${esc(l)}</option>`)
    .join("")}</select></label>`;
}
function check(id, label, checked) {
  return `<label class="studio-field studio-field--check"><input type="checkbox" id="${id}" ${checked ? "checked" : ""} /><span>${esc(label)}</span></label>`;
}
function bindRange(id, fn) {
  const input = $(`#${id}`, panel);
  if (!input) return;
  const out = input.nextElementSibling;
  input.addEventListener("input", () => {
    if (out) out.textContent = `${fmt(input.value, input.step)}${out.textContent.replace(/^[-\d.]+/, "")}`;
    fn(Number(input.value));
  });
}

// ------------------------------------------------------------------ properties: tabs
function renderPanel() {
  $$(".studio-tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === state.tab)));
  // The Finish (look) tab is a fixed panel; the others are drawn fresh each time.
  const product = state.tab === "product";
  $("#product-panel").hidden = !product;
  panel.hidden = product;
  if (product) return;
  const fn = { render: renderRenderTab, camera: renderCameraTab, world: renderWorldTab, object: renderObjectTab, material: renderMaterialTab }[state.tab];
  fn();
}
$$(".studio-tab").forEach((t) =>
  t.addEventListener("click", () => {
    state.tab = t.dataset.tab;
    renderPanel();
  }),
);

function renderRenderTab() {
  const r = state.render;
  panel.innerHTML = `<h3 class="studio-panel-title">Render</h3>
    ${section(
      "Sampling",
      `<p class="studio-note">Material Preview draws in real time. <strong>Rendered</strong> path-traces the scene, so reflections, glass and shadows behave like the real product; it gets cleaner with every sample.</p>
      ${slider({ id: "r-samples", label: "Viewport samples", value: r.samples, min: 16, max: 2048, step: 16 })}`,
    )}
    ${section(
      "Light paths",
      `${slider({ id: "r-bounces", label: "Bounces", value: r.bounces, min: 2, max: 16, step: 1 })}
      ${slider({ id: "r-trans", label: "Transmission bounces", value: r.transmissiveBounces, min: 2, max: 20, step: 1 })}`,
    )}
    ${section(
      "Color management",
      `${select("r-tone", "View transform", Object.entries(TONE_MAPPINGS).map(([k, v]) => [k, v.label]), r.toneMapping)}
      ${slider({ id: "r-exposure", label: "Exposure", value: r.exposure, min: -3, max: 3, step: 0.05, unit: " EV" })}
      <p class="studio-note">Khronos PBR Neutral keeps each finish's base colour true (made for product photography). AgX matches Blender; ACES is the old configurator look.</p>`,
    )}
    ${section("Output", `<button type="button" class="studio-btn studio-btn--primary studio-btn--block" data-action="render">Render image… <kbd>F12</kbd></button>`)}`;
  bindRange("r-samples", (v) => studio.setRenderSettings({ samples: (r.samples = v) }));
  bindRange("r-bounces", (v) => studio.setRenderSettings({ bounces: (r.bounces = v) }));
  bindRange("r-trans", (v) => studio.setRenderSettings({ transmissiveBounces: (r.transmissiveBounces = v) }));
  bindRange("r-exposure", (v) => studio.setRenderSettings({ exposure: (r.exposure = v) }));
  $("#r-tone", panel).addEventListener("change", (e) => studio.setRenderSettings({ toneMapping: (r.toneMapping = e.target.value) }));
}

function renderCameraTab() {
  const v = studio.viewState();
  panel.innerHTML = `<h3 class="studio-panel-title">Camera</h3>
    ${section(
      "Lens",
      `${slider({ id: "c-focal", label: "Focal length", value: v.focalLength, min: 18, max: 200, step: 1, unit: " mm" })}
      <p class="studio-note">35 mm full-frame equivalent. Product photography usually sits at 50–100 mm; longer lenses flatten the shape less.</p>
      <div class="studio-chips">${[35, 50, 65, 85, 100, 135].map((f) => `<button type="button" class="studio-btn studio-btn--chip" data-focal="${f}">${f} mm</button>`).join("")}</div>`,
    )}
    ${section(
      "Depth of field",
      `${check("c-dof", "Depth of field (Rendered mode)", v.dof)}
      ${slider({ id: "c-fstop", label: "F-stop", value: v.fStop, min: 1.2, max: 22, step: 0.1, unit: "" })}
      <p class="studio-note">Focus follows the point the view orbits around (double-click a part to focus on it).</p>`,
    )}
    ${section(
      "View",
      `<div class="studio-chips">${[
        ["front", "Front"],
        ["back", "Back"],
        ["right", "Right"],
        ["left", "Left"],
        ["top", "Top"],
        ["home", "Three-quarter"],
      ]
        .map(([k, l]) => `<button type="button" class="studio-btn studio-btn--chip" data-view="${k}">${l}</button>`)
        .join("")}</div>`,
    )}`;
  bindRange("c-focal", (f) => studio.setCamera({ focalLength: f }));
  bindRange("c-fstop", (f) => studio.setCamera({ fStop: f }));
  $("#c-dof", panel).addEventListener("change", (e) => studio.setCamera({ dof: e.target.checked }));
  $$("[data-focal]", panel).forEach((b) =>
    b.addEventListener("click", () => {
      studio.setCamera({ focalLength: Number(b.dataset.focal) });
      studio.frameAll();
      renderCameraTab();
    }),
  );
}

function renderWorldTab() {
  const w = studio.world;
  const isCustom = !HDRIS.some((h) => h.id === w.hdri);
  panel.innerHTML = `<h3 class="studio-panel-title">World</h3>
    ${section(
      "Lighting (HDRI)",
      `<div class="studio-hdris" role="radiogroup" aria-label="Environment">${HDRIS.map(
        (h) => `<button type="button" class="studio-hdri" role="radio" aria-checked="${w.hdri === h.id}" data-hdri="${h.id}" title="${esc(h.label)}">
          ${h.id === "room" ? '<span class="studio-hdri-thumb studio-hdri-thumb--room"></span>' : `<img class="studio-hdri-thumb" src="/assets/hdri/${h.id}.webp" alt="" loading="lazy" />`}
          <span>${esc(h.label)}</span></button>`,
      ).join("")}
        <button type="button" class="studio-hdri" role="radio" aria-checked="${isCustom}" data-action="hdri-upload" title="Use your own .hdr or .exr (e.g. the Visualize project's)">
          <span class="studio-hdri-thumb studio-hdri-thumb--upload">+</span><span>${isCustom ? "Your HDRI" : "Upload .hdr / .exr"}</span></button>
      </div>
      ${slider({ id: "w-strength", label: "Strength", value: w.strength, min: 0, max: 4, step: 0.05 })}
      ${slider({ id: "w-rotation", label: "Rotation", value: w.rotation, min: -180, max: 180, step: 1, unit: "°" })}`,
    )}
    ${section(
      "Background",
      `${select(
        "w-bg",
        "Show",
        [
          ["hdri", "HDRI, blurred (Blender's Material Preview)"],
          ["gradient", "Grey gradient (Blender's Solid)"],
          ["color", "Plain colour"],
          ["transparent", "Transparent (PNG cut-out)"],
        ],
        w.background,
      )}
      ${w.background === "hdri" ? slider({ id: "w-blur", label: "Blur", value: w.blur, min: 0, max: 1, step: 0.01 }) : ""}
      ${w.background === "color" ? `<label class="studio-field"><span>Colour</span><input type="color" class="studio-input" id="w-color" value="${w.color}" /></label>` : ""}
      ${
        w.background === "gradient"
          ? `<label class="studio-field"><span>Top</span><input type="color" class="studio-input" id="w-top" value="${w.gradientTop}" /></label>
             <label class="studio-field"><span>Bottom</span><input type="color" class="studio-input" id="w-bottom" value="${w.gradientBottom}" /></label>`
          : ""
      }`,
    )}
    ${section(
      "Floor",
      `${check("w-floor", "Floor and contact shadow", w.floor)}
      <label class="studio-field"><span>Floor colour (Rendered)</span><input type="color" class="studio-input" id="w-floor-color" value="${w.floorColor}" /></label>`,
    )}`;
  $$("[data-hdri]", panel).forEach((b) =>
    b.addEventListener("click", () =>
      busy("Loading lighting…", () => studio.setWorld({ hdri: b.dataset.hdri })).then(renderWorldTab, (err) => message(err.message, { error: true })),
    ),
  );
  bindRange("w-strength", (v) => studio.setWorld({ strength: v }));
  bindRange("w-rotation", (v) => studio.setWorld({ rotation: v }));
  bindRange("w-blur", (v) => studio.setWorld({ blur: v }));
  $("#w-bg", panel).addEventListener("change", (e) => studio.setWorld({ background: e.target.value }).then(renderWorldTab));
  $("#w-color", panel)?.addEventListener("input", (e) => studio.setWorld({ color: e.target.value }));
  $("#w-top", panel)?.addEventListener("input", (e) => studio.setWorld({ gradientTop: e.target.value }));
  $("#w-bottom", panel)?.addEventListener("input", (e) => studio.setWorld({ gradientBottom: e.target.value }));
  $("#w-floor", panel).addEventListener("change", (e) => studio.setWorld({ floor: e.target.checked }));
  $("#w-floor-color", panel).addEventListener("input", (e) => studio.setWorld({ floorColor: e.target.value }));
}

function renderObjectTab() {
  const obj = studio.selected;
  if (!obj) {
    panel.innerHTML = `<h3 class="studio-panel-title">Object</h3><p class="studio-note">Select an object in the viewport or the outliner.</p>`;
    return;
  }
  const model = modelOf(obj);
  const settings = obj === model ? obj.userData.studioModel : null;
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(100); // scene units → mm
  const vec = (id, v, step = 0.01) =>
    `<div class="studio-vec" id="${id}">${["X", "Y", "Z"].map((a, i) => `<label><span>${a}</span><input class="studio-input" type="number" step="${step}" data-i="${i}" value="${+v[i].toFixed(3)}" /></label>`).join("")}</div>`;
  const deg = [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((r) => THREE.MathUtils.radToDeg(r));
  panel.innerHTML = `<h3 class="studio-panel-title">Object</h3>
    <label class="studio-field"><span>Name</span><input class="studio-input" id="o-name" value="${esc(obj.name)}" /></label>
    ${section(
      "Transform",
      `<p class="studio-field-label">Location</p>${vec("o-pos", obj.position.toArray())}
       <p class="studio-field-label">Rotation (°)</p>${vec("o-rot", deg, 1)}
       <p class="studio-field-label">Scale</p>${vec("o-scale", obj.scale.toArray())}
       <p class="studio-note">Dimensions: ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} mm (W × H × D)</p>`,
    )}
    ${
      settings && settings.units
        ? section(
            "Import",
            `${select("o-units", "File units", Object.entries(UNITS).map(([k, u]) => [k, u.label]), settings.units)}
             ${select("o-up", "Up axis", [["y", "Y up (glTF, SOLIDWORKS)"], ["z", "Z up (CAD, STL, Blender)"]], settings.upAxis)}
             <p class="studio-note">If the product is the wrong size or lying down, change these. Format: ${esc(settings.format?.toUpperCase() ?? "")}.</p>`,
          )
        : ""
    }
    ${section(
      "Visibility",
      `${check("o-visible", "Show in viewport and renders", obj.visible)}
       <button type="button" class="studio-btn studio-btn--danger" id="o-delete">Delete ${obj === model ? "model" : "object"}</button>`,
    )}`;
  $("#o-name", panel).addEventListener("change", (e) => {
    obj.name = e.target.value.trim() || obj.name;
    renderTree();
  });
  const bindVec = (id, apply) =>
    $(`#${id}`, panel).addEventListener("change", (e) => {
      const i = Number(e.target.dataset.i);
      apply(i, Number(e.target.value));
      obj.userData.studioMoved = true;
      studio.sceneChanged("transform");
      renderObjectTab();
    });
  bindVec("o-pos", (i, v) => obj.position.setComponent(i, v));
  bindVec("o-rot", (i, v) => (obj.rotation[["x", "y", "z"][i]] = THREE.MathUtils.degToRad(v)));
  bindVec("o-scale", (i, v) => obj.scale.setComponent(i, v || 1));
  const reimport = () => {
    applyImportSettings(obj);
    studio.sceneChanged("transform");
    studio.frameAll();
    renderObjectTab();
  };
  $("#o-units", panel)?.addEventListener("change", (e) => {
    settings.units = e.target.value;
    reimport();
  });
  $("#o-up", panel)?.addEventListener("change", (e) => {
    settings.upAxis = e.target.value;
    reimport();
  });
  $("#o-visible", panel).addEventListener("change", (e) => {
    obj.visible = e.target.checked;
    studio.sceneChanged("visibility");
    renderTree();
  });
  $("#o-delete", panel).addEventListener("click", () => deleteSelected());
}

// ------------------------------------------------------------------ material tab
async function renderMaterialTab() {
  const obj = studio.selected;
  if (!obj) {
    panel.innerHTML = `<h3 class="studio-panel-title">Material</h3><p class="studio-note">Select a part to give it a Core Home finish. Selecting a whole model finishes every part of it.</p>`;
    return;
  }
  const meshes = meshesOf(obj);
  const mesh = obj.isMesh ? obj : meshes[0];
  if (!mesh) {
    panel.innerHTML = `<h3 class="studio-panel-title">Material</h3><p class="studio-note">This object has no surfaces.</p>`;
    return;
  }
  const data = mesh.userData.studio;
  const finish = data?.finish;
  const mat = primaryMaterial(mesh);
  const many = meshes.length > 1;
  const isGlass = (mat?.transmission ?? 0) > 0;
  const slotBg = finish?.swatch ?? finish?.hexColor ?? "#" + (mat?.color?.getHexString?.() ?? "999999");
  const slotMeta = finish?.preset
    ? "Studio material · physically based glass"
    : finish
      ? `Core Home · ${esc(MATERIAL_LABELS[finish.materialSlug] ?? finish.materialSlug)}`
      : "From the model file";
  panel.innerHTML = `<h3 class="studio-panel-title">Material</h3>
    <div class="studio-slot">
      <span class="studio-slot-swatch" style="background:${esc(slotBg)}">${finish?.imageUrl ? `<img src="${esc(finish.imageUrl)}" alt="" />` : ""}</span>
      <div><p class="studio-slot-name">${esc(finish ? finish.name : mat?.name || "Model material")}</p>
      <p class="studio-slot-meta">${slotMeta}${many ? ` · applies to ${meshes.length} parts` : ""}</p></div>
    </div>
    ${section(
      "Glass",
      `<ul class="studio-finishes studio-finishes--presets">${STUDIO_MATERIALS.map(
        (m) => `<li><button type="button" class="studio-finish${finish?.preset === m.id ? " is-current" : ""}" data-preset="${m.id}" title="${esc(m.label)}">
          <span class="studio-finish-swatch" style="background:${m.swatch}"></span><span class="studio-finish-name">${esc(m.label)}</span></button></li>`,
      ).join("")}</ul>
      <p class="studio-note">Real glass: true refraction, reflection and absorption through the walls. Switch to <strong>Rendered</strong> to see it as it really looks.</p>`,
      { open: isGlass || Boolean(finish?.preset) },
    )}
    ${section(
      "Core Home finish",
      `<div class="studio-seg" role="tablist" aria-label="Catalog material" id="m-mats">${Object.entries(MATERIAL_LABELS)
        .map(([slug, label]) => `<button type="button" role="tab" aria-selected="${slug === state.finishMaterial}" data-mat="${slug}">${label}</button>`)
        .join("")}</div>
      <input type="search" class="studio-input" id="m-search" placeholder="Search finishes" value="${esc(state.finishQuery)}" aria-label="Search finishes" />
      <ul class="studio-finishes" id="m-finishes" aria-busy="true"><li class="studio-note">Loading finishes…</li></ul>`,
    )}
    ${
      finish || data?.projection === "wrap"
        ? section(
            "Mapping",
            `<div class="studio-seg" role="radiogroup" aria-label="Mapping" id="m-proj">
              <button type="button" role="radio" aria-checked="${data.projection === "wrap"}" data-proj="wrap">Wrap around</button>
              <button type="button" role="radio" aria-checked="${data.projection !== "wrap"}" data-proj="model">Model UVs</button></div>
             <p class="studio-note">Wrap around puts the finish photo around the product's upright axis, like the hero products. Use Model UVs when the model has its own UV layout.</p>`,
          )
        : ""
    }
    ${section(
      "Surface",
      [
        ...SURFACE_FIELDS.filter((f) => !GLASS_ONLY.has(f.key) || isGlass).map((f) => f),
        ...(isGlass ? [{ key: "attenuationColor", label: "Glass tint", type: "color" }] : []),
      ]
        .map((f) => {
          if (f.type === "color") {
            const c = mat?.[f.key];
            const hex = c?.isColor ? `#${c.getHexString()}` : "#cccccc";
            return `<label class="studio-field"><span>${f.label}${f.key === "color" && mat?.map ? " (tint)" : ""}</span><input type="color" class="studio-input" data-surface="${f.key}" value="${hex}" /></label>`;
          }
          const value = Number(mat?.[f.key] ?? (f.key === "ior" ? 1.5 : 0));
          return slider({ id: `s-${f.key}`, label: f.label, value, min: f.min, max: f.max, step: f.step });
        })
        .join(""),
      { open: Boolean(finish) || !many },
    )}
    <div class="studio-panel-actions">
      <button type="button" class="studio-btn" id="m-reset" ${finish || (data && Object.keys(data.overrides).length) ? "" : "disabled"}>Use model material</button>
    </div>`;

  $$("#m-mats [data-mat]", panel).forEach((b) =>
    b.addEventListener("click", () => {
      state.finishMaterial = b.dataset.mat;
      $$("#m-mats [data-mat]", panel).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
      fillFinishes(meshes);
    }),
  );
  $("#m-search", panel).addEventListener("input", (e) => {
    state.finishQuery = e.target.value;
    fillFinishes(meshes);
  });
  $$("#m-proj [data-proj]", panel).forEach((b) =>
    b.addEventListener("click", () => {
      for (const m of meshes) setProjection(m, b.dataset.proj);
      studio.materialsChanged();
      renderMaterialTab();
    }),
  );
  $$("[data-preset]", panel).forEach((b) =>
    b.addEventListener("click", () => {
      for (const m of meshes) applyStudioMaterial(m, b.dataset.preset);
      studio.materialsChanged();
      renderTree();
      renderMaterialTab();
      message(`${STUDIO_MATERIALS.find((x) => x.id === b.dataset.preset).label} on ${meshes.length > 1 ? `${meshes.length} parts` : meshes[0].name}`);
    }),
  );
  $$("[data-surface]", panel).forEach((input) =>
    input.addEventListener("input", () => {
      for (const m of meshes) setSurface(m, input.dataset.surface, input.value);
      studio.materialsChanged();
    }),
  );
  for (const f of SURFACE_FIELDS) {
    bindRange(`s-${f.key}`, (v) => {
      for (const m of meshes) setSurface(m, f.key, v);
      studio.materialsChanged();
    });
  }
  $("#m-reset", panel).addEventListener("click", () => {
    for (const m of meshes) resetMaterial(m);
    studio.materialsChanged();
    renderTree();
    renderMaterialTab();
  });
  fillFinishes(meshes);
}

let finishToken = 0;
async function fillFinishes(meshes) {
  const list = $("#m-finishes", panel);
  if (!list) return;
  const token = ++finishToken;
  let catalog;
  try {
    catalog = await loadCatalog(state.finishMaterial);
  } catch (err) {
    list.innerHTML = `<li class="studio-note is-error">Couldn't load finishes (${esc(err.message)}).</li>`;
    return;
  }
  if (token !== finishToken || !list.isConnected) return;
  const q = state.finishQuery.trim().toLowerCase();
  const current = meshes[0]?.userData.studio?.finish?.id;
  const finishes = (catalog.finishes ?? []).filter(
    (f) => !q || [f.name, f.category, f.finishProcess].some((s) => (s ?? "").toLowerCase().includes(q)),
  );
  list.removeAttribute("aria-busy");
  list.innerHTML = finishes.length
    ? finishes
        .map(
          (f) => `<li><button type="button" class="studio-finish${f.id === current ? " is-current" : ""}" data-finish="${esc(f.id)}" title="${esc(f.name)}${f.finishProcess ? ` · ${esc(f.finishProcess)}` : ""}">
            <span class="studio-finish-swatch" style="background:${esc(f.hexColor || "#888")}">${f.imageUrl ? `<img src="${esc(f.imageUrl)}" alt="" loading="lazy" />` : ""}</span>
            <span class="studio-finish-name">${esc(f.name)}</span></button></li>`,
        )
        .join("")
    : `<li class="studio-note">No finishes match.</li>`;
  $$("[data-finish]", list).forEach((b) =>
    b.addEventListener("click", async () => {
      const finish = catalog.finishes.find((f) => f.id === b.dataset.finish);
      await busy(`Applying ${finish.name}…`, async () => {
        await Promise.all(meshes.map((m) => applyFinish(m, finish, state.finishMaterial)));
      }).catch((err) => message(`Couldn't apply ${finish.name}: ${err.message}`, { error: true }));
      studio.materialsChanged();
      renderTree();
      renderMaterialTab();
      message(`${finish.name} on ${meshes.length > 1 ? `${meshes.length} parts` : meshes[0].name}`);
    }),
  );
}

// ------------------------------------------------------------------ add / open / delete
/**
 * Add a Core Home hero product (no finish yet: its look, studio-look.js, puts one on). Body and
 * handle take the body finish (zone "body"); the logo badge is the "Logo" part (zone "graphic"),
 * shown when a graphic application is picked; lid, straw and liner keep their own materials.
 */
function addProduct(slug) {
  const product = buildProduct(slug);
  const group = product.group;
  group.name = product.label || "Product";
  group.userData.studioModel = { builtIn: slug, aspect: product.circumference / Math.max(product.height, 1e-3) };
  group.traverse((o) => {
    if (o.isMesh) o.name = o.name ? o.name[0].toUpperCase() + o.name.slice(1) : "Part";
  });
  product.zones.body.forEach((m) => (m.userData.zone = "body"));
  product.zones.graphic.forEach((m) => {
    m.userData.zone = "graphic";
    m.name = "Logo";
  });
  studio.addObject(group, { selectIt: false });
  return group;
}

/** The hero product for a material: the one in the scene, or a new one. */
async function ensureProduct(slug) {
  return studio.root.children.find((m) => m.userData.studioModel?.builtIn === slug) ?? addProduct(slug);
}

async function openLocal(files) {
  if (!files?.length) return;
  await busy("Opening model…", async () => {
    const { model, warnings } = await importLocalFiles(files, { renderer: studio.renderer });
    studio.addObject(model);
    state.expanded.add(model.uuid);
    renderTree();
    const s = model.userData.studioModel;
    message(
      `${model.name} opened (${s.format.toUpperCase()}, ${UNITS[s.units].label.toLowerCase()})${warnings.length ? ` · ${warnings.join(", ")}` : ""}`,
      { error: warnings.length > 0 },
    );
    document.title = `${model.name} | Studio`;
    $("#studio-title").textContent = model.name;
  }).catch((err) => {
    console.error(err);
    message(`Couldn't open that file: ${err.message}`, { error: true, sticky: true });
  });
}

function deleteSelected() {
  const obj = studio.selected;
  if (!obj) return;
  studio.removeObject(obj);
  renderPanel();
}

// ------------------------------------------------------------------ library
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: "same-origin", ...opts });
  const body = res.headers.get("Content-Type")?.includes("json") ? await res.json() : null;
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body;
}

async function openLibrary() {
  const dialog = $("#library-dialog");
  const list = $("#library-list");
  list.innerHTML = '<li class="studio-note">Loading…</li>';
  dialog.showModal();
  try {
    const { models } = await api("/api/models");
    list.innerHTML = models.length
      ? models
          .map(
            (m) => `<li class="studio-library-item">
              <button type="button" class="studio-library-open" data-open="${esc(m.id)}">
                <span class="studio-library-thumb">${m.thumb_url ? `<img src="${esc(m.thumb_url)}" alt="" loading="lazy" />` : esc(m.format.toUpperCase())}</span>
                <span class="studio-library-name">${esc(m.name)}</span>
                <span class="studio-library-meta">${esc(m.format.toUpperCase())} · ${mb(m.total_bytes)} · ${esc(m.created_by_name ?? "Someone")} · ${new Date(m.updated_at).toLocaleDateString()}</span>
              </button>
              ${m.can_edit ? `<button type="button" class="studio-icon-btn" data-delete="${esc(m.id)}" aria-label="Delete ${esc(m.name)}" title="Delete">×</button>` : ""}
            </li>`,
          )
          .join("")
      : '<li class="studio-note">No saved models yet. Open one from your computer, finish it, then File › Save to library.</li>';
  } catch (err) {
    list.innerHTML = `<li class="studio-note is-error">${esc(err.message)}</li>`;
  }
}

$("#library-list").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-delete]");
  if (del) {
    if (!confirm("Delete this model from the library for everyone? This can't be undone.")) return;
    await api(`/api/models/${del.dataset.delete}`, { method: "DELETE" }).then(openLibrary, (err) => message(err.message, { error: true }));
    return;
  }
  const open = e.target.closest("[data-open]");
  if (!open) return;
  $("#library-dialog").close();
  await openLibraryModel(open.dataset.open);
});

async function openLibraryModel(id) {
  await busy("Opening model…", async () => {
    const { model: record } = await api(`/api/models/${id}`);
    const scene = record.scene ?? {};
    const { model } = await importLibraryModel(record, {
      renderer: studio.renderer,
      units: scene.model?.units,
      upAxis: scene.model?.upAxis,
    });
    model.userData.studioSource = { kind: "library", id: record.id, canEdit: record.can_edit };
    studio.addObject(model, { frame: false });
    await applyScene(model, scene);
    state.expanded.add(model.uuid);
    renderTree();
    renderPanel();
    document.title = `${record.name} | Studio`;
    $("#studio-title").textContent = record.name;
    const url = new URL(location.href);
    url.searchParams.set("model", record.id);
    history.replaceState(null, "", url);
    message(`${record.name} opened from the library`);
  }).catch((err) => message(`Couldn't open the model: ${err.message}`, { error: true, sticky: true }));
}

/** Studio state saved with a model: per-part finishes, lighting, render settings and camera. */
function sceneState(model) {
  const parts = {};
  model.traverse((o) => {
    if (o === model || o.name === "__import") return;
    const s = partState(o);
    if (s) parts[objectPath(o, model)] = s;
  });
  const w = studio.world;
  return {
    version: 1,
    model: { units: model.userData.studioModel?.units, upAxis: model.userData.studioModel?.upAxis },
    parts,
    world: HDRIS.some((h) => h.id === w.hdri) ? { ...w } : { ...w, hdri: "photo_studio_01" },
    render: { ...state.render },
    view: studio.viewState(),
  };
}

async function applyScene(model, scene) {
  if (scene.world) await studio.setWorld(scene.world);
  if (scene.render) {
    Object.assign(state.render, scene.render);
    studio.setRenderSettings(state.render);
  }
  const jobs = Object.entries(scene.parts ?? {}).map(([path, s]) => {
    const obj = findByPath(model, path);
    return obj ? restorePart(obj, s) : null;
  });
  await Promise.all(jobs);
  studio.materialsChanged();
  studio.sceneChanged("restore");
  // The saved lens comes back; the camera is re-framed, since the model may now sit elsewhere.
  if (scene.view) studio.setCamera({ focalLength: scene.view.focalLength, fStop: scene.view.fStop, dof: scene.view.dof });
  studio.frameAll();
}

/** The model to save: the selected one, or the only one in the scene. */
function modelToSave() {
  const sel = studio.selected ? modelOf(studio.selected) : null;
  if (sel) return sel;
  const models = studio.root.children;
  return models.length === 1 ? models[0] : null;
}

function openSaveDialog() {
  const model = modelToSave();
  if (!model) {
    message("Select the model to save first.", { error: true });
    return;
  }
  const source = model.userData.studioSource;
  if (!source) {
    message("Core Home hero products are built into the app; use Export GLB to share one as a file.", { error: true });
    return;
  }
  const dialog = $("#save-dialog");
  const form = $("#save-form");
  form.elements.name.value = model.name;
  const updating = source.kind === "library" && source.canEdit;
  $("#save-note").textContent = updating
    ? "Saves this model's finishes, lighting and camera in the library."
    : source.kind === "library"
      ? "Someone else saved this model, so this saves a copy that is yours."
      : `Uploads ${source.files.length} file${source.files.length > 1 ? "s" : ""} (${mb(source.files.reduce((n, f) => n + f.file.size, 0))}) with its finishes, lighting and camera, so the whole team can open it.`;
  form.dataset.model = model.uuid;
  dialog.showModal();
}

$("#save-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const model = studio.root.children.find((m) => m.uuid === form.dataset.model);
  if (!model) return;
  const name = form.elements.name.value.trim();
  $("#save-dialog").close();
  await busy("Saving to library…", async () => {
    const source = model.userData.studioSource;
    const scene = sceneState(model);
    const thumb = await studio.thumbnail(384);
    if (source.kind === "library" && source.canEdit) {
      await api(`/api/models/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, scene }),
      });
      if (thumb) await api(`/api/models/${source.id}/thumb`, { method: "PUT", body: thumb });
    } else {
      let files = source.files;
      if (source.kind === "library") {
        // A copy of someone else's model: fetch its files and upload them as a new model.
        const { model: record } = await api(`/api/models/${source.id}`);
        files = await Promise.all(
          record.files.map(async (f) => ({
            path: f.path,
            file: new File([await (await fetch(`${record.files_base}${f.path.split("/").map(encodeURIComponent).join("/")}`)).blob()], f.path.split("/").pop()),
          })),
        );
      }
      const body = new FormData();
      body.append("name", name);
      body.append("entry", source.entry ?? "");
      body.append("paths", JSON.stringify(files.map((f) => f.path)));
      for (const f of files) body.append("file", f.file, f.path.split("/").pop());
      body.append("scene", JSON.stringify(scene));
      if (thumb) body.append("thumb", thumb, "thumb.png");
      const { model: record } = await api("/api/models", { method: "POST", body });
      model.userData.studioSource = { kind: "library", id: record.id, canEdit: true };
      const url = new URL(location.href);
      url.searchParams.set("model", record.id);
      history.replaceState(null, "", url);
    }
    model.name = name;
    renderTree();
    message(`Saved “${name}” to the library`);
  }).catch((err) => message(`Couldn't save: ${err.message}`, { error: true, sticky: true }));
});
$$("#save-dialog [data-close]").forEach((b) => b.addEventListener("click", () => $("#save-dialog").close()));

// ------------------------------------------------------------------ export / render
function download(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function exportGlb() {
  const target = modelToSave() ?? studio.root;
  await busy("Exporting GLB…", async () => {
    const result = await new GLTFExporter().parseAsync(target, { binary: true, onlyVisible: true, maxTextureSize: 4096 });
    download(new Blob([result], { type: "model/gltf-binary" }), `${(target.name || "scene").replace(/[^\w.-]+/g, "_")}.glb`);
  }).catch((err) => message(`Export failed: ${err.message}`, { error: true }));
}

let renderAbort = null;
function openRenderDialog() {
  const dialog = $("#render-dialog");
  $("#render-progress").hidden = true;
  $("#render-cancel").hidden = true;
  $("#render-start").disabled = false;
  dialog.showModal();
}

$("#render-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const preset = form.elements.preset.value;
  let [width, height] =
    preset === "viewport"
      ? [Math.round(viewportEl.clientWidth * devicePixelRatio), Math.round(viewportEl.clientHeight * devicePixelRatio)]
      : preset.split("x").map(Number);
  const samples = Number(form.elements.samples.value);
  const progress = $("#render-progress");
  progress.hidden = false;
  progress.value = 0;
  $("#render-start").disabled = true;
  $("#render-cancel").hidden = false;
  $("#render-download").hidden = true;
  renderAbort = new AbortController();
  const started = performance.now();
  try {
    const eta = $("#render-eta");
    const out = await studio.renderImage({
      width,
      height,
      samples,
      signal: renderAbort.signal,
      onProgress: (p) => {
        progress.value = p;
        if (eta) eta.textContent = timeLeft(performance.now() - started, p);
      },
    });
    const { blob } = out;
    [width, height] = [out.width, out.height];
    if (out.clamped) message(`This graphics card renders up to ${Math.max(width, height)} px on a side, so the image was made at ${width} × ${height}.`);
    const url = URL.createObjectURL(blob);
    $("#render-preview").innerHTML = `<img src="${url}" alt="Rendered image" />`;
    const link = $("#render-download");
    link.href = url;
    const name = (modelToSave()?.name ?? "render").replace(/[^\w.-]+/g, "_");
    link.download = `${name}-${width}x${height}.png`;
    link.hidden = false;
    message(`Rendered ${width} × ${height} at ${samples} samples in ${((performance.now() - started) / 1000).toFixed(0)} s`);
  } catch (err) {
    if (err.name !== "AbortError") message(`Render failed: ${err.message}`, { error: true });
  } finally {
    progress.hidden = true;
    if ($("#render-eta")) $("#render-eta").textContent = "";
    $("#render-start").disabled = false;
    $("#render-cancel").hidden = true;
    renderAbort = null;
  }
});
$("#render-cancel").addEventListener("click", () => renderAbort?.abort());
$("#render-dialog").addEventListener("close", () => renderAbort?.abort());

// ------------------------------------------------------------------ header, menus, tools
function closeMenus(except) {
  $$(".studio-menu").forEach((m) => {
    if (m === except) return;
    $(".studio-menu-btn", m).setAttribute("aria-expanded", "false");
    $(".studio-menu-list", m).hidden = true;
  });
}
$$(".studio-menu").forEach((menu) => {
  const btn = $(".studio-menu-btn", menu);
  const list = $(".studio-menu-list", menu);
  btn.addEventListener("click", () => {
    const open = list.hidden;
    closeMenus(menu);
    list.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  });
  // Hovering across the menu bar switches menus once one is open, as in desktop apps.
  btn.addEventListener("pointerenter", () => {
    if ($$(".studio-menu-list").some((l) => !l.hidden) && list.hidden) btn.click();
  });
  list.addEventListener("click", (e) => {
    if (e.target.closest("button")) closeMenus();
  });
});
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".studio-menu")) closeMenus();
});

const ACTIONS = {
  open: () => $("#studio-file").click(),
  library: openLibrary,
  save: openSaveDialog,
  "export-glb": exportGlb,
  render: openRenderDialog,
  snapshot: async () => download(await studio.thumbnail(1600), "viewport.png"),
  new: () => {
    if (studio.root.children.length && !confirm("Clear the scene? Unsaved finishes will be lost.")) return;
    studio.clear();
    renderPanel();
    const url = new URL(location.href);
    url.search = "";
    history.replaceState(null, "", url);
  },
  "frame-all": () => studio.frameAll(),
  "frame-selected": () => studio.frameSelected(),
  "hdri-upload": () => $("#studio-hdri-file").click(),
};
document.addEventListener("click", (e) => {
  const actionEl = e.target.closest("[data-action]");
  if (actionEl && ACTIONS[actionEl.dataset.action]) {
    ACTIONS[actionEl.dataset.action]();
    return;
  }
  const viewEl = e.target.closest("[data-view]");
  if (viewEl) studio.setView(viewEl.dataset.view);
  const addEl = e.target.closest("[data-add-product]");
  if (addEl) look.setMaterial(addEl.dataset.addProduct).catch((err) => message(err.message, { error: true }));
});
$("#toggle-hud").addEventListener("change", (e) => viewportEl.classList.toggle("is-hud-hidden", !e.target.checked));
$$("[data-overlay]").forEach((input) => input.addEventListener("change", () => studio.setOverlays({ [input.dataset.overlay]: input.checked })));

function setShading(mode) {
  studio.setShading(mode);
  $$(".studio-shade").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.shading === mode)));
}
$$(".studio-shade").forEach((b) => b.addEventListener("click", () => setShading(b.dataset.shading)));

function setTool(tool) {
  studio.setTransformMode(tool);
  $$(".studio-tool").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.tool === tool)));
}
$$(".studio-tool").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));

$("#studio-file").addEventListener("change", (e) => {
  openLocal([...e.target.files]);
  e.target.value = "";
});
$("#studio-hdri-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  await busy("Loading HDRI…", () => studio.useEnvironmentFile(file))
    .then(() => {
      message(`Lighting: ${file.name}`);
      renderWorldTab();
    })
    .catch((err) => message(`Couldn't read that HDRI: ${err.message}`, { error: true }));
});

// Drag and drop: files or a whole glTF folder.
let dragDepth = 0;
viewportEl.addEventListener("dragenter", (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
  dragDepth++;
  $("#studio-drop").hidden = false;
});
viewportEl.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("#studio-drop").hidden = true;
});
viewportEl.addEventListener("dragover", (e) => e.preventDefault());
viewportEl.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("#studio-drop").hidden = true;
  const files = await filesFromDrop(e.dataTransfer);
  const hdri = files.find((f) => /\.(hdr|exr)$/i.test(f.name));
  if (hdri && files.length === 1) {
    await busy("Loading HDRI…", () => studio.useEnvironmentFile(hdri)).catch((err) => message(err.message, { error: true }));
    return;
  }
  openLocal(files);
});

// Resizable side panel.
const split = $("#studio-split");
const side = $("#studio-side");
split.addEventListener("pointerdown", (e) => {
  split.setPointerCapture(e.pointerId);
  const startX = e.clientX;
  const startW = side.getBoundingClientRect().width;
  const move = (ev) => side.style.setProperty("--side-width", `${Math.min(Math.max(startW + startX - ev.clientX, 260), 640)}px`);
  const up = () => {
    split.removeEventListener("pointermove", move);
    split.removeEventListener("pointerup", up);
  };
  split.addEventListener("pointermove", move);
  split.addEventListener("pointerup", up);
});

// Keyboard shortcuts (Blender's where they make sense in a browser).
const SHADING_ORDER = ["solid", "material", "rendered"];
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, select, textarea, dialog[open]")) return;
  const key = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && key.toLowerCase() === "o") {
    e.preventDefault();
    ACTIONS.open();
  } else if (mod && key.toLowerCase() === "s") {
    e.preventDefault();
    openSaveDialog();
  } else if (key === "F12") {
    e.preventDefault();
    openRenderDialog();
  } else if (mod) {
    if (e.code === "Numpad1" || key === "1") studio.setView("back");
    else if (e.code === "Numpad3" || key === "3") studio.setView("left");
    else return;
    e.preventDefault();
  } else if (key === "ArrowUp" || key === "ArrowLeft") look.pickNext(-1);
  else if (key === "ArrowDown" || key === "ArrowRight") look.pickNext(1);
  else if (key === "p" || key === "P") look.snapshotToRequest($("#snapshot-to-request"));
  else if (key === "Home") studio.frameAll();
  else if (key === "f" || key === "F" || e.code === "NumpadDecimal") studio.frameSelected();
  else if (key === "1") studio.setView("front");
  else if (key === "3") studio.setView("right");
  else if (key === "7") studio.setView("top");
  else if (key === "0") studio.setView("home");
  else if (key === "z" || key === "Z") setShading(SHADING_ORDER[(SHADING_ORDER.indexOf(studio.shading) + (e.shiftKey ? 2 : 1)) % 3]);
  else if (key === "g") setTool("translate");
  else if (key === "r") setTool("rotate");
  else if (key === "s") setTool("scale");
  else if (key === "w" || key === "Escape") setTool("select");
  else if (key === "Delete" || key === "x") deleteSelected();
  else if (key === "h" && !e.altKey && studio.selected) {
    studio.selected.visible = false;
    studio.select(null);
    studio.sceneChanged("visibility");
  } else if ((key === "h" || key === "˙") && e.altKey) {
    studio.root.traverse((o) => (o.visible = true));
    studio.sceneChanged("visibility");
    renderTree();
  } else return;
  e.preventDefault();
});

// ------------------------------------------------------------------ start
/** The finish wheel, Body / Logo, graphic shelf, finish details, 2D, snapshots, folders, requests. */
look = createLookController({
  studio,
  ensureProduct,
  onChange: () => {
    renderTree();
    if (state.tab !== "product") renderPanel();
  },
  message,
});
window.__look = look; // handy for QA from the console

async function start() {
  renderTree();
  renderPanel();
  updateStats();
  await busy("Loading studio lighting…", () => studio.setWorld({})).catch((err) => message(err.message, { error: true }));
  const params = new URLSearchParams(location.search);
  if (params.get("model")) {
    await openLibraryModel(params.get("model"));
  } else {
    // The four hero products side by side, each in its own look; the one in the URL (or the
    // S. Steel tumbler) is the one being edited.
    await busy("Setting up the studio…", () => look.start(params)).catch((err) => message(err.message, { error: true }));
    const active = studio.root.children.find((m) => m.userData.studioModel?.builtIn === look.material);
    if (params.get("material") && active) {
      studio.select(active);
      studio.frameSelected();
    } else {
      studio.frameAll("front");
      if (active) studio.select(active);
    }
  }
  updateStats();
  setInterval(updateStats, 1500);
}
// ------------------------------------------------------------------ Studio Academy
/** The hooks the academy (studio-academy.js, loaded on first use) needs to set up and watch the Studio. */
const academyContext = {
  studio,
  state,
  setTab: (tab) => {
    state.tab = tab;
    renderPanel();
  },
  setShading,
  setTool,
  setRender: (patch) => {
    Object.assign(state.render, patch);
    studio.setRenderSettings(patch);
  },
  rerender: renderPanel,
};
let academyModule = null;
async function openAcademy(lessonId) {
  try {
    academyModule ??= await import("./studio-academy.js");
    academyModule.openAcademy(academyContext, lessonId);
  } catch (err) {
    message(`The Academy couldn't open: ${err.message}`, { error: true });
  }
}
$("#academy-open").addEventListener("click", () => openAcademy());

start().then(() => {
  const lesson = new URLSearchParams(location.search).get("academy");
  if (lesson) openAcademy(lesson === "1" ? undefined : lesson);
});
