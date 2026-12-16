import test from "node:test";
import assert from "node:assert/strict";
import { FIRST_TILE_PIXELS, TILE_BUDGET_MS, TILE_PX, clampOutputSize, nextTilePixels, tilesFor, timeLeft } from "../public/js/studio/studio-render-budget.js";

test("a 3000 px final render starts with small tiles, not 1024 px ones", () => {
  const t = tilesFor(3000, 3000, FIRST_TILE_PIXELS.final);
  assert.equal(t.x, Math.ceil(3000 / 256));
  assert.equal(t.y, t.x);
  assert.ok((3000 * 3000) / (t.x * t.y) <= FIRST_TILE_PIXELS.final);
});

test("tiles never go below the minimum or above the maximum size", () => {
  assert.deepEqual(tilesFor(100, 100, 1), { x: Math.ceil(100 / TILE_PX.min), y: Math.ceil(100 / TILE_PX.min) });
  assert.deepEqual(tilesFor(800, 600, 1e9), { x: 1, y: 1 });
});

test("a slow tile at least halves the next one", () => {
  const px = 512 * 512;
  assert.ok(nextTilePixels(px, 2000, TILE_BUDGET_MS.final) <= px / 2);
  assert.ok(nextTilePixels(px, 2000, TILE_BUDGET_MS.final) >= TILE_PX.min ** 2);
});

test("a fast tile grows the next one, but no more than double", () => {
  const px = 256 * 256;
  assert.equal(nextTilePixels(px, 1, TILE_BUDGET_MS.final), px * 2);
  const near = nextTilePixels(px, 100, 120);
  assert.ok(near > px && near < px * 1.3);
});

test("output size is clamped to the GPU limit with its aspect ratio kept", () => {
  assert.deepEqual(clampOutputSize(2400, 3000, 16384), { width: 2400, height: 3000, clamped: false });
  assert.deepEqual(clampOutputSize(2400, 3000, 2048), { width: 1638, height: 2048, clamped: true });
});

test("time left reads in seconds, minutes or hours", () => {
  assert.equal(timeLeft(1000, 0.01), "");
  assert.equal(timeLeft(10_000, 0.5), "about 10 s left");
  assert.equal(timeLeft(60_000, 0.25), "about 3 min left");
  assert.equal(timeLeft(3_600_000, 0.5), "about 1.0 h left");
});
