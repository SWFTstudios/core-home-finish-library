/**
 * Sizing and format choices for images resized in the browser before upload. Pure, so it is unit
 * tested in Node (test/image-sizing.test.mjs). Used by request-files.js.
 */

/** Longest side of the uploaded image, and of its thumbnail. */
export const FULL_MAX = 2400;
export const THUMB_MAX = 480;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Types the server accepts as they are (no resizing). */
export const DOCUMENT_EXTENSIONS = ["pdf", "ai", "eps"];

/** Scale (w, h) down so the longest side is at most `max`; never up. */
export function fitWithin(width, height, max) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function extensionOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name ?? "").trim());
  return m ? m[1].toLowerCase() : "";
}

/** "image" (resized before upload) | "document" (PDF, AI, EPS as they are) | null (not allowed). */
export function fileKind(file) {
  const ext = extensionOf(file?.name);
  if (DOCUMENT_EXTENSIONS.includes(ext)) return "document";
  const type = String(file?.type ?? "");
  if (type === "image/svg+xml" || ext === "svg") return null;
  if (type.startsWith("image/")) return "image";
  if (["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "bmp", "tif", "tiff", "avif"].includes(ext)) return "image";
  return null;
}

/**
 * Encodings to try, best first. Sources that can be transparent keep transparency (WebP, else PNG);
 * photos become JPEG. Browsers that can't write WebP hand back PNG, so the caller checks the result.
 */
export function outputTypes(sourceType) {
  const mayHaveAlpha = /^image\/(png|webp|gif|avif)$/.test(String(sourceType ?? ""));
  return mayHaveAlpha ? ["image/webp", "image/png"] : ["image/jpeg"];
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * "IMG_0042.HEIC" encoded as JPEG → "IMG_0042.jpg". Pasted images and phone camera shots arrive
 * named just "image", so they get a dated name instead.
 */
export function outputName(name, type, now = new Date()) {
  const ext = EXT[type] ?? "bin";
  const base = String(name ?? "").replace(/\.[a-z0-9]+$/i, "").trim();
  if (base && base.toLowerCase() !== "image") return `${base}.${ext}`;
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  return `image-${stamp}.${ext}`;
}

/** "1.5 MB" style sizes for the upload list. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
