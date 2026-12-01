import test from "node:test";
import assert from "node:assert/strict";
import {
  FULL_MAX,
  THUMB_MAX,
  extensionOf,
  fileKind,
  fitWithin,
  formatBytes,
  outputName,
  outputTypes,
} from "../public/js/image-sizing.js";

test("images shrink to fit, keep their shape and never grow", () => {
  assert.deepEqual(fitWithin(4032, 3024, FULL_MAX), { width: 2400, height: 1800 });
  assert.deepEqual(fitWithin(3024, 4032, THUMB_MAX), { width: 360, height: 480 });
  assert.deepEqual(fitWithin(800, 600, FULL_MAX), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(10000, 10, THUMB_MAX), { width: 480, height: 1 });
});

test("what can be uploaded: images and PDF / AI / EPS, never SVG", () => {
  assert.equal(fileKind({ name: "photo.HEIC", type: "" }), "image");
  assert.equal(fileKind({ name: "image.png", type: "image/png" }), "image");
  assert.equal(fileKind({ name: "dieline.pdf", type: "application/pdf" }), "document");
  assert.equal(fileKind({ name: "logo.ai", type: "application/postscript" }), "document");
  assert.equal(fileKind({ name: "art.EPS", type: "" }), "document");
  assert.equal(fileKind({ name: "icon.svg", type: "image/svg+xml" }), null);
  assert.equal(fileKind({ name: "notes.docx", type: "application/vnd.openxmlformats" }), null);
  assert.equal(extensionOf("a.b.JPEG"), "jpeg");
});

test("photos become JPEG; images that may be transparent stay WebP or PNG", () => {
  assert.deepEqual(outputTypes("image/jpeg"), ["image/jpeg"]);
  assert.deepEqual(outputTypes("image/heic"), ["image/jpeg"]);
  assert.deepEqual(outputTypes("image/png"), ["image/webp", "image/png"]);
});

test("re-encoded files are renamed to match; pasted and camera images get a dated name", () => {
  assert.equal(outputName("IMG_0042.HEIC", "image/jpeg"), "IMG_0042.jpg");
  assert.equal(outputName("render v2.png", "image/webp"), "render v2.webp");
  assert.equal(outputName("image.png", "image/png", new Date("2027-03-04T05:06:07Z")), "image-20270304-050607.png");
});

test("sizes read like people say them", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2 KB");
  assert.equal(formatBytes(1.5 * 1024 * 1024), "1.5 MB");
});
