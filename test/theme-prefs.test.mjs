// Theme presets and custom colours: cleaning stored settings and the contrast maths behind a custom palette.
import test from "node:test";
import assert from "node:assert/strict";
import { PRESETS, contrastRatio, deriveTheme, normalizeAppearance } from "../public/js/theme-prefs.js";

test("stored settings are cleaned, and anything unknown falls back to the default look", () => {
  assert.deepEqual(normalizeAppearance(null), { preset: null, custom: null, density: "comfortable" });
  assert.equal(normalizeAppearance({ preset: "midnight" }).preset, "midnight");
  assert.equal(normalizeAppearance({ preset: "nonsense" }).preset, null);
  assert.equal(normalizeAppearance({ preset: "custom" }).preset, null, "custom without colours is not usable");
  const custom = normalizeAppearance({ preset: "custom", custom: { bg: "#ABCDEF", ink: "#000000", accent: "#123456" }, density: "compact" });
  assert.deepEqual(custom, { preset: "custom", custom: { bg: "#abcdef", ink: "#000000", accent: "#123456" }, density: "compact" });
  assert.equal(normalizeAppearance({ custom: { bg: "red", ink: "#000", accent: "#123456" } }).custom, null);
  assert.equal(normalizeAppearance({ density: "tiny" }).density, "comfortable");
});

test("contrast follows WCAG: black on white is 21, equal colours are 1", () => {
  assert.equal(Math.round(contrastRatio("#000000", "#ffffff")), 21);
  assert.equal(contrastRatio("#336699", "#336699"), 1);
});

test("light and dark mode come from the background, and the accent is made readable as text", () => {
  assert.equal(deriveTheme({ bg: "#ffffff", ink: "#000000", accent: "#0b57d0" }).mode, "light");
  assert.equal(deriveTheme({ bg: "#0f1722", ink: "#e6edf5", accent: "#5aa9ff" }).mode, "dark");
  const pale = deriveTheme({ bg: "#ffffff", ink: "#111111", accent: "#ffe08a" });
  assert.ok(contrastRatio(pale.accentText, "#ffffff") >= 4.5, "a pale accent is darkened until it can be read");
  assert.ok(pale.warnings.some((w) => w.includes("accent")));
  assert.ok(deriveTheme({ bg: "#777777", ink: "#7a7a7a", accent: "#000000" }).warnings.some((w) => w.includes("Text")));
});

test("every preset has a readable text colour on its background", () => {
  for (const p of PRESETS) assert.ok(contrastRatio(p.colors.ink, p.colors.bg) >= 7, `${p.id} text contrast`);
  for (const p of PRESETS.filter((x) => !x.stock)) assert.ok(contrastRatio(deriveTheme(p.colors).accentText, p.colors.bg) >= 4.5, `${p.id} accent contrast`);
});
