// Dead-export check: lists every export under src/ and public/js/ that no other file imports.
//
//   node scripts/check-dead-code.mjs          fail (exit 1) if an unused export is not allowlisted
//   node scripts/check-dead-code.mjs --list   print every finding and exit 0 (work queue)
//
// "Imported" means a static or dynamic import in src/, public/ (JS and HTML), scripts/ or test/. An export used only by
// a test file is reported separately as "test-only"; those must be listed in ALLOWLIST with a reason, so the list of
// code that exists just for tests stays short and deliberate. Re-exports (`export { x } from`) count as an import.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// "path#exportName": reason. Keep this short; every entry needs a real reason.
const ALLOWLIST = {
  // Pure rules and constants that the app uses in their own file and the tests check directly.
  "public/js/dashboard-stats.js#addBusinessDays": "tested directly in test/dashboard-stats.test.mjs",
  "public/js/feedback.js#IMAGE_TYPES": "tested directly in test/feedback-widget.test.mjs",
  "public/js/feedback.js#MAX_FILES": "tested directly in test/feedback-widget.test.mjs",
  "public/js/feedback.js#MAX_FILE_BYTES": "tested directly in test/feedback-widget.test.mjs",
  "public/js/feedback.js#acceptFiles": "tested directly in test/feedback-widget.test.mjs",
  "public/js/feedback.js#nameFor": "tested directly in test/feedback-widget.test.mjs",
  "src/feedback.ts#cleanNote": "tested directly in test/feedback.test.ts",
  "src/feedback.ts#cleanPagePath": "tested directly in test/feedback.test.ts",
  "src/feedback.ts#noteEmail": "tested directly in test/feedback.test.ts",
  "public/js/finish-albedo.js#delightStrip": "tested directly in test/finish-albedo.test.mjs",
  "public/js/finish-wheel.js#FOCUS_DEG": "tested directly in test/finish-wheel.test.mjs",
  "public/js/studio/studio-render-budget.js#TILE_PX": "tested directly in test/studio-render-budget.test.mjs",
  "public/js/finish-wheel.js#MIN_SWATCH": "tested directly in test/finish-wheel.test.mjs",
  "public/js/finish-wheel.js#WHEEL_RATIOS": "tested directly in test/finish-wheel.test.mjs",
  "public/js/finish-wheel.js#nearestIndex": "tested directly in test/finish-wheel.test.mjs",
  "public/js/finish-wheel.js#wheelSlot": "tested directly in test/finish-wheel.test.mjs",
  "public/js/graphic-application-spec.js#contrastInk": "tested directly in test/graphic-application-spec.test.mjs",
  "public/js/icons.js#ICONS": "tested directly in test/icons.test.mjs",
  "public/js/image-sizing.js#extensionOf": "tested directly in test/image-sizing.test.mjs",
  "public/js/people-picker.js#companyEmail": "tested directly in test/people-picker.test.mjs",
  "public/js/product-profiles.js#surfaceRadius": "tested directly in test/graphic-application-spec.test.mjs",
  "public/js/studio/studio-academy-model.js#RANKS": "tested directly in test/studio-academy-model.test.mjs",
  "public/js/studio/studio-academy-model.js#azimuth": "tested directly in test/studio-academy-model.test.mjs",
  "public/js/studio/studio-academy-model.js#cameraDistance": "tested directly in test/studio-academy-model.test.mjs",
  "public/js/studio/studio-academy-model.js#viewName": "tested directly in test/studio-academy-model.test.mjs",
  "public/js/snapshot-labels.js#angleLabel": "tested directly in test/snapshot-labels.test.mjs",
  "public/js/snapshot-labels.js#heightLabel": "tested directly in test/snapshot-labels.test.mjs",
  "public/js/snapshot-labels.js#sideLabel": "tested directly in test/snapshot-labels.test.mjs",
  "public/js/theme-prefs.js#contrastRatio": "tested directly in test/theme-prefs.test.mjs",
  "public/js/theme-prefs.js#normalizeAppearance": "tested directly in test/theme-prefs.test.mjs",
  "src/appearance.ts#cleanAppearance": "tested directly in test/appearance.test.ts",
  "src/dev-issues.ts#ALERT_TAG": "tested directly in test/dev-issues.test.ts (the Outlook rule matches it)",
  "src/dev-issues.ts#detectIssues": "tested directly in test/dev-issues.test.ts",
  "src/dev-issues.ts#issueEmail": "tested directly in test/dev-issues.test.ts",
  "src/folders.ts#MAX_FOLDER_NAME": "tested directly in test/folders.test.ts",
  "src/folders.ts#cleanFolderItem": "tested directly in test/folders.test.ts",
  "src/folders.ts#cleanFolderName": "tested directly in test/folders.test.ts",
  "src/render-request-schema.ts#ITEM_FIELDS": "tested directly in test/render-request-schema.test.ts",
  "src/render-request-schema.ts#SubmitItem": "tested directly in test/render-request-schema.test.ts",
  "src/render-request-schema.ts#isDate": "tested directly in test/render-request-schema.test.ts",
  "src/render-request-schema.ts#normalizeHex": "tested directly in test/render-request-schema.test.ts",
  "src/request-changes.ts#colorwaysText": "tested directly in test/request-changes.test.ts",
  "src/request-files.ts#FILE_TYPES": "tested directly in test/request-files.test.ts",
  "src/request-files.ts#contentDisposition": "tested directly in test/request-files.test.ts",
  "src/request-people.ts#maxLevel": "tested directly in test/request-people.test.ts",
  "src/request-people.ts#notificationCopy": "tested directly in test/request-people.test.ts",
  "src/usage-meter.ts#routeName": "pure naming rule, tested directly",
  "src/usage-meter.ts#countBody": "stream byte counting, tested directly",
};

