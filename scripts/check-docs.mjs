// Docs check: keeps the written docs honest about the code.
//
//   1. Every relative Markdown link points to a file that exists.
//   2. Every backticked repo path (src/…, public/…, migrations/…, scripts/…, test/…, docs/…) exists.
//   3. Every /api/… route written in docs/08-api-reference.md is still found in src/ (each fixed segment of the path).
//
// Usage: node scripts/check-docs.mjs   (exit 1 with a list of problems). Part of `npm run verify`.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const API_DOC = "docs/08-api-reference.md";
const REPO_PREFIXES = ["src/", "public/", "migrations/", "scripts/", "test/", "docs/"];
const SKIP_DIRS = new Set(["node_modules", ".wrangler", "qa-shots", ".git", "reference", "inspiration", "data"]);

function walk(dir, test, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, test, out);
    else if (test(full)) out.push(full);
  }
  return out;
}

const rel = (p) => relative(ROOT, p).split("\\").join("/");
const stripFences = (md) => md.replace(/^```[\s\S]*?^```/gm, (block) => block.replace(/[^\n]/g, ""));

/** Problems for one Markdown file: broken links and missing backticked paths. */
export function checkMarkdown(file, md) {
  const problems = [];
  const text = stripFences(md);
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1].split("#")[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/")) continue;
    if (!existsSync(resolve(dirname(file), decodeURIComponent(target)))) problems.push(`${rel(file)}: broken link (${m[1]})`);
  }
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    let p = m[1].trim().replace(/^\.\//, "");
    if (!REPO_PREFIXES.some((x) => p.startsWith(x))) continue;
    p = p.replace(/[:#]\d[\d,-]*$/, "").replace(/[.,;]+$/, "");
    if (/[\s*<>{}…]|\.\.\./.test(p)) continue;
    if (!existsSync(join(ROOT, p))) problems.push(`${rel(file)}: missing path \`${p}\``);
  }
  return problems;
}

/** Fixed (non-parameter) segments of every /api/ path mentioned in the API reference. */
export function apiSegments(md) {
  const out = [];
  for (const m of md.matchAll(/\/api\/[A-Za-z0-9_\-/:.{}*…]+/g)) {
    const path = m[0].replace(/[.:]+$/, "").split("…")[0];
    const segments = path
      .split("/")
      .slice(2)
      .filter((s) => s && !s.startsWith(":") && !s.startsWith("{") && !s.includes("*") && !s.includes("."));
    out.push({ path: m[0], segments });
  }
  return out;
}

export function checkApiDoc() {
  const file = join(ROOT, API_DOC);
  if (!existsSync(file)) return [];
  const srcText = walk(join(ROOT, "src"), (f) => f.endsWith(".ts")).map((f) => readFileSync(f, "utf8")).join("\n");
  const problems = [];
  const seen = new Set();
  for (const { path, segments } of apiSegments(readFileSync(file, "utf8"))) {
    for (const s of segments) {
      const key = `${path}|${s}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!new RegExp(`(^|[^A-Za-z0-9-])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9-])`).test(srcText)) {
        problems.push(`${API_DOC}: "${s}" from ${path} is not found in src/`);
      }
    }
  }
  return problems;
}

export function checkAll() {
  const mdFiles = [
    ...["README.md", "INSTRUCTIONS.md", "PROJECT.md"].map((f) => join(ROOT, f)).filter(existsSync),
    ...walk(join(ROOT, "docs"), (f) => f.endsWith(".md")),
  ];
  return [...mdFiles.flatMap((f) => checkMarkdown(f, readFileSync(f, "utf8"))), ...checkApiDoc()];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkAll();
  if (problems.length) {
    console.log(`check-docs: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
    process.exit(process.argv.includes("--list") ? 0 : 1);
  }
  console.log("check-docs: links, paths and API routes all resolve.");
}
