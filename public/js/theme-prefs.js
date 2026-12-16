// Appearance: theme presets, custom colours and spacing. Applied on every page by the navbar, kept in
// localStorage so the page paints right away, and saved to the person's profile (/api/me/appearance)
// so it follows them to other browsers. Spec: docs/21-appearance.md.

const STORAGE_KEY = "luminaAppearance";
const SYNCED_KEY = "luminaAppearanceSynced";
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * "gallery" and "charcoal" are the stock light and dark looks (defined in lumina-finish.css). Every other
 * preset gives three colours, and the rest of the palette is derived from them in CSS.
 */
export const PRESETS = [
  { id: "gallery", name: "Gallery", note: "Ivory and gold. The default light look.", stock: "light", colors: { bg: "#f4f1eb", ink: "#1d1b18", accent: "#b1872d" } },
  { id: "charcoal", name: "Charcoal", note: "Graphite and gold. The default dark look.", stock: "dark", colors: { bg: "#161616", ink: "#ececec", accent: "#ebbb53" } },
  { id: "midnight", name: "Midnight", note: "Deep navy with a bright blue accent.", colors: { bg: "#0f1722", ink: "#e6edf5", accent: "#5aa9ff" } },
  { id: "forest", name: "Forest", note: "Soft sage with a green accent.", colors: { bg: "#eef2ea", ink: "#1b2a1f", accent: "#3f7d4e" } },
  { id: "ocean", name: "Ocean", note: "Cool mist with a teal accent.", colors: { bg: "#eaf2f5", ink: "#0f2630", accent: "#1f7a99" } },
  { id: "rose", name: "Rose", note: "Warm blush with a berry accent.", colors: { bg: "#f7eeee", ink: "#2b1b1d", accent: "#b04058" } },
  { id: "paper", name: "High contrast", note: "White and black with a strong blue accent.", colors: { bg: "#ffffff", ink: "#000000", accent: "#0b57d0" } },
];

export const DEFAULT_CUSTOM = { bg: "#f4f1eb", ink: "#1d1b18", accent: "#b1872d" };
const DENSITIES = ["comfortable", "compact"];

/** A clean settings object from anything (stored text, a server reply). Unknown values fall back to the default look. */
export function normalizeAppearance(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const known = r.preset === "custom" || PRESETS.some((p) => p.id === r.preset);
  const c = r.custom && typeof r.custom === "object" ? r.custom : null;
  const custom = c && HEX.test(c.bg) && HEX.test(c.ink) && HEX.test(c.accent) ? { bg: c.bg.toLowerCase(), ink: c.ink.toLowerCase(), accent: c.accent.toLowerCase() } : null;
  const preset = known && (r.preset !== "custom" || custom) ? r.preset : null;
  return { preset, custom, density: DENSITIES.includes(r.density) ? r.density : "comfortable" };
}