const CHECKED_DIRS = ["src", "public/js"];
const SCANNED_DIRS = ["src", "public", "scripts", "test"];
const SKIP = new Set(["node_modules", "vendor", ".wrangler", "qa-shots"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const rel = (p) => relative(ROOT, p).split("\\").join("/");

function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:'"`\\])\/\/.*$/gm, "$1");
}

/** Names a file exports, from `export function X`, `export const X`, `export { a, b as c }`, etc. */
export function exportsOf(code) {
  const text = stripComments(code);
  const names = new Set();
  for (const m of text.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop().replace(/^type\s+/, "");
      if (name) names.add(name);
    }
  }
  return names;
}

/** [{ spec, names: Set | "*" }] for every import or re-export in a file. */
export function importsOf(code) {
  const text = stripComments(code);
  const found = [];
  for (const m of text.matchAll(/(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*["']([^"']+)["']/g)) {
    const clause = m[2].trim();
    if (clause.startsWith("*")) {
      found.push({ spec: m[3], names: "*" });
      continue;
    }
    const names = new Set();
    const brace = clause.match(/\{([^}]*)\}/);
    if (brace) {
      for (const part of brace[1].split(",")) {
        const original = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0];
        if (original) names.add(original);
      }
    }
    if (/^[A-Za-z_$]/.test(clause)) names.add("default");
    found.push({ spec: m[3], names });
  }
  for (const m of text.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) found.push({ spec: m[1], names: "*" });
  for (const m of text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) found.push({ spec: m[1], names: new Set() });
  return found;
}

function resolveSpec(fromFile, spec) {
  if (!spec.startsWith(".") && !spec.startsWith("/")) return null;
  const base = spec.startsWith("/") ? join(ROOT, "public", spec) : resolve(dirname(fromFile), spec);
  return [base, `${base}.ts`, `${base}.js`, `${base}.mjs`, join(base, "index.ts"), join(base, "index.js")];
}

export function findDeadExports() {
  const files = SCANNED_DIRS.flatMap((d) => walk(join(ROOT, d))).filter((f) => /\.(ts|js|mjs|html)$/.test(f) && !f.endsWith(".d.ts"));
  const used = new Map(); // "relpath#name" -> { code: bool, test: bool }
  const mark = (key, fromFile) => {
    const entry = used.get(key) ?? { code: false, test: false };
    if (rel(fromFile).startsWith("test/")) entry.test = true;
    else entry.code = true;
    used.set(key, entry);
  };
  const allExports = [];
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    let code = raw;
    if (file.endsWith(".html")) code = [...raw.matchAll(/<script[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
    for (const imp of importsOf(code)) {
      const candidates = resolveSpec(file, imp.spec);
      if (!candidates) continue;
      const target = candidates.find((c) => {
        try { return statSync(c).isFile(); } catch { return false; }
      });
      if (!target) continue;
      if (imp.names === "*") {
        for (const name of exportsOf(readFileSync(target, "utf8"))) mark(`${rel(target)}#${name}`, file);
      } else {
        for (const name of imp.names) mark(`${rel(target)}#${name}`, file);
      }
    }
    if (CHECKED_DIRS.some((d) => rel(file).startsWith(`${d}/`)) && !file.endsWith(".html")) {
      for (const name of exportsOf(raw)) allExports.push({ file: rel(file), name });
    }
  }
  const unused = [];
  const testOnly = [];
  for (const { file, name } of allExports) {
    const key = `${file}#${name}`;
    if (key in ALLOWLIST) continue;
    const u = used.get(key);
    if (!u) unused.push(key);
    else if (!u.code) testOnly.push(key);
  }
  return { unused: unused.sort(), testOnly: testOnly.sort() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { unused, testOnly } = findDeadExports();
  const list = process.argv.includes("--list");
  if (unused.length) console.log(`Unused exports (${unused.length}): remove the code, or drop "export" if it is only used in its own file:\n  ${unused.join("\n  ")}`);
  if (testOnly.length) console.log(`\nExports used only by tests (${testOnly.length}): drop "export" and test through a public function, or add to ALLOWLIST with a reason:\n  ${testOnly.join("\n  ")}`);
  const bad = unused.length + testOnly.length;
  if (!bad) console.log("check-dead-code: no unused exports.");
  process.exit(bad && !list ? 1 : 0);
}
