/**
 * Open 3D files in the Studio: GLB / glTF (with Draco, Meshopt and KTX2 compression and every
 * KHR material extension three.js supports), USDZ, FBX, OBJ (+ MTL), STL and PLY.
 *
 * Files come either from the person's computer (drag and drop or the file picker; a glTF may
 * bring its .bin and textures, so all dropped files are offered to the loader by name) or from
 * the shared model library (/api/models/:id/files/…, where relative paths resolve naturally).
 *
 * Every model is scaled to scene units (1 unit = 100 mm), stood on the floor and centred, inside
 * a group that remembers how: see normaliseModel().
 */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { USDZLoader } from "three/addons/loaders/USDZLoader.js";

const LIBS = "/vendor/three-0.180.0/examples/jsm/libs/";

const ENTRY_ORDER = ["glb", "gltf", "usdz", "fbx", "obj", "stl", "ply"];
/** Same cap as the server (src/model-files.ts) so a model that opens can also be saved. */
const MAX_TOTAL_BYTES = 95 * 1024 * 1024;

/** Scene units per source unit (1 scene unit = 100 mm). */
export const UNITS = {
  m: { label: "Metres", factor: 10 },
  cm: { label: "Centimetres", factor: 0.1 },
  mm: { label: "Millimetres", factor: 0.01 },
  in: { label: "Inches", factor: 0.254 },
};

const extOf = (name) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
const baseName = (name) => name.split("/").pop().replace(/\.[^.]+$/, "");

let dracoLoader = null;
let ktx2Loader = null;

function gltfLoader(manager, renderer) {
  const loader = new GLTFLoader(manager);
  dracoLoader ??= new DRACOLoader().setDecoderPath(`${LIBS}draco/gltf/`);
  loader.setDRACOLoader(dracoLoader);
  if (renderer) {
    ktx2Loader ??= new KTX2Loader().setTranscoderPath(`${LIBS}basis/`).detectSupport(renderer);
    loader.setKTX2Loader(ktx2Loader);
  }
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

/** The entry file: the best model format among the files. */
function pickEntry(paths) {
  for (const ext of ENTRY_ORDER) {
    const hit = paths.find((p) => extOf(p) === ext);
    if (hit) return hit;
  }
  return null;
}

/**
 * Files dropped as a folder keep their relative paths; single files are just their name. Returns
 * [{ path, file }] with the common top folder removed so `scene.gltf` + `textures/a.png` match the
 * URIs inside the glTF.
 */
function relativeFiles(list) {
  const items = [...list].map((file) => ({ path: (file.relativePath || file.webkitRelativePath || file.name).replace(/\\/g, "/"), file }));
  const firstSegments = new Set(items.map((i) => (i.path.includes("/") ? i.path.split("/")[0] : "")));
  if (firstSegments.size === 1) {
    const top = [...firstSegments][0];
    if (top && items.every((i) => i.path.startsWith(`${top}/`))) {
      for (const i of items) i.path = i.path.slice(top.length + 1);
    }
  }
  return items;
}

/** Read a dropped folder (DataTransferItem entries) into File objects with relativePath set. */
export async function filesFromDrop(dataTransfer) {
  const out = [];
  const entries = [...(dataTransfer.items ?? [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dataTransfer.files];
  async function walk(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      file.relativePath = `${prefix}${file.name}`;
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const child of batch) await walk(child, `${prefix}${entry.name}/`);
      } while (batch.length);
    }
  }
  for (const e of entries) await walk(e, "");
  return out;
}

/**
 * Parse a model.
 * @param {{ format: string, url: string, manager: THREE.LoadingManager, renderer?: THREE.WebGLRenderer, mtlUrl?: string | null }} o
 * @returns {Promise<{ object: THREE.Object3D, animations: THREE.AnimationClip[], upAxis: 'y' | 'z' }>}
 */
