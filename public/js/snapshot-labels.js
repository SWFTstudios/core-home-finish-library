/**
 * Labels for 3D snapshots: the camera angle in words and the finishes, graphic and material in the
 * picture, so a snapshot attached to a render request can't be misread. Pure, so it is unit tested in
 * Node (test/snapshot-labels.test.mjs). Used by the configurator, the request form and the read view.
 *
 * Angles: azimuth is degrees around the product from its front (the logo side), positive when the
 * camera has moved to the right of someone facing the front; elevation is degrees above level.
 */

/** Degrees around the product from its front, from a camera offset (x, z) and the front's angle. */
export function azimuthFrom(x, z, frontDeg) {
  const deg = (Math.atan2(x, z) * 180) / Math.PI - frontDeg;
  return Math.round(((((deg + 180) % 360) + 360) % 360) - 180);
}

/** Degrees above level, from a camera offset (x, y, z). */
export function elevationFrom(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return Math.round((Math.asin(Math.max(-1, Math.min(1, y / len))) * 180) / Math.PI);
}

/** "Front", "Front-right", "Right side", "Back-left", "Back"… */
export function sideLabel(azimuth) {
  const a = Math.abs(azimuth);
  const side = azimuth > 0 ? "right" : "left";
  if (a <= 15) return "Front";
  if (a <= 65) return `Front-${side}`;
  if (a <= 115) return `${side === "right" ? "Right" : "Left"} side`;
  if (a <= 165) return `Back-${side}`;
  return "Back";
}

/** "eye level", "slightly above", "from above", "from below". */
export function heightLabel(elevation) {
  if (elevation < -10) return "from below";
  if (elevation <= 10) return "eye level";
  if (elevation <= 30) return "slightly above";
  return "from above";
}

/** The angle in words with exact numbers, e.g. "Front-right, slightly above (32° right, 18° up)". */
export function angleLabel(camera) {
  if (!camera || typeof camera.azimuth !== "number") return null;
  const { azimuth, elevation = 0 } = camera;
  const around = azimuth === 0 ? "0°" : `${Math.abs(azimuth)}° ${azimuth > 0 ? "right" : "left"}`;
  const up = elevation === 0 ? "level" : `${Math.abs(elevation)}° ${elevation > 0 ? "up" : "down"}`;
  return `${sideLabel(azimuth)}, ${heightLabel(elevation)} (${around}, ${up})`;
}

/** Caption lines for a snapshot's details (meta as stored with the file). */
export function snapshotCaption(meta) {
  if (!meta || typeof meta !== "object") return [];
  const finishes = [
    meta.body?.name ? `Body: ${meta.body.name}` : null,
    meta.logo?.name ? `Logo: ${meta.logo.name}` : null,
    meta.graphic?.label ? `Graphic: ${meta.graphic.label}` : null,
  ].filter(Boolean);
  const what = [meta.product, meta.material?.label, meta.view === "2d" ? "2D view" : meta.view === "3d" ? "3D view" : null].filter(Boolean);
  return [angleLabel(meta.camera), finishes.join(" · ") || null, what.join(" · ") || null].filter(Boolean);
}

/** Parse stored meta (a JSON string or an object); anything else is null. */
export function parseMeta(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
