/**
 * How much path tracing the Studio asks of the GPU in one go.
 *
 * The path tracer draws one tile per call. A tile that takes the GPU more than a second or two
 * trips the operating system's GPU watchdog, and the browser loses the WebGL context (the page
 * goes blank: "CONTEXT_LOST_WEBGL"). So tiles are sized by time, not by a fixed count: after each
 * tile the engine measures how long the GPU took and picks the next tile size to land near a
 * budget. Glass with many transmission bounces gets small tiles; a matte mug gets big ones.
 *
 * Pure functions, no three.js, so they can be tested directly.
 */

/** GPU time aimed for per tile, in ms. Viewport stays smooth; a final render can work harder. */
export const TILE_BUDGET_MS = { viewport: 30, final: 120 };

/** Smallest and largest tile (pixels on a side) the planner will choose. */
export const TILE_PX = { min: 96, max: 2048 };

/** Pixels per tile to start with, before anything has been measured. */
export const FIRST_TILE_PIXELS = { viewport: 512 * 512, final: 256 * 256 };

/**
 * Tiles across and down for an image, so that no tile has more than `pixelsPerTile` pixels.
 * @param {number} width
 * @param {number} height
 * @param {number} pixelsPerTile
 * @returns {{ x: number, y: number }}
 */
export function tilesFor(width, height, pixelsPerTile) {
  const side = Math.min(TILE_PX.max, Math.max(TILE_PX.min, Math.sqrt(Math.max(pixelsPerTile, 1))));
  return {
    x: Math.max(1, Math.ceil(width / side)),
    y: Math.max(1, Math.ceil(height / side)),
  };
}

/**
 * The next tile size in pixels, from how long the last tile took. Moves towards the budget but
 * never more than doubles at a time (one fast tile is not proof), and shrinks hard when a tile ran
 * long (a slow tile is a warning).
 * @param {number} pixels pixels in the tile that was measured
 * @param {number} gpuMs how long it took
 * @param {number} budgetMs
 */
export function nextTilePixels(pixels, gpuMs, budgetMs) {
  const ms = Math.max(gpuMs, 1);
  const ideal = (pixels * budgetMs) / ms;
  const next = ms > budgetMs ? Math.min(ideal, pixels * 0.5) : Math.min(ideal, pixels * 2);
  return Math.min(TILE_PX.max ** 2, Math.max(TILE_PX.min ** 2, next));
}

/**
 * Clamp a requested output size to what this GPU can hold, keeping the aspect ratio.
 * @param {number} width
 * @param {number} height
 * @param {number} maxSide the smaller of MAX_RENDERBUFFER_SIZE, MAX_TEXTURE_SIZE and MAX_VIEWPORT_DIMS
 * @returns {{ width: number, height: number, clamped: boolean }}
 */
export function clampOutputSize(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale >= 1) return { width, height, clamped: false };
  return { width: Math.floor(width * scale), height: Math.floor(height * scale), clamped: true };
}

/** "about 3 min" style estimate of the time left, from progress so far. */
export function timeLeft(elapsedMs, progress) {
  if (!(progress > 0.02) || progress >= 1) return "";
  const s = (elapsedMs * (1 - progress)) / progress / 1000;
  if (s < 60) return `about ${Math.max(5, Math.round(s / 5) * 5)} s left`;
  if (s < 3600) return `about ${Math.round(s / 60)} min left`;
  return `about ${(s / 3600).toFixed(1)} h left`;
}