async function parse({ format, url, manager, renderer, mtlUrl }) {
  switch (format) {
    case "glb":
    case "gltf": {
      const gltf = await gltfLoader(manager, renderer).loadAsync(url);
      const object = gltf.scene || gltf.scenes[0];
      // Material variants (KHR_materials_variants) and the asset's own name, for the outliner.
      object.userData.gltfExtras = { generator: gltf.asset?.generator ?? null, variants: gltf.userData?.variants ?? null };
      return { object, animations: gltf.animations ?? [], upAxis: "y" };
    }
    case "usdz":
      return { object: await new USDZLoader(manager).loadAsync(url), animations: [], upAxis: "y" };
    case "fbx": {
      const object = await new FBXLoader(manager).loadAsync(url);
      return { object, animations: object.animations ?? [], upAxis: "y" };
    }
    case "obj": {
      const loader = new OBJLoader(manager);
      if (mtlUrl) {
        const materials = await new MTLLoader(manager).loadAsync(mtlUrl);
        materials.preload();
        loader.setMaterials(materials);
      }
      return { object: await loader.loadAsync(url), animations: [], upAxis: "y" };
    }
    case "stl": {
      const geometry = await new STLLoader(manager).loadAsync(url);
      geometry.computeVertexNormals();
      const material = new THREE.MeshPhysicalMaterial({ color: geometry.hasColors ? 0xffffff : 0xc9ccd0, roughness: 0.45, vertexColors: Boolean(geometry.hasColors) });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "Mesh";
      // CAD STL exports are usually Z-up.
      return { object: mesh, animations: [], upAxis: "z" };
    }
    case "ply": {
      const geometry = await new PLYLoader(manager).loadAsync(url);
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      const material = new THREE.MeshPhysicalMaterial({ color: 0xc9ccd0, roughness: 0.45, vertexColors: Boolean(geometry.attributes.color) });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "Mesh";
      return { object: mesh, animations: [], upAxis: "z" };
    }
    default:
      throw new Error(`Can't open .${format} files`);
  }
}

/** Largest dimension in the file's own units, before any scaling. */
function rawSize(object) {
  object.updateMatrixWorld(true);
  const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
  return Math.max(size.x, size.y, size.z);
}

/**
 * Guess the file's units from its size: drinkware and housewares are 5 cm – 60 cm, so a model
 * 50–600 "units" tall is in millimetres, 5–60 in centimetres, 0.05–0.6 in metres. glTF and USDZ
 * are metres by specification unless the size says otherwise (a CAD export left in mm).
 */
function guessUnits(maxDimension, format) {
  if (!(maxDimension > 0)) return "m";
  if (maxDimension > 30) return "mm";
  if (maxDimension > 3) return format === "glb" || format === "gltf" || format === "usdz" ? "mm" : "cm";
  return "m";
}

/**
 * Wrap the parsed model in a group that scales it to scene units, turns Z-up to Y-up, centres it
 * on the floor and keeps the settings so they can be changed in the Object panel.
 */
function normaliseModel(object, { name, units, upAxis, format }) {
  const model = new THREE.Group();
  model.name = name;
  const inner = new THREE.Group();
  inner.name = "__import";
  inner.add(object);
  model.add(inner);
  model.userData.studioModel = { units, upAxis, format, name };
  applyImportSettings(model);
  model.traverse((o) => {
    if (o.isMesh) {
      if (!o.name) o.name = "Mesh";
      // Some exporters leave normals out; lighting needs them.
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of ["map", "emissiveMap", "sheenColorMap", "specularColorMap"]) if (m[key]) m[key].colorSpace = THREE.SRGBColorSpace;
        for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "clearcoatMap", "clearcoatNormalMap", "transmissionMap"])
          if (m[key]) m[key].anisotropy = 8;
      }
    }
  });
  return model;
}

/** Re-apply units / up axis (Object panel) and stand the model back on the floor, centred. */
export function applyImportSettings(model) {
  const settings = model.userData.studioModel;
  const inner = model.getObjectByName("__import");
  if (!settings || !inner) return;
  const factor = UNITS[settings.units]?.factor ?? 10;
  inner.position.set(0, 0, 0);
  inner.rotation.set(settings.upAxis === "z" ? -Math.PI / 2 : 0, 0, 0);
  inner.scale.setScalar(factor);
  inner.updateMatrixWorld(true);
  model.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const box = new THREE.Box3();
  inner.traverse((o) => {
    if (o.isMesh) {
      const b = new THREE.Box3().setFromObject(o).applyMatrix4(inv);
      box.union(b);
    }
  });
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  inner.position.set(-center.x, -box.min.y, -center.z);
  inner.updateMatrixWorld(true);
}

