/**
 * Rules for Studio model uploads (glTF / GLB and the other 3D formats the Studio opens): which
 * files are allowed (checked by their first bytes, not by what the browser claims), size limits,
 * safe in-model paths, the entry file the loader opens, and how a stored file is served back.
 * No I/O, so it is unit tested in Node and reused by the Worker. Spec: docs/16-studio.md.
 */

/** Workers accept request bodies up to 100 MB; keep the whole upload safely under that. */
export const MAX_MODEL_BYTES = 95 * 1024 * 1024;
export const MAX_MODEL_FILES = 64;
export const MAX_THUMB_BYTES = 1024 * 1024;
const MAX_SCENE_BYTES = 256 * 1024;

type ModelFormat = "glb" | "gltf" | "usdz" | "fbx" | "obj" | "stl" | "ply";

export interface ModelFileType {
  ext: string;
  mime: string;
  /** A file the Studio can open as a model (the rest are its buffers, textures and materials). */
  model: ModelFormat | null;
}

/** The order an entry is picked in when the uploader does not name one. */
const ENTRY_PRIORITY: ModelFormat[] = ["glb", "gltf", "usdz", "fbx", "obj", "stl", "ply"];

const MODEL_FILE_TYPES: Record<string, ModelFileType> = {
  glb: { ext: "glb", mime: "model/gltf-binary", model: "glb" },
  gltf: { ext: "gltf", mime: "model/gltf+json", model: "gltf" },
  usdz: { ext: "usdz", mime: "model/vnd.usdz+zip", model: "usdz" },
  fbx: { ext: "fbx", mime: "application/octet-stream", model: "fbx" },
  obj: { ext: "obj", mime: "text/plain; charset=utf-8", model: "obj" },
  stl: { ext: "stl", mime: "model/stl", model: "stl" },
  ply: { ext: "ply", mime: "application/octet-stream", model: "ply" },
  bin: { ext: "bin", mime: "application/octet-stream", model: null },
  mtl: { ext: "mtl", mime: "text/plain; charset=utf-8", model: null },
  png: { ext: "png", mime: "image/png", model: null },
  jpg: { ext: "jpg", mime: "image/jpeg", model: null },
  jpeg: { ext: "jpeg", mime: "image/jpeg", model: null },
  webp: { ext: "webp", mime: "image/webp", model: null },
  ktx2: { ext: "ktx2", mime: "image/ktx2", model: null },
};

const bytesOf = (s: string) => [...s].map((c) => c.charCodeAt(0));
const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

/** No NUL bytes in the first 4 KB: a text format (OBJ, MTL, ASCII STL / FBX / PLY, glTF JSON). */
function looksText(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 4096);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return false;
  return true;
}

function parsesAsGltf(bytes: Uint8Array): boolean {
  try {
    const doc = JSON.parse(new TextDecoder().decode(bytes)) as { asset?: { version?: unknown } };
    return typeof doc?.asset?.version === "string" && doc.asset.version.startsWith("2");
  } catch {
    return false;
  }
}

/**
 * The file's type from its extension, confirmed by its bytes. `bytes` is the whole file for .gltf
 * (it must parse as glTF 2.0 JSON) and at least the first 4 KB for the rest. Returns null when the
 * extension is not allowed or the bytes do not match it (an HTML page renamed .obj, say).
 */
export function detectModelFile(bytes: Uint8Array, filename: string): ModelFileType | null {
  const type = MODEL_FILE_TYPES[extensionOf(filename)];
  if (!type || bytes.length === 0) return null;
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  // Text files must not be web pages or scripts in disguise.
  const markup = head.startsWith("<");
  switch (type.ext) {
    case "glb":
      return startsWith(bytes, bytesOf("glTF")) && bytes[4] === 2 ? type : null;
    case "gltf":
      return parsesAsGltf(bytes) ? type : null;
    case "usdz":
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ? type : null;
    case "fbx":
      return startsWith(bytes, bytesOf("Kaydara FBX Binary")) || (looksText(bytes) && !markup) ? type : null;
    case "stl":
      // Binary STL has an 80-byte header and a triangle count; ASCII starts with "solid".
      return head.startsWith("solid") || bytes.length >= 84 ? (markup ? null : type) : null;
    case "ply":
      return head.startsWith("ply") ? type : null;
    case "obj":
    case "mtl":
      return looksText(bytes) && !markup ? type : null;
    case "bin":
      return type;
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? type : null;
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]) ? type : null;
    case "webp":
      return startsWith(bytes, bytesOf("RIFF")) && startsWith(bytes, bytesOf("WEBP"), 8) ? type : null;
    case "ktx2":
      return startsWith(bytes, [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb]) ? type : null;
    default:
      return null;
  }
}

/**
 * A path inside the model (glTF buffers and textures may sit in sub-folders, e.g.
 * `textures/body_baseColor.png`). Backslashes become slashes; no absolute paths, no `..`, no
 * control characters; each segment at most 100 characters; at most 4 segments. Null if unusable.
 */
export function safeModelPath(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const segments = name
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s && s !== ".");
  if (!segments.length || segments.length > 4) return null;
  for (const s of segments) {
    // eslint-disable-next-line no-control-regex
    if (s === ".." || s.length > 100 || /[\u0000-\u001f\u007f"<>|:*?]/.test(s)) return null;
  }
  return segments.join("/");
}

/** A display name for the model: trimmed, single-spaced, 1–120 characters. */
export function cleanModelName(name: unknown, fallback = "Untitled model"): string {
  const clean = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return clean || fallback;
}

/** The file the loader opens: the one asked for if it is a model, else the best model file. */
export function pickEntry(files: { name: string; type: ModelFileType }[], wanted?: string | null): string | null {
  if (wanted) {
    const hit = files.find((f) => f.name === wanted && f.type.model);
    if (hit) return hit.name;
  }
  for (const format of ENTRY_PRIORITY) {
    const hit = files.find((f) => f.type.model === format);
    if (hit) return hit.name;
  }
  return null;
}

/** Where a model's files live in R2. */
export function modelKeys(modelId: string) {
  return {
    prefix: `studio-models/${modelId}/`,
    file: (path: string) => `studio-models/${modelId}/files/${path}`,
    thumb: `studio-models/${modelId}/thumb`,
  };
}

/**
 * Headers for serving a stored model file. Files never change once stored (re-uploading makes a
 * new model), so the viewer's browser may keep them; shared caches may not. The sandbox CSP stops
 * a text file from running as a page on this site.
 */
export function modelServeHeaders(path: string, etag?: string): Headers {
  const type = MODEL_FILE_TYPES[extensionOf(path)];
  const headers = new Headers({
    "Content-Type": type?.mime ?? "application/octet-stream",
    "Content-Disposition": "attachment",
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (etag) headers.set("ETag", etag);
  return headers;
}

/** The saved Studio state is JSON the browser wrote; keep it an object and bounded in size. */
export function cleanScene(scene: unknown): string | null | undefined {
  if (scene === null) return null;
  if (typeof scene !== "object" || Array.isArray(scene)) return undefined;
  const text = JSON.stringify(scene);
  return text.length <= MAX_SCENE_BYTES ? text : undefined;
}
