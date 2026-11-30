/**
 * Pure rules for sorting a Finish Library source folder (SOLIDWORKS / Visualize
 * exports, textures, photos, spreadsheets) into kinds, materials and catalog
 * finishes. No file system access: scripts/inventory-library.mjs walks the
 * folder and passes relative paths in, so these rules stay unit-testable.
 */

/** File extension → kind. Kinds are grouped by `KIND_GROUP` for the summary. */
const EXT_KIND = {
  // SOLIDWORKS CAD + appearance files
  sldprt: "solidworks_part",
  sldasm: "solidworks_assembly",
  slddrw: "solidworks_drawing",
  p2m: "solidworks_appearance",
  p2s: "solidworks_scene",
  p2d: "solidworks_decal",
  // SOLIDWORKS Visualize
  svpj: "visualize_project",
  svpp: "visualize_package",
  svap: "visualize_appearance",
  svenv: "visualize_environment",
  svcm: "visualize_camera",
  // Scanned / shader materials Visualize can import
  axf: "material_scan",
  mdl: "material_definition",
  mtlx: "material_definition",
  // Neutral CAD
  step: "cad_neutral",
  stp: "cad_neutral",
  iges: "cad_neutral",
  igs: "cad_neutral",
  x_t: "cad_neutral",
  x_b: "cad_neutral",
  "3dm": "cad_neutral",
  // Web / DCC meshes
  glb: "model_web",
  gltf: "model_web",
  usdz: "model_web",
  fbx: "model_mesh",
  obj: "model_mesh",
  stl: "model_mesh",
  usd: "model_mesh",
  usda: "model_mesh",
  usdc: "model_mesh",
  "3mf": "model_mesh",
  // Lighting
  hdr: "hdri",
  exr: "hdri",
  // Raster images (split into texture maps vs renders/photos below)
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  tif: "image",
  tiff: "image",
  bmp: "image",
  psd: "image",
  heic: "image",
  // Vector artwork (logos, decals)
  svg: "artwork",
  ai: "artwork",
  eps: "artwork",
  // Video
  mp4: "video",
  mov: "video",
  // Documents and data
  pdf: "document",
  docx: "document",
  doc: "document",
  pptx: "document",
  ppt: "document",
  txt: "document",
  md: "document",
  xlsx: "spreadsheet",
  xls: "spreadsheet",
  csv: "spreadsheet",
  // Archives
  zip: "archive",
  rar: "archive",
  "7z": "archive",
};

/** Summary buckets, in display order. */
export const KIND_GROUP = {
  solidworks_part: "SOLIDWORKS CAD",
  solidworks_assembly: "SOLIDWORKS CAD",
  solidworks_drawing: "SOLIDWORKS CAD",
  solidworks_appearance: "SOLIDWORKS appearances",
  solidworks_scene: "SOLIDWORKS appearances",
  solidworks_decal: "SOLIDWORKS appearances",
  visualize_project: "Visualize",
  visualize_package: "Visualize",
  visualize_appearance: "Visualize",
  visualize_environment: "Visualize",
  visualize_camera: "Visualize",
  material_scan: "Material definitions",
  material_definition: "Material definitions",
  cad_neutral: "Neutral CAD",
  model_web: "Web 3D models",
  model_mesh: "Other meshes",
  hdri: "HDRI lighting",
  texture_map: "Texture maps",
  image: "Renders and photos",
  artwork: "Artwork",
  video: "Video",
  document: "Documents",
  spreadsheet: "Spreadsheets",
  archive: "Archives",
  other: "Other",
};

/**
 * Name tokens that mark an image as a PBR texture map, and the channel it feeds.
 * Matched against the last tokens of the file name. Words that are also finish
 * names ("color", "metal", "gloss") are left out; "metallic" stays because it is
 * the Substance / Visualize export suffix, and a file named exactly like a
 * catalog finish ("semi-matte-metallic.png") is still treated as a render.
 */
const MAP_ROLE_TOKENS = {
  basecolor: "baseColor",
  albedo: "baseColor",
  diffuse: "baseColor",
  diff: "baseColor",
  col: "baseColor",
  roughness: "roughness",
  rough: "roughness",
  glossiness: "gloss",
  metallic: "metalness",
  metalness: "metalness",
  normal: "normal",
  nrm: "normal",
  nor: "normal",
  bump: "bump",
  height: "height",
  displacement: "height",
  disp: "height",
  ao: "ao",
  occlusion: "ao",
  specular: "specular",
  spec: "specular",
  opacity: "alpha",
  alpha: "alpha",
  orm: "orm",
  arm: "orm",
};

/** Path tokens that name a catalog material (slugs match `material_types.slug`). */
const MATERIAL_TOKENS = {
  ceramic: "ceramic",
  ceramics: "ceramic",
  stoneware: "ceramic",
  porcelain: "ceramic",
  glass: "glass",
  borosilicate: "glass",
  stainless: "stainless_steel",
  steel: "stainless_steel",
  ss: "stainless_steel",
  sst: "stainless_steel",
  plastic: "plastic",
  plastics: "plastic",
  tritan: "plastic",
  acrylic: "plastic",
  polypropylene: "plastic",
  // Not a catalog material yet ("coming soon" in the UI), but the source dump has a folder.
  silicone: "silicone",
};