/**
 * Open files from the person's computer.
 * @param {File[]} fileList
 * @param {{ renderer?: THREE.WebGLRenderer, units?: string, upAxis?: string, entry?: string }} [opts]
 */
export async function importLocalFiles(fileList, opts = {}) {
  const files = relativeFiles(fileList);
  const total = files.reduce((n, f) => n + f.file.size, 0);
  if (total > MAX_TOTAL_BYTES) throw new Error(`That's ${(total / 1048576).toFixed(0)} MB; models can be up to 95 MB.`);
  const entry = opts.entry ?? pickEntry(files.map((f) => f.path));
  if (!entry) throw new Error("None of these files is a model. Open a GLB, glTF, USDZ, FBX, OBJ, STL or PLY file.");
  const format = extOf(entry);

  // Every dropped file gets a blob URL; the loader's requests are matched to them by path, then
  // by file name (exporters disagree on folders), so a glTF finds its .bin and textures.
  const urls = new Map();
  for (const f of files) urls.set(f.path.toLowerCase(), URL.createObjectURL(f.file));
  const byName = new Map(files.map((f) => [f.path.split("/").pop().toLowerCase(), urls.get(f.path.toLowerCase())]));
  const missing = new Set();
  const manager = new THREE.LoadingManager();
  const ours = new Set(urls.values());
  manager.setURLModifier((url) => {
    if (ours.has(url) || url.startsWith("data:")) return url;
    // Relative URIs resolve against the entry's blob URL ("blob:http://host/Duck.bin"): take the path back off.
    const clean = decodeURIComponent(
      url
        .replace(/^blob:/, "")
        .replace(/^[a-z]+:\/\/[^/]+\//i, "")
        .replace(/^\.?\//, "")
        .split(/[?#]/)[0],
    ).toLowerCase();
    const hit = urls.get(clean) ?? byName.get(clean.split("/").pop());
    if (hit) return hit;
    // Blob URLs the loader made itself (images embedded in a GLB) are fine as they are.
    if (!url.startsWith("blob:")) missing.add(clean.split("/").pop());
    return url;
  });
  const entryUrl = urls.get(entry.toLowerCase());
  const mtl = format === "obj" ? files.find((f) => extOf(f.path) === "mtl") : null;
  try {
    const parsed = await parse({ format, url: entryUrl, manager, renderer: opts.renderer, mtlUrl: mtl ? urls.get(mtl.path.toLowerCase()) : null });
    const units = opts.units && opts.units !== "auto" ? opts.units : guessUnits(rawSize(parsed.object), format);
    const model = normaliseModel(parsed.object, {
      name: baseName(entry),
      units,
      upAxis: opts.upAxis && opts.upAxis !== "auto" ? opts.upAxis : parsed.upAxis,
      format,
    });
    model.userData.studioSource = { kind: "local", entry, files };
    model.userData.animations = parsed.animations;
    return { model, warnings: [...missing].map((m) => `Missing file: ${m}`) };
  } finally {
    // Textures are uploaded to the GPU once loaded, but keep URLs until the loader is done.
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 30_000);
  }
}

/**
 * Open a model from the shared library.
 * @param {{ id: string, name: string, format: string, entry_url: string, files_base: string, files: { path: string }[] }} record
 */
export async function importLibraryModel(record, { renderer, units, upAxis } = {}) {
  const manager = new THREE.LoadingManager();
  const mtl = record.format === "obj" ? record.files.find((f) => extOf(f.path) === "mtl") : null;
  const parsed = await parse({
    format: record.format,
    url: record.entry_url,
    manager,
    renderer,
    mtlUrl: mtl ? `${record.files_base}${mtl.path.split("/").map(encodeURIComponent).join("/")}` : null,
  });
  const model = normaliseModel(parsed.object, {
    name: record.name,
    units: units ?? guessUnits(rawSize(parsed.object), record.format),
    upAxis: upAxis ?? parsed.upAxis,
    format: record.format,
  });
  model.userData.studioSource = { kind: "library", id: record.id };
  model.userData.animations = parsed.animations;
  return { model, warnings: [] };
}
