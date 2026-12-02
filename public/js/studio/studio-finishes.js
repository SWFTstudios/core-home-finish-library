/**
 * Catalog finishes on any model in the Studio.
 *
 * A finish becomes the same physical material the configurator uses (finishRenderSpec →
 * createFinishMaterial: factory-photo colour maps, gradients, flakes, clearcoat, glass…). Imported
 * models have their own UVs, which rarely suit a photo strip made for the hero products, so a
 * finish can be wrapped around the product's upright axis instead ("Wrap around", the default for
 * finishes with a pattern), the same mapping the code-built products use (surfaceUV).
 *
 * Each mesh remembers its own material from the file, so "Model material" puts it back.
 */
import * as THREE from "three";
import { finishRenderSpec, renderDataFor } from "../finish-render-spec.js";
import { createFinishMaterial, disposeFinishMaterial } from "../finish-material-3d.js";
import { loadRenderData } from "../finish-render-data.js";

const catalogCache = new Map();

/** /api/catalog for one material (S. Steel, Ceramic, Glass, Plastic…), cached. */
export function loadCatalog(materialSlug) {
  if (!catalogCache.has(materialSlug)) {
    catalogCache.set(
      materialSlug,
      fetch(`/api/catalog?material=${encodeURIComponent(materialSlug)}`, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Catalog ${r.status}`))))
        .catch((err) => {
          catalogCache.delete(materialSlug);
          throw err;
        }),
    );
  }
  return catalogCache.get(materialSlug);
}

/** The model a mesh belongs to: the top-level object under the Scene Collection. */
export function modelOf(obj) {
  let node = obj;
  while (node?.parent && !node.parent.userData?.studioCollection) node = node.parent;
  return node?.parent?.userData?.studioCollection ? node : null;
}

/** A stable path to an object inside its model, e.g. "Body[0]/Lid[0]", for saving per-part state. */
export function objectPath(obj, model = modelOf(obj)) {
  const parts = [];
  for (let node = obj; node && node !== model; node = node.parent) {
    if (node.name === "__import") continue;
    const siblings = node.parent ? node.parent.children.filter((c) => c.name === node.name) : [node];
    parts.unshift(`${node.name || "Object"}[${Math.max(siblings.indexOf(node), 0)}]`);
  }
  return parts.join("/");
}

/** The object at a saved path inside a model, or null. */
export function findByPath(model, path) {
  if (!path) return model;
  let node = model.getObjectByName("__import") ?? model;
  for (const part of path.split("/")) {
    const m = /^(.*)\[(\d+)\]$/.exec(part);
    if (!m) return null;
    const [, name, index] = m;
    // The wrapper groups are skipped when paths are made, so look through them here too.
    const pool = node.children.flatMap((c) => (c.name === "__import" ? c.children : [c]));
    node = pool.filter((c) => (c.name || "Object") === name)[Number(index)];
    if (!node) return null;
  }
  return node;
}

function studioData(mesh) {
  if (!mesh.userData.studio) {
    mesh.userData.studio = {
      original: { material: mesh.material, geometry: mesh.geometry },
      finish: null,
      projection: "model",
      overrides: {},
    };
  }
  return mesh.userData.studio;
}

/** The upright axis and height of the product a mesh belongs to (world space). */
function productFrame(mesh) {
  const model = modelOf(mesh) ?? mesh;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  return { center, minY: box.min.y, height: Math.max(size.y, 1e-4), radius: Math.max(size.x, size.z) / 2 };
}

/**
 * Wrap-around UVs: u = angle around the product's upright axis (seam at the back, so the front
 * shows an unbroken pattern), v = height from base to lip. Triangles that straddle the seam get
 * u + 1 on their low corners; the finish maps repeat in u, so the pattern stays continuous.
 */
function wrapGeometry(mesh, frame) {
  const source = studioData(mesh).original.geometry;
  const g = source.index ? source.toNonIndexed() : source.clone();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  const p = new THREE.Vector3();
  mesh.updateMatrixWorld(true);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    let u = (Math.atan2(p.x - frame.center.x, p.z - frame.center.z) - Math.PI) / (Math.PI * 2);
    u -= Math.floor(u);
    uv[i * 2] = u;
    uv[i * 2 + 1] = (p.y - frame.minY) / frame.height;
  }
  for (let t = 0; t + 2 < pos.count; t += 3) {
    const us = [uv[t * 2], uv[t * 2 + 2], uv[t * 2 + 4]];
    if (Math.max(...us) - Math.min(...us) > 0.5) {
      for (let k = 0; k < 3; k++) if (us[k] < 0.5) uv[(t + k) * 2] += 1;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.userData.studioWrapped = true;
  return g;
}

function setGeometry(mesh, geometry) {
  const data = studioData(mesh);
  if (mesh.geometry !== geometry && mesh.geometry !== data.original.geometry) mesh.geometry.dispose();
  mesh.geometry = geometry;
}

function disposeIfOwned(mesh) {
  const data = studioData(mesh);
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) if (m && m !== data.original.material && !(Array.isArray(data.original.material) && data.original.material.includes(m))) disposeFinishMaterial(m);
}

/** Every mesh under an object (an object, a group or a whole model can take a finish). */
export function meshesOf(obj) {
  const out = [];
  obj?.traverse((o) => {
    if (o.isMesh && !o.userData.studioHelper) out.push(o);
  });
  return out;
}

/**
 * Put a catalog finish on a mesh.
 * @param {THREE.Mesh} mesh
 * @param {object} finish a finish from /api/catalog (id, slug, name, imageUrl, …)
 * @param {string} materialSlug the catalog material it belongs to
 * @param {{ projection?: 'wrap' | 'model' }} [opts]
 */
export async function applyFinish(mesh, finish, materialSlug, { projection } = {}) {
  const data = studioData(mesh);
  const { renderData, overrides } = await loadRenderData();
  const { sampled, override } = renderDataFor(renderData, overrides, materialSlug, finish.slug);
  const spec = finishRenderSpec(finish, materialSlug, sampled, override);
  const frame = productFrame(mesh);
  // The code-built hero products carry their own wrap-around UVs (surfaceUV), handle included.
  const builtIn = modelOf(mesh)?.userData.studioModel?.builtIn;
  const aspect = builtIn ? modelOf(mesh).userData.studioModel.aspect : (2 * Math.PI * frame.radius) / frame.height;
  const material = await createFinishMaterial(spec, { photoUrl: finish.imageUrl ?? null, aspect });
  material.name = finish.name;
  const hasMap = Boolean(material.map || material.transmissionMap);
  const mode = projection ?? (builtIn ? "model" : hasMap || data.projection === "wrap" ? "wrap" : "model");
  disposeIfOwned(mesh);
  setGeometry(mesh, mode === "wrap" ? wrapGeometry(mesh, frame) : data.original.geometry);
  mesh.material = material;
  data.finish = { materialSlug, id: finish.id, slug: finish.slug, name: finish.name, imageUrl: finish.imageUrl ?? null, hexColor: finish.hexColor ?? null };
  data.projection = mode;
  applyOverrides(mesh, data.overrides);
  return material;
}

/** Back to the material the file came with. */
export function resetMaterial(mesh) {
  const data = studioData(mesh);
  disposeIfOwned(mesh);
  setGeometry(mesh, data.original.geometry);
  mesh.material = data.original.material;
  data.finish = null;
  data.projection = "model";
  data.overrides = {};
}

/** Change how the current finish is mapped (wrap around / the model's own UVs). */
export function setProjection(mesh, mode) {
  const data = studioData(mesh);
  data.projection = mode;
  setGeometry(mesh, mode === "wrap" ? wrapGeometry(mesh, productFrame(mesh)) : data.original.geometry);
}

/** Material properties the Material panel edits (Blender's Principled BSDF, in its order). */
export const SURFACE_FIELDS = [
  { key: "color", label: "Base color", type: "color" },
  { key: "metalness", label: "Metallic", min: 0, max: 1, step: 0.01 },
  { key: "roughness", label: "Roughness", min: 0, max: 1, step: 0.01 },
  { key: "ior", label: "IOR", min: 1, max: 2.333, step: 0.01, physical: true },
  { key: "specularIntensity", label: "Specular", min: 0, max: 1, step: 0.01, physical: true },
  { key: "clearcoat", label: "Coat", min: 0, max: 1, step: 0.01, physical: true },
  { key: "clearcoatRoughness", label: "Coat roughness", min: 0, max: 1, step: 0.01, physical: true },
  { key: "sheen", label: "Sheen", min: 0, max: 1, step: 0.01, physical: true },
  { key: "iridescence", label: "Thin film", min: 0, max: 1, step: 0.01, physical: true },
  { key: "transmission", label: "Transmission", min: 0, max: 1, step: 0.01, physical: true },
  { key: "thickness", label: "Thickness", min: 0, max: 1, step: 0.005, physical: true },
  { key: "emissiveIntensity", label: "Emission strength", min: 0, max: 10, step: 0.05 },
  { key: "envMapIntensity", label: "Reflection strength", min: 0, max: 3, step: 0.05 },
];

/** A material that can hold every field above (MeshPhysicalMaterial), keeping the original's maps. */
function physicalOf(mesh, material) {
  if (material.isMeshPhysicalMaterial) return material;
  const p = new THREE.MeshPhysicalMaterial();
  if (material.isMeshStandardMaterial) THREE.MeshStandardMaterial.prototype.copy.call(p, material);
  else {
    p.color.copy(material.color ?? new THREE.Color(0xcccccc));
    p.map = material.map ?? null;
    p.normalMap = material.normalMap ?? null;
    p.side = material.side;
    p.transparent = material.transparent;
    p.opacity = material.opacity;
    p.vertexColors = material.vertexColors;
  }
  p.name = material.name;
  p.userData = { ...material.userData };
  return p;
}

/** The first material of a mesh (multi-material meshes are edited together). */
export const primaryMaterial = (mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);

/** Set one surface property on a mesh; remembered as an override on top of its finish. */
export function setSurface(mesh, key, value) {
  const data = studioData(mesh);
  data.overrides[key] = value;
  applyOverrides(mesh, { [key]: value });
}

function applyOverrides(mesh, overrides) {
  const data = studioData(mesh);
  const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const next = list.map((m) => {
    if (!m) return m;
    const needsPhysical = Object.keys(overrides).some((k) => SURFACE_FIELDS.find((f) => f.key === k)?.physical);
    let target = m;
    if (needsPhysical && !m.isMeshPhysicalMaterial) {
      target = physicalOf(mesh, m);
      // Editing the file's own material: work on a copy so "Model material" can restore it.
    } else if (m === data.original.material || (Array.isArray(data.original.material) && data.original.material.includes(m))) {
      target = m.clone();
    }
    for (const [key, value] of Object.entries(overrides)) {
      if (key === "color") {
        if (target.color) target.color.set(value);
      } else if (key in target) {
        target[key] = Number(value);
      }
    }
    if (overrides.emissiveIntensity > 0 && target.emissive?.getHex() === 0) target.emissive.copy(target.color);
    target.needsUpdate = true;
    return target;
  });
  mesh.material = Array.isArray(mesh.material) ? next : next[0];
}

/** Per-part state for saving: finish, mapping, surface overrides, visibility and transform. */
export function partState(obj) {
  const data = obj.userData.studio;
  const state = {};
  if (!obj.visible) state.visible = false;
  if (data?.finish) state.finish = { materialSlug: data.finish.materialSlug, id: data.finish.id, slug: data.finish.slug, name: data.finish.name };
  if (data?.finish || data?.projection === "wrap") state.projection = data.projection;
  if (data && Object.keys(data.overrides).length) state.overrides = { ...data.overrides };
  if (obj.userData.studioMoved) {
    state.position = obj.position.toArray();
    state.quaternion = obj.quaternion.toArray();
    state.scale = obj.scale.toArray();
  }
  return Object.keys(state).length ? state : null;
}

/** Put saved per-part state back (finishes are looked up in the catalog by material + slug). */
export async function restorePart(obj, state) {
  if (state.visible === false) obj.visible = false;
  if (state.position) {
    obj.position.fromArray(state.position);
    obj.quaternion.fromArray(state.quaternion);
    obj.scale.fromArray(state.scale);
    obj.userData.studioMoved = true;
  }
  const meshes = obj.isMesh ? [obj] : [];
  if (!meshes.length) return;
  const mesh = meshes[0];
  if (state.finish) {
    const catalog = await loadCatalog(state.finish.materialSlug).catch(() => null);
    const finish =
      catalog?.finishes?.find((f) => f.id === state.finish.id) ?? catalog?.finishes?.find((f) => f.slug === state.finish.slug);
    if (finish) {
      studioData(mesh).overrides = { ...(state.overrides ?? {}) };
      await applyFinish(mesh, finish, state.finish.materialSlug, { projection: state.projection });
      return;
    }
  }
  if (state.projection === "wrap") setProjection(mesh, "wrap");
  if (state.overrides) {
    studioData(mesh).overrides = { ...state.overrides };
    applyOverrides(mesh, state.overrides);
  }
}