export function loadAppearance() {
  try {
    return normalizeAppearance(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"));
  } catch {
    return normalizeAppearance(null);
  }
}

function saveLocal(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

const channel = (v) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const toHex = (parts) => `#${parts.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, t) => {
  const x = rgb(a);
  const y = rgb(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
};

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * What the page needs from three colours: light or dark mode (from the background), an accent that is
 * readable as text on the background (pulled toward the text colour until it reaches 4.5:1), and the
 * ink that sits on top of it. `warnings` lists contrast problems with the colours as chosen.
 */
export function deriveTheme({ bg, ink, accent }) {
  const mode = luminance(bg) < 0.25 ? "dark" : "light";
  let accentText = accent;
  for (let t = 0.1; contrastRatio(accentText, bg) < 4.5 && t <= 1; t += 0.1) accentText = mix(accent, ink, t);
  const onAccent = contrastRatio("#ffffff", accentText) >= contrastRatio("#000000", accentText) ? "#ffffff" : "#000000";
  const warnings = [];
  if (contrastRatio(ink, bg) < 4.5) warnings.push("Text and background are too close to read comfortably.");
  if (contrastRatio(accent, bg) < 3) warnings.push("The accent is hard to see on this background, so it is darkened or lightened where it is used as text.");
  return { mode, accentText, onAccent, warnings };
}

/** The three colours a state uses, or null for the stock looks. */
function colorsFor(state) {
  if (state.preset === "custom") return state.custom;
  const preset = PRESETS.find((p) => p.id === state.preset);
  return preset && !preset.stock ? preset.colors : null;
}

let applying = false;

function setMode(mode) {
  document.documentElement.dataset.luminaTheme = mode;
  localStorage.setItem("luminaTheme", mode);
  applying = true;
  document.dispatchEvent(new CustomEvent("lumina-theme-change", { detail: { mode, source: "appearance" } }));
  applying = false;
}

/** Paint a state on this page: the mode, the palette variables and the spacing. Nothing is saved. */
export function applyAppearance(state) {
  const root = document.documentElement;
  const colors = colorsFor(state);
  if (colors) {
    const t = deriveTheme(colors);
    root.dataset.luminaPalette = state.preset;
    root.style.setProperty("--pal-bg", colors.bg);
    root.style.setProperty("--pal-ink", colors.ink);
    root.style.setProperty("--pal-accent", colors.accent);
    root.style.setProperty("--pal-accent-text", t.accentText);
    root.style.setProperty("--pal-on-accent", t.onAccent);
    setMode(t.mode);
  } else {
    delete root.dataset.luminaPalette;
    for (const v of ["--pal-bg", "--pal-ink", "--pal-accent", "--pal-accent-text", "--pal-on-accent"]) root.style.removeProperty(v);
    const stock = PRESETS.find((p) => p.id === state.preset)?.stock;
    if (stock) setMode(stock);
  }
  if (state.density === "compact") root.dataset.luminaDensity = "compact";
  else delete root.dataset.luminaDensity;
}

/** Show a state on this page and keep it in this browser. Returns the cleaned state. Nothing is sent to the server. */
export function previewAppearance(state) {
  const clean = normalizeAppearance(state);
  saveLocal(clean);
  applyAppearance(clean);
  return clean;
}

/** Save a state to the profile so it follows the person to other browsers. */
export async function saveAppearance(state) {
  const res = await fetch("/api/me/appearance", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(normalizeAppearance(state)),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Could not save your appearance.");
}

/** Back to the default look, here and on the profile. */
export async function resetAppearance() {
  localStorage.removeItem(STORAGE_KEY);
  applyAppearance(normalizeAppearance(null));
  setMode(window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const res = await fetch("/api/me/appearance", { method: "DELETE" });
  if (!res.ok) throw new Error("Could not reset your appearance.");
}

/** Once per browser session, pick up what was saved on the profile (from another device) and apply it. */
export async function syncAppearanceFromProfile() {
  if (sessionStorage.getItem(SYNCED_KEY)) return;
  try {
    const res = await fetch("/api/me/appearance", { headers: { Accept: "application/json" } });
    if (!res.ok) return;
    sessionStorage.setItem(SYNCED_KEY, "1");
    const { appearance } = await res.json();
    if (!appearance) return;
    const clean = normalizeAppearance(appearance);
    if (JSON.stringify(clean) === JSON.stringify(loadAppearance())) return;
    saveLocal(clean);
    applyAppearance(clean);
  } catch {
    /* offline or signed out: the copy in this browser is used */
  }
}

/** The navbar's light/dark switch was used: leave any palette and go back to the stock look for that mode. */
if (typeof document !== "undefined") document.addEventListener("lumina-theme-change", (event) => {
  if (applying || event.detail?.source === "appearance") return;
  const state = loadAppearance();
  if (!state.preset) return;
  const next = { ...state, preset: null };
  saveLocal(next);
  applyAppearance(next);
  setMode(event.detail.mode);
  fetch("/api/me/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) }).catch(() => {});
});
