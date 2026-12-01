// The parsers behind `npm run verify` (dead-export check and docs check) are regex based, so pin their behaviour.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { apiSegments, checkMarkdown } from "../scripts/check-docs.mjs";
import { exportsOf, importsOf } from "../scripts/check-dead-code.mjs";

test("exportsOf finds declarations, lists and type exports, and ignores comments", () => {
  const code = `
// export const hidden = 1;
export const A = 1;
export async function b() {}
export type C = string;
export interface D {}
export { e, f as g };
const notExported = 1;
`;
  assert.deepEqual([...exportsOf(code)].sort(), ["A", "C", "D", "b", "e", "g"]);
});

test("importsOf reads named, namespace, type, re-export and dynamic imports", () => {
  const code = `
import { a, b as c } from "./x.js";
import type { T } from "./types";
import * as ns from "./ns.js";
export { r } from "./re.js";
const lazy = await import("./lazy.js");
import "./side-effect.js";
import def, { z } from "./mixed.js";
`;
  const by = Object.fromEntries(importsOf(code).map((i) => [i.spec, i.names]));
  assert.deepEqual([...by["./x.js"]], ["a", "b"]);
  assert.deepEqual([...by["./types"]], ["T"]);
  assert.equal(by["./ns.js"], "*");
  assert.deepEqual([...by["./re.js"]], ["r"]);
  assert.equal(by["./lazy.js"], "*");
  assert.equal(by["./side-effect.js"].size, 0);
  assert.deepEqual([...by["./mixed.js"]].sort(), ["default", "z"]);
});

test("checkMarkdown flags missing paths and links but skips globs, urls and code fences", () => {
  const md = [
    "[ok](../package.json) [bad](./nope.md) [web](https://example.com) [anchor](#top)",
    "`src/index.ts` `src/missing-file.ts` `public/js/*.js` `src/index.ts:12`",
    "```",
    "`src/also-missing.ts`",
    "```",
  ].join("\n");
  const problems = checkMarkdown(fileURLToPath(new URL("../docs/x.md", import.meta.url)), md);
  assert.deepEqual(problems, ["docs/x.md: broken link (./nope.md)", "docs/x.md: missing path `src/missing-file.ts`"]);
});

test("apiSegments keeps fixed segments and drops parameters and wildcards", () => {
  const [route] = apiSegments("`POST /api/requests/:id/items/:itemId/expand-palette`");
  assert.deepEqual(route.segments, ["requests", "items", "expand-palette"]);
  assert.deepEqual(apiSegments("`/api/auth/*`")[0].segments, ["auth"]);
});
