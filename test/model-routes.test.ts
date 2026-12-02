import test from "node:test";
import assert from "node:assert/strict";
import { handleModelsApi } from "../src/models.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";
import { createFakeR2 } from "./helpers/fake-r2.ts";
import { SEED, profileFor, type Who } from "./helpers/request-api.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const GLB = new Uint8Array([...enc("glTF"), 2, 0, 0, 0, 20, 0, 0, 0, ...enc("mesh data")]);
const GLTF = enc(JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "Mug.bin" }], images: [{ uri: "tex/base.png" }] }));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function setup() {
  const { db, raw } = createTestDb({ beforeV2: SEED });
  const r2 = createFakeR2();
  const env = { DB: db, RENDERS: r2.bucket };
  async function fetchAs(who: Who, method: string, path: string, body?: BodyInit | object, headers: Record<string, string> = {}) {
    const url = new URL(`https://example.test${path}`);
    const plain = body !== undefined && !(body instanceof FormData) && !(body instanceof Uint8Array);
    const request = new Request(url, {
      method,
      headers: plain ? { "Content-Type": "application/json", ...headers } : headers,
      body: body === undefined ? undefined : plain ? JSON.stringify(body) : (body as BodyInit),
    });
    const res = await handleModelsApi(request, env, url, profileFor(who));
    assert.ok(res, `${method} ${path} was not handled`);
    return res;
  }
  return { fetchAs, r2, raw };
}

function upload(files: [Uint8Array, string][], fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append("paths", JSON.stringify(files.map(([, path]) => path)));
  for (const [bytes, path] of files) form.append("file", new File([bytes], path.split("/").pop()!));
  return form;
}

test("a multi-file glTF is stored with its folders and served back to the loader", async () => {
  const { fetchAs, r2 } = setup();
  const res = await fetchAs(
    "id",
    "POST",
    "/api/models",
    upload(
      [
        [GLTF, "Mug.gltf"],
        [new Uint8Array([1, 2, 3]), "Mug.bin"],
        [PNG, "tex/base.png"],
      ],
      { name: "Hero mug", scene: JSON.stringify({ parts: { Body: { finish: "fin-black" } } }) },
    ),
  );
  assert.equal(res.status, 201);
  const { model } = (await res.json()) as any;
  assert.equal(model.name, "Hero mug");
  assert.equal(model.format, "gltf");
  assert.equal(model.entry, "Mug.gltf");
  assert.equal(model.entry_url, `/api/models/${model.id}/files/Mug.gltf`);
  assert.deepEqual(model.scene, { parts: { Body: { finish: "fin-black" } } });
  assert.equal(model.can_edit, true);
  assert.deepEqual(
    [...r2.objects.keys()].sort(),
    ["Mug.bin", "Mug.gltf", "tex/base.png"].map((p) => `studio-models/${model.id}/files/${p}`),
  );

  const tex = await fetchAs("pd", "GET", `/api/models/${model.id}/files/tex/base.png`);
  assert.equal(tex.status, 200);
  assert.equal(tex.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await tex.arrayBuffer()), PNG);
  const etag = tex.headers.get("ETag")!;
  assert.equal((await fetchAs("pd", "GET", `/api/models/${model.id}/files/tex/base.png`, undefined, { "If-None-Match": etag })).status, 304);

  // Only files recorded for the model, never a path outside it.
  assert.equal((await fetchAs("pd", "GET", `/api/models/${model.id}/files/../thumb`)).status, 404);
  assert.equal((await fetchAs("pd", "GET", `/api/models/${model.id}/files/other.bin`)).status, 404);

  const list = (await (await fetchAs("sales", "GET", "/api/models")).json()) as any;
  assert.equal(list.models.length, 1);
  assert.equal(list.models[0].can_edit, false, "others can open but not change it");
  assert.equal(list.models[0].scene, undefined, "the list leaves scenes out");
});

test("uploads are checked: real model bytes, at least one model, no path tricks", async () => {
  const { fetchAs, r2 } = setup();
  const html = await fetchAs("pd", "POST", "/api/models", upload([[enc("<html><script>x</script>"), "page.obj"]]));
  assert.equal(html.status, 415);
  const texturesOnly = await fetchAs("pd", "POST", "/api/models", upload([[PNG, "base.png"]]));
  assert.equal(texturesOnly.status, 415);
  const escape = await fetchAs("pd", "POST", "/api/models", upload([[GLB, "../../evil.glb"]]));
  assert.equal(escape.status, 400);
  const dupe = await fetchAs("pd", "POST", "/api/models", upload([[GLB, "a.glb"], [GLB, "A.glb"]]));
  assert.equal(dupe.status, 400);
  const badScene = await fetchAs("pd", "POST", "/api/models", upload([[GLB, "a.glb"]], { scene: "[1,2]" }));
  assert.equal(badScene.status, 400);
  assert.equal(r2.objects.size, 0, "nothing stored for a refused upload");
});

test("only the person who saved a model, or an Admin, can rename, save its scene or delete it", async () => {
  const { fetchAs, r2 } = setup();
  const created = (await (await fetchAs("id", "POST", "/api/models", upload([[GLB, "Tumbler.glb"]]))).json()) as any;
  const id = created.model.id;
  assert.equal(created.model.name, "Tumbler", "named after the file when no name is given");

  assert.equal((await fetchAs("pd", "PATCH", `/api/models/${id}`, { name: "Mine now" })).status, 403);
  const renamed = (await (await fetchAs("id", "PATCH", `/api/models/${id}`, { name: "Tumbler 30oz", scene: { exposure: 1.2 } })).json()) as any;
  assert.equal(renamed.model.name, "Tumbler 30oz");
  assert.deepEqual(renamed.model.scene, { exposure: 1.2 });

  const thumb = await fetchAs("id", "PUT", `/api/models/${id}/thumb`, PNG);
  assert.equal(thumb.status, 200);
  assert.match(((await thumb.json()) as any).model.thumb_url, /\/thumb\?v=/);
  assert.equal((await fetchAs("pd", "GET", `/api/models/${id}/thumb`)).headers.get("Content-Type"), "image/png");
  assert.equal((await fetchAs("id", "PUT", `/api/models/${id}/thumb`, enc("<svg/>"))).status, 400);

  assert.equal((await fetchAs("pd", "DELETE", `/api/models/${id}`)).status, 403);
  assert.equal((await fetchAs("admin", "DELETE", `/api/models/${id}`)).status, 200);
  assert.equal(r2.objects.size, 0, "its files are deleted too");
  assert.equal((await fetchAs("id", "GET", `/api/models/${id}`)).status, 404);
});
