import test from "node:test";
import assert from "node:assert/strict";
import { acceptFiles, IMAGE_TYPES, MAX_FILE_BYTES, MAX_FILES, nameFor } from "../public/js/feedback.js";

const file = (name, type, size = 10) => new File([new Uint8Array(size)], name, { type });

test("only PNG, JPG and WebP images up to the size limit are attached, with a reason for each refusal", () => {
  assert.deepEqual(IMAGE_TYPES, ["image/png", "image/jpeg", "image/webp"]);
  const { accepted, problems } = acceptFiles([], [file("a.png", "image/png"), file("b.pdf", "application/pdf"), file("c.png", "image/png", MAX_FILE_BYTES + 1)]);
  assert.deepEqual(accepted.map((f) => f.name), ["a.png"]);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /b\.pdf isn't a PNG, JPG or WebP/);
  assert.match(problems[1], /over 10 MB/);
});

test("no more than the limit are attached, and the limit is said once", () => {
  const existing = Array.from({ length: MAX_FILES - 1 }, (_, i) => file(`e${i}.png`, "image/png"));
  const { accepted, problems } = acceptFiles(existing, [file("x.png", "image/png"), file("y.png", "image/png"), file("z.png", "image/png")]);
  assert.equal(accepted.length, 1);
  assert.deepEqual(problems, [`You can attach up to ${MAX_FILES} images.`]);
});

test("a pasted screenshot gets a readable name; a named file keeps its own", () => {
  assert.equal(nameFor(file("image.png", "image/png"), 2).name, "screenshot-2.png");
  assert.equal(nameFor(file("", "image/jpeg"), 1).name, "screenshot-1.jpg");
  assert.equal(nameFor(file("Mug front.png", "image/png"), 3).name, "Mug front.png");
});
