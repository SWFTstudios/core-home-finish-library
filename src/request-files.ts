/**
 * Rules for render request files: which types are allowed (checked by their first bytes, not by
 * what the browser claims), size limits, storage keys and how a stored file is served back.
 * No I/O, so it is unit tested in Node and reused by the Worker. Spec: docs/15-render-request-v2.md.
 */

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_THUMB_BYTES = 1024 * 1024;
export const MAX_DIMENSION = 20000;

export interface FileType {
  ext: "png" | "jpg" | "webp" | "pdf" | "ai" | "eps";
  mime: string;
  /** Shown in the browser (images, PDF); the rest download. */
  inline: boolean;
  image: boolean;
}

export const FILE_TYPES: Record<FileType["ext"], FileType> = {
  png: { ext: "png", mime: "image/png", inline: true, image: true },
  jpg: { ext: "jpg", mime: "image/jpeg", inline: true, image: true },
  webp: { ext: "webp", mime: "image/webp", inline: true, image: true },
  pdf: { ext: "pdf", mime: "application/pdf", inline: true, image: false },
  ai: { ext: "ai", mime: "application/postscript", inline: false, image: false },
  eps: { ext: "eps", mime: "application/postscript", inline: false, image: false },
};

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function extension(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

/**
 * The file's real type from its first bytes (at least 12). Illustrator files are PDF or PostScript
 * inside, so .ai and .eps are told apart by their extension once the bytes say PDF or PostScript.
 * Anything else, including SVG and HTML, is refused.
 */
export function detectFileType(bytes: Uint8Array, filename: string): FileType | null {
  const ext = extension(filename);
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return FILE_TYPES.png;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return FILE_TYPES.jpg;
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return FILE_TYPES.webp;
  const pdf = startsWith(bytes, ascii("%PDF-"));
  const postscript = startsWith(bytes, ascii("%!PS")) || startsWith(bytes, [0xc5, 0xd0, 0xd3, 0xc6]);
  if (ext === "ai" && (pdf || postscript)) return FILE_TYPES.ai;
  if (ext === "eps" && postscript) return FILE_TYPES.eps;
  if (pdf) return FILE_TYPES.pdf;
  return null;
}

/** The type a stored mime maps back to, or null (served as a plain download). */
export function typeForMime(mime: string | null, filename: string | null): FileType | null {
  if (!mime) return null;
  if (mime === "application/postscript") return extension(filename ?? "") === "eps" ? FILE_TYPES.eps : FILE_TYPES.ai;
  return Object.values(FILE_TYPES).find((t) => t.mime === mime) ?? null;
}

/** A display filename: no folders or control characters, at most 120 characters, extension kept. */
export function safeFilename(name: unknown, fallbackExt = ""): string {
  const raw = typeof name === "string" ? name : "";
  const base = raw.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  let clean = base.replace(/[\u0000-\u001f\u007f"<>|]/g, "").replace(/\s+/g, " ").trim();
  if (!clean || clean === "." || clean === "..") clean = fallbackExt ? `file.${fallbackExt}` : "file";
  if (clean.length > 120) {
    const ext = extension(clean);
    clean = ext ? `${clean.slice(0, 119 - ext.length)}.${ext}` : clean.slice(0, 120);
  }
  return clean;
}

/** Content-Disposition with an ASCII fallback and the UTF-8 name (RFC 6266 / 5987). */
export function contentDisposition(filename: string, inline: boolean): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/** Where a request's files live in R2. */
export function storageKeys(requestId: string, assetId: string, ext: string, thumbExt?: string) {
  return {
    key: `requests/${requestId}/${assetId}.${ext}`,
    thumbKey: thumbExt ? `requests/${requestId}/${assetId}-thumb.${thumbExt}` : null,
  };
}

/** Width or height sent by the browser after resizing: a whole number of pixels, or nothing. */
export function cleanDimension(v: unknown): number | null | undefined {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_DIMENSION ? n : undefined;
}

/**
 * Headers for serving a stored file. Files never change once stored (a new upload is a new id), so
 * the viewer's browser may keep them; shared caches may not. The sandbox CSP stops anything that
 * slips through from running as a page on this site.
 */
export function serveHeaders(type: FileType | null, filename: string, etag?: string): Headers {
  const headers = new Headers({
    "Content-Type": type?.mime ?? "application/octet-stream",
    "Content-Disposition": contentDisposition(filename, !!type?.inline),
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  if (etag) headers.set("ETag", etag);
  return headers;
}
