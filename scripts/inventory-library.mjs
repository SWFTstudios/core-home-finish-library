#!/usr/bin/env node
/**
 * Inventory a Finish Library source folder (SOLIDWORKS / Visualize exports,
 * texture maps, HDRIs, renders, spreadsheets) before anything is imported.
 *
 * Read-only: it never moves, renames or uploads files. It sorts every file by
 * kind and material, matches renders / appearances / texture maps to catalog
 * finishes, and writes a manifest so the team can see what is there and what
 * is missing.
 *
 * Usage:
 *   npm run library:inventory                         # reads ./finish-library-source (git-ignored)
 *   npm run library:inventory -- "/path/to/Finish_Library"
 *   npm run library:inventory -- --from-list r2-listing.json --prefix Finish_Library/
 *   npm run library:inventory -- <folder> --out <file> --no-write
 *
 * --from-list reads a bucket listing instead of a folder (names and sizes are all
 * it needs, so the multi-GB dump is never downloaded): a JSON array of
 * { key | path, size }, a Cloudflare API response ({ result: [...] }) or
 * `rclone lsjson -R` output ({ Path, Size, IsDir }).
 *
 * The manifest is written to data/private/ (git-ignored) because the source dump
 * holds client briefs and this repository is public. Known client names are
 * replaced with [client] and every file is tagged `client` or `internal`.
 * Share it through the private R2 bucket, not git.
 *
 * See docs/14-solidworks-visualize-parity.md.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KIND_GROUP, buildInventory } from "./lib/library-inventory.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const VALUE_FLAGS = ["--out", "--from-list", "--prefix"];
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUE_FLAGS.includes(args[i - 1])));

const fromList = option("--from-list", null);
const prefix = option("--prefix", "");
const source = path.resolve(fromList ?? positional[0] ?? path.join(ROOT, "finish-library-source"));
const out = path.resolve(ROOT, option("--out", "data/private/library-inventory.json"));

if (fromList && !fs.existsSync(source)) {
  console.error(`Listing not found: ${source}`);
  process.exit(1);
}
if (!fromList && (!fs.existsSync(source) || !fs.statSync(source).isDirectory())) {
  console.error(`Folder not found: ${source}`);
  console.error('Copy the Finish Library folder to ./finish-library-source, or pass its path: npm run library:inventory -- "/path/to/Finish Library"');
  process.exit(1);
}

function walk(dir, base = dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, acc);
    else if (entry.isFile()) acc.push({ path: path.relative(base, full).split(path.sep).join("/"), size: fs.statSync(full).size });
  }
  return acc;
}

function readListing(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const items = Array.isArray(raw) ? raw : raw.result ?? raw.objects ?? [];
  return items
    .filter((o) => !o.IsDir)
    .map((o) => ({ path: String(o.key ?? o.path ?? o.Path ?? ""), size: Number(o.size ?? o.Size ?? 0) }))
    .filter((o) => o.path && !o.path.endsWith("/") && o.path.startsWith(prefix))
    .map((o) => ({ ...o, path: o.path.slice(prefix.length) }));
}

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "public", "api", "catalog.json"), "utf8"));
const files = fromList ? readListing(source) : walk(source);
const inventory = buildInventory(files, catalog.finishes ?? []);

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
console.log(`\nFinish Library inventory — ${path.basename(source)}`);
console.log(`${inventory.totals.files} files, ${mb(inventory.totals.bytes)} (${inventory.totals.ignored} system files skipped)\n`);

const groupOrder = [...new Set(Object.values(KIND_GROUP))];
console.log("By type");
for (const group of groupOrder) {
  const g = inventory.byGroup[group];
  if (g) console.log(`  ${group.padEnd(24)} ${String(g.files).padStart(5)}  ${mb(g.bytes).padStart(10)}`);
}

console.log("\nBy sensitivity (client = private bucket only)");
for (const [k, n] of Object.entries(inventory.bySensitivity)) console.log(`  ${k.padEnd(24)} ${String(n).padStart(5)}`);

console.log("\nBy material");
for (const [m, n] of Object.entries(inventory.byMaterial)) console.log(`  ${m.padEnd(24)} ${String(n).padStart(5)}`);

console.log("\nCatalog finishes with at least one matching file");
for (const [m, c] of Object.entries(inventory.finishCoverage)) {
  console.log(`  ${m.padEnd(24)} ${String(c.withAssets).padStart(3)} / ${c.finishes}`);
}
if (inventory.duplicates.length) {
  const wasted = inventory.duplicates.reduce((sum, d) => sum + d.size * (d.paths.length - 1), 0);
  console.log(`\n${inventory.duplicates.length} files stored more than once (${mb(wasted)} of copies; see manifest "duplicates").`);
}
if (inventory.unmatchedAppearances.length) {
  console.log(`\n${inventory.unmatchedAppearances.length} appearance / material files did not match a catalog finish name (see manifest).`);
}

if (!flag("--no-write")) {
  const manifest = {
    comment:
      "Generated by npm run library:inventory. Paths are relative to the source folder, client names redacted. Private: share via the core-home-finish-source R2 bucket, not git.",
    source: fromList ? `${path.basename(source)}${prefix ? ` (${prefix})` : ""}` : path.basename(source),
    generatedAt: new Date().toISOString(),
    ...inventory,
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`\nWrote ${path.relative(ROOT, out)}`);
}