/**
 * Client names that must not appear in a manifest (same rule as the catalog
 * importer's BLOCKED_TERMS). The source dump holds client briefs; this repo is public.
 */
const CLIENT_TERMS = [/starbucks/gi, /(?<![a-z])sbx(?![a-z])/gi];

/** Folder / file words that mark a file as client-confidential even without a client name. */
const CLIENT_DOC_TOKENS = new Set(["brief", "briefs", "client", "clients"]);

/** Path with known client names replaced by `[client]`. */
export function redactPath(relPath) {
  return CLIENT_TERMS.reduce((p, re) => p.replace(re, "[client]"), String(relPath));
}

/**
 * Who may see a file: `client` (client briefs and client-named files, private
 * bucket only) or `internal` (factory sheets, catalogs, videos; internal tools only).
 */
export function sensitivity(relPath) {
  if (CLIENT_TERMS.some((re) => new RegExp(re.source, "i").test(relPath))) return "client";
  return tokens(relPath).some((t) => CLIENT_DOC_TOKENS.has(t)) ? "client" : "internal";
}

const IGNORED_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]);

/** Lowercase tokens of a string, split on anything that is not a letter or digit. */
export function tokens(str) {
  return String(str)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Same slug rule as the catalog import (`ceramic-matte-glaze`). */
export function slugify(str) {
  return tokens(str).join("-");
}

function splitPath(relPath) {
  const parts = String(relPath).replace(/\\/g, "/").split("/").filter(Boolean);
  const file = parts.at(-1) ?? "";
  const dot = file.lastIndexOf(".");
  const ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : "";
  const stem = dot > 0 ? file.slice(0, dot) : file;
  return { dirs: parts.slice(0, -1), file, ext, stem };
}

/** True for OS / editor clutter that should never be imported. */
export function isIgnored(relPath) {
  const { dirs, file } = splitPath(relPath);
  const lower = file.toLowerCase();
  if (IGNORED_NAMES.has(lower)) return true;
  if (lower.startsWith("~$") || lower.startsWith("._")) return true;
  // Manifests written into the dump itself (_remote-manifest.json, _inventory.json)
  if (dirs.length === 0 && lower.startsWith("_") && lower.endsWith(".json")) return true;
  return dirs.some((d) => d === "__MACOSX" || d.startsWith("."));
}

/**
 * Splits a texture-map suffix off name tokens: `matte_glaze_roughness_4k` →
 * `{ role: "roughness", rest: ["matte", "glaze"] }`. Role is null for renders.
 */
function splitMapSuffix(t) {
  const rest = [...t];
  if (rest.length > 1 && /^\d+k$/.test(rest.at(-1))) rest.pop();
  // `BaseColor` / `base_colour` arrive as two tokens.
  if (rest.length > 2 && rest.at(-2) === "base" && /^colou?r$/.test(rest.at(-1))) {
    rest.splice(-2, 2);
    return { role: "baseColor", rest };
  }
  const role = rest.length > 1 ? MAP_ROLE_TOKENS[rest.at(-1)] ?? null : null;
  if (role) rest.pop();
  return { role, rest };
}

/** PBR channel an image feeds, or null when it is a render / photo. */
export function textureRole(stem) {
  return splitMapSuffix(tokens(stem)).role;
}

/** Catalog material slug implied by the folder names (then the file name), or null. */
export function detectMaterial(relPath) {
  const { dirs, stem } = splitPath(relPath);
  // Deepest folder wins: `Library/Ceramic/Mug/…` is ceramic even under a mixed root.
  for (const segment of [...dirs].reverse()) {
    if (/stainless[\s_-]*steel|s\.\s*steel/i.test(segment)) return "stainless_steel";
    for (const tok of tokens(segment).reverse()) {
      if (MATERIAL_TOKENS[tok]) return MATERIAL_TOKENS[tok];
    }
  }
  for (const tok of tokens(stem)) {
    if (MATERIAL_TOKENS[tok]) return MATERIAL_TOKENS[tok];
  }
  return null;
}

/**
 * Kind of file (see `KIND_GROUP`), with image files split into texture maps vs
 * renders. Pass the catalog so a render named after a finish that ends in a map
 * word ("High Gloss", "Semi-Matte Metallic") is not mistaken for a texture map.
 */
export function classifyFile(relPath, finishes = []) {
  const { ext, stem } = splitPath(relPath);
  let kind = EXT_KIND[ext] ?? "other";
  let role = null;
  if (kind === "image") {
    role = textureRole(stem);
    if (role && finishByTokens(tokens(stem), null, finishes)) role = null;
    if (role) kind = "texture_map";
  }
  return { kind, role, ext };
}

const VARIANT_SUFFIX = /^(\d+|v\d+|front|back|side|top|hero)$/;

/**
 * With no material known, a name only counts when exactly one material has a
 * finish by that name ("Iridescent" exists for several materials, so a factory
 * colour-chart photo of it is left unmatched).
 */
function finishByTokens(t, material, finishes) {
  const candidates = new Set([t.join("-")]);
  // Also try without a trailing variant / view word (`matte-glaze-02`, `…-front`).
  if (t.length > 1 && VARIANT_SUFFIX.test(t.at(-1))) candidates.add(t.slice(0, -1).join("-"));
  const hits = [];
  for (const finish of finishes) {
    if (material && finish.materialSlug !== material) continue;
    const bare = finish.slug.startsWith(`${finish.materialSlug}-`)
      ? finish.slug.slice(finish.materialSlug.length + 1)
      : finish.slug;
    for (const c of candidates) {
      if (c && (c === finish.slug || c === bare || c === slugify(finish.name))) {
        if (material) return finish.slug;
        hits.push(finish);
        break;
      }
    }
  }
  return new Set(hits.map((f) => f.materialSlug)).size === 1 ? hits[0].slug : null;
}

/**
 * Catalog finish this file belongs to, matched on the file name (then on the
 * name with a texture-map suffix removed). Exact slug matches only, so a
 * near-miss is reported as unmatched for a human to rename rather than
 * silently attached to the wrong finish.
 *
 * @param {string} relPath
 * @param {string | null} material
 * @param {Array<{ slug: string, name: string, materialSlug: string }>} finishes
 */
export function matchFinish(relPath, material, finishes) {
  const t = tokens(splitPath(relPath).stem);
  const whole = finishByTokens(t, material, finishes);
  if (whole) return whole;
  const { role, rest } = splitMapSuffix(t);
  return role ? finishByTokens(rest, material, finishes) : null;
}

const dirOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/**
 * A folder whose own files are mostly client material is client material as a
 * whole: a supplier guide filed with a client's brand guides inherits the tag.
 */
function markClientFolders(entries) {
  const byDir = new Map();
  for (const e of entries) {
    const d = dirOf(e.path);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(e);
  }
  for (const [dir, files] of byDir) {
    if (!dir) continue;
    const client = files.filter((e) => e.sensitivity === "client").length;
    if (client * 2 > files.length) for (const e of files) e.sensitivity = "client";
  }
}

/** Name for spotting copies: lowercase, without " 1", " (1)" or " copy" before the extension. */
function copyKey(p) {
  const file = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
  return file.replace(/(\s+\(\d+\)|\s+\d+|\s+copy)(?=\.[^.]+$)/, "");
}

/** Files stored more than once (same size, same name up to a copy suffix), largest first. */
function findDuplicates(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!e.size) continue;
    const key = `${e.size}|${copyKey(e.path)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e.path);
  }
  return [...groups.entries()]
    .filter(([, paths]) => paths.length > 1)
    .map(([key, paths]) => ({ size: Number(key.split("|")[0]), paths }))
    .sort((a, b) => b.size - a.size);
}

/**
 * Inventory of a source folder.
 *
 * @param {Array<{ path: string, size: number }>} files paths relative to the folder root
 * @param {Array<{ slug: string, name: string, materialSlug: string }>} finishes catalog finishes
 */
export function buildInventory(files, finishes) {
  const entries = [];
  let ignored = 0;
  for (const { path: relPath, size } of files) {
    if (isIgnored(relPath)) {
      ignored++;
      continue;
    }
    const { kind, role, ext } = classifyFile(relPath, finishes);
    const material = detectMaterial(relPath);
    const finish = ["texture_map", "image", "visualize_appearance", "solidworks_appearance", "material_scan"].includes(kind)
      ? matchFinish(relPath, material, finishes)
      : null;
    entries.push({
      path: redactPath(relPath.replace(/\\/g, "/")),
      kind,
      ...(role ? { role } : {}),
      ext,
      size,
      material,
      finish,
      sensitivity: sensitivity(relPath),
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  markClientFolders(entries);

  const byGroup = {};
  const byMaterial = {};
  const bySensitivity = {};
  for (const e of entries) {
    const group = KIND_GROUP[e.kind] ?? "Other";
    byGroup[group] ??= { files: 0, bytes: 0 };
    byGroup[group].files++;
    byGroup[group].bytes += e.size;
    const m = e.material ?? "unsorted";
    byMaterial[m] = (byMaterial[m] ?? 0) + 1;
    bySensitivity[e.sensitivity] = (bySensitivity[e.sensitivity] ?? 0) + 1;
  }

  const coverage = {};
  for (const f of finishes) {
    coverage[f.materialSlug] ??= { finishes: 0, withAssets: 0, missing: [] };
    const c = coverage[f.materialSlug];
    c.finishes++;
    if (entries.some((e) => e.finish === f.slug)) c.withAssets++;
    else c.missing.push(f.slug);
  }

  return {
    totals: { files: entries.length, bytes: entries.reduce((s, e) => s + e.size, 0), ignored },
    byGroup,
    byMaterial,
    bySensitivity,
    finishCoverage: coverage,
    duplicates: findDuplicates(entries),
    unmatchedAppearances: entries
      .filter((e) => !e.finish && ["visualize_appearance", "solidworks_appearance", "material_scan"].includes(e.kind))
      .map((e) => e.path),
    files: entries,
  };
}
