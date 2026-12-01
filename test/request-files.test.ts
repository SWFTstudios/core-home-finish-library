import test from "node:test";
import assert from "node:assert/strict";
import {
  FILE_TYPES,
  cleanDimension,
  contentDisposition,
  detectFileType,
  safeFilename,
  serveHeaders,
  storageKeys,
  typeForMime,
} from "../src/request-files.ts";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(Array(16).fill(0)));

test("file types come from the first bytes, not the name or browser", () => {
  assert.equal(detectFileType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "x.jpg"), FILE_TYPES.png);
  assert.equal(detectFileType(bytes([0xff, 0xd8, 0xff, 0xe0]), "photo"), FILE_TYPES.jpg);
  assert.equal(detectFileType(bytes("RIFF", [1, 2, 3, 4], "WEBP"), "a.webp"), FILE_TYPES.webp);
  assert.equal(detectFileType(bytes("%PDF-1.7"), "spec.pdf"), FILE_TYPES.pdf);
  assert.equal(detectFileType(bytes("%PDF-1.6"), "Logo.AI"), FILE_TYPES.ai);
  assert.equal(detectFileType(bytes("%!PS-Adobe-3.0"), "old.ai"), FILE_TYPES.ai);
  assert.equal(detectFileType(bytes("%!PS-Adobe-3.0 EPSF-3.0"), "art.eps"), FILE_TYPES.eps);
  assert.equal(detectFileType(bytes([0xc5, 0xd0, 0xd3, 0xc6]), "art.eps"), FILE_TYPES.eps);
});

test("pages, scripts, SVG and lookalikes are refused", () => {
  assert.equal(detectFileType(bytes("<svg xmlns="), "x.png"), null);
  assert.equal(detectFileType(bytes("<!doctype html>"), "x.pdf"), null);
  assert.equal(detectFileType(bytes("%!PS-Adobe"), "x.pdf"), null, "PostScript named .pdf");
  assert.equal(detectFileType(bytes("RIFF", [0, 0, 0, 0], "WAVE"), "x.webp"), null);
  assert.equal(detectFileType(new Uint8Array(0), "x.png"), null);
});

test("stored mime types map back to a type; unknown ones download", () => {
  assert.equal(typeForMime("image/jpeg", "a.jpg"), FILE_TYPES.jpg);
  assert.equal(typeForMime("application/postscript", "a.eps"), FILE_TYPES.eps);
  assert.equal(typeForMime("application/postscript", "a.ai"), FILE_TYPES.ai);
  assert.equal(typeForMime("text/html", "a.html"), null);
  assert.equal(typeForMime(null, "a.png"), null);
});

test("filenames lose folders and control characters and stay short", () => {
  assert.equal(safeFilename("C:\\renders\\Mug front.JPG"), "Mug front.JPG");
  assert.equal(safeFilename("../../etc/passwd"), "passwd");
  assert.equal(safeFilename('bad"name<>\n.png'), "badname.png");
  assert.equal(safeFilename("", "pdf"), "file.pdf");
  const long = safeFilename(`${"a".repeat(200)}.webp`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".webp"));
});

test("downloads keep their UTF-8 name with an ASCII fallback", () => {
  assert.equal(
    contentDisposition("Crème mug.png", true),
    "inline; filename=\"Cr_me mug.png\"; filename*=UTF-8''Cr%C3%A8me%20mug.png",
  );
  assert.ok(contentDisposition("art.eps", false).startsWith("attachment;"));
});

test("storage keys sit under the request", () => {
  assert.deepEqual(storageKeys("r1", "a1", "jpg", "webp"), {
    key: "requests/r1/a1.jpg",
    thumbKey: "requests/r1/a1-thumb.webp",
  });
  assert.equal(storageKeys("r1", "a1", "pdf").thumbKey, null);
});

test("image dimensions are whole pixel counts", () => {
  assert.equal(cleanDimension("2400"), 2400);
  assert.equal(cleanDimension(480), 480);
  assert.equal(cleanDimension(""), null);
  assert.equal(cleanDimension("12.5"), undefined);
  assert.equal(cleanDimension(0), undefined);
  assert.equal(cleanDimension(999999), undefined);
});

test("served files are private, immutable, sandboxed and never sniffed", () => {
  const h = serveHeaders(FILE_TYPES.png, "a.png", '"etag1"');
  assert.equal(h.get("Content-Type"), "image/png");
  assert.equal(h.get("Cache-Control"), "private, max-age=31536000, immutable");
  assert.equal(h.get("X-Content-Type-Options"), "nosniff");
  assert.match(h.get("Content-Security-Policy") ?? "", /sandbox/);
  assert.equal(h.get("ETag"), '"etag1"');
  const unknown = serveHeaders(null, "page.html");
  assert.equal(unknown.get("Content-Type"), "application/octet-stream");
  assert.ok(unknown.get("Content-Disposition")?.startsWith("attachment;"));
});
