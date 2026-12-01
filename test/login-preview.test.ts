import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { isPublicPath } from "../src/auth-policy.ts";
// @ts-ignore plain JS module shared with the browser
import { PREVIEW_FINISHES, PREVIEW_GRAPHICS, PREVIEW_PRODUCTS } from "../public/js/login-preview-finishes.js";
// @ts-ignore plain JS module shared with the browser
import { finishRenderSpec } from "../public/js/finish-render-spec.js";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

/** Every same-site URL the sign-in page loads, following module imports (bare "three" via the import map). */
function loginPageUrls(): Set<string> {
  const html = readFileSync(join(PUBLIC, "login", "index.html"), "utf8");
  const urls = new Set<string>();
  for (const m of html.matchAll(/(?:src|href)="(\/[^"]*)"/g)) urls.add(m[1]);
  const importMap = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)![1]).imports as Record<string, string>;
  Object.values(importMap).forEach((u) => urls.add(u));
  const queue = [...urls].filter((u) => u.endsWith(".js") && u.startsWith("/js/"));
  while (queue.length) {
    const url = queue.shift()!;
    const source = readFileSync(join(PUBLIC, url), "utf8");
    for (const m of source.matchAll(/(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const next = posix.normalize(posix.join(posix.dirname(url), m[1]));
      if (!urls.has(next)) {
        urls.add(next);
        queue.push(next);
      }
    }
  }
  return urls;
}

test("everything the sign-in page loads is served to signed-out visitors", () => {
  const urls = loginPageUrls();
  assert.ok(urls.has("/js/login-preview-3d.js"), "3D preview is reachable from the page");
  assert.ok(urls.has("/js/product-models-3d.js"), "preview reuses the configurator models");
  for (const url of urls) assert.ok(isPublicPath(url), `${url} must be public`);
});

test("preview finishes resolve to render specs for their product", () => {
  for (const { slug } of PREVIEW_PRODUCTS) {
    const finishes = PREVIEW_FINISHES[slug];
    assert.ok(finishes.length >= 4, `${slug} has a few finishes to cycle`);
    assert.equal(new Set(finishes.map((f: { slug: string }) => f.slug)).size, finishes.length, `${slug} slugs are unique`);
    assert.ok(PREVIEW_GRAPHICS[slug]?.templateKey, `${slug} has a logo application`);
    for (const finish of finishes) {
      const spec = finishRenderSpec(finish, slug, null, finish.override ?? null);
      assert.match(spec.color, /^#[0-9a-f]{6}$/i, `${finish.slug} has a colour`);
      assert.ok(finish.colour && finish.name, `${finish.slug} has a caption`);
    }
  }
});

test("mirror and plated sample finishes render as bare metal", () => {
  const mirror = PREVIEW_FINISHES.stainless_steel.find((f: { slug: string }) => f.slug === "mirror");
  assert.equal(finishRenderSpec(mirror, "stainless_steel").metalness, 1);
  const rose = PREVIEW_FINISHES.stainless_steel.find((f: { slug: string }) => f.slug === "rose-pvd");
  assert.equal(finishRenderSpec(rose, "stainless_steel", null, rose.override).color, "#e3b19c");
});
