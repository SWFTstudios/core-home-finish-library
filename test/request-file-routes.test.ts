import test from "node:test";
import assert from "node:assert/strict";
import { newDraft, setup } from "./helpers/request-api.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const fakeImage = (sig: number[], extra = "image data") =>
  new Uint8Array([...sig, ...new TextEncoder().encode(extra)]);

function form(fields: Record<string, string | null>, files: Record<string, [Uint8Array, string, string?]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== null) f.append(k, v);
  for (const [k, [bytes, name, type]] of Object.entries(files)) f.append(k, new File([bytes], name, { type: type ?? "" }));
  return f;
}

async function itemIn(call: ReturnType<typeof setup>["call"], requestId: string, name = "Mug") {
  return (await call("pd", "POST", `/api/requests/${requestId}/items`, { name, arrangement: "single", packaging_needed: "no" })).body.item
    .id as string;
}

test("an uploaded image and its thumbnail are stored under the request and served back", async () => {
  const { call, fetchAs, r2 } = setup();
  const id = await newDraft(call);
  const itemId = await itemIn(call, id);
  const full = fakeImage(PNG, "full-size");
  const thumb = fakeImage([0xff, 0xd8, 0xff, 0xe0], "thumb");

  const res = await fetchAs(
    "pd",
    "POST",
    `/api/requests/${id}/assets`,
    form(
      { kind: "item_image", item_id: itemId, width: "2400", height: "1800" },
      { file: [full, "C:\\Users\\pat\\Mug front.png", "image/png"], thumb: [thumb, "thumb.jpg", "image/jpeg"] },
    ),
  );
  assert.equal(res.status, 201);
  const { asset } = (await res.json()) as any;
  assert.equal(asset.filename, "Mug front.png");
  assert.equal(asset.mime, "image/png");
  assert.equal(asset.width, 2400);
  assert.equal(asset.has_file, 1);
  assert.equal(asset.has_thumb, 1);
  assert.equal(asset.r2_key, undefined, "storage keys stay private");
  assert.deepEqual([...r2.objects.keys()].sort(), [`requests/${id}/${asset.id}-thumb.jpg`, `requests/${id}/${asset.id}.png`]);

  const got = await fetchAs("pd", "GET", `/api/assets/${asset.id}`);
  assert.equal(got.status, 200);
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), full);
  assert.equal(got.headers.get("Content-Type"), "image/png");
  assert.match(got.headers.get("Cache-Control") ?? "", /^private/);
  assert.match(got.headers.get("Content-Disposition") ?? "", /^inline; filename="Mug front.png"/);

  const small = await fetchAs("pd", "GET", `/api/assets/${asset.id}?size=thumb`);
  assert.deepEqual(new Uint8Array(await small.arrayBuffer()), thumb);
  assert.equal(small.headers.get("Content-Type"), "image/jpeg");

  const etag = got.headers.get("ETag")!;
  assert.equal((await fetchAs("pd", "GET", `/api/assets/${asset.id}`, undefined, { "If-None-Match": etag })).status, 304);

  // The item shows its image, and it counts towards submitting.
  const item = (await call("pd", "GET", `/api/requests/${id}/items/${itemId}`)).body.item;
  assert.equal(item.assets[0].id, asset.id);
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" })).status, 200);
});

test("files follow the request's access: drafts private, view can open, no access gets 404", async () => {
  const { call, fetchAs } = setup();
  const id = await newDraft(call);
  const itemId = await itemIn(call, id);
  const up = await fetchAs("pd", "POST", `/api/requests/${id}/assets`, form({ kind: "item_image", item_id: itemId }, { file: [fakeImage(PNG), "a.png"] }));
  const { id: assetId } = (await up.json()) as any;

  assert.equal((await fetchAs("id", "GET", `/api/assets/${assetId}`)).status, 404, "draft: not even ID");
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal((await fetchAs("id", "GET", `/api/assets/${assetId}`)).status, 200);
  assert.equal((await fetchAs("gd", "GET", `/api/assets/${assetId}`)).status, 200, "view can open files");
  assert.equal((await fetchAs("sales", "GET", `/api/assets/${assetId}`)).status, 404);
  assert.equal((await fetchAs("sales", "GET", `/api/assets/${assetId}?size=thumb`)).status, 404);
  assert.equal((await fetchAs("pd", "GET", "/api/assets/nope")).status, 404);
  assert.equal((await fetchAs("pd", "DELETE", `/api/assets/${assetId}`)).status, 405);

  const viewUpload = await fetchAs("gd", "POST", `/api/requests/${id}/assets`, form({ kind: "item_image" }, { file: [fakeImage(PNG), "b.png"] }));
  assert.equal(viewUpload.status, 403);
  const strangerUpload = await fetchAs("sales", "POST", `/api/requests/${id}/assets`, form({ kind: "item_image" }, { file: [fakeImage(PNG), "b.png"] }));
  assert.equal(strangerUpload.status, 404);
  assert.equal((await fetchAs("id", "POST", `/api/requests/${id}/assets`, form({ kind: "delivered_render" }, { file: [fakeImage(PNG), "render.png"] }))).status, 201);
});

test("uploads are refused when the bytes aren't an allowed type, too big, or misdirected", async () => {
  const { call, fetchAs, r2 } = setup();
  const id = await newDraft(call);
  const itemId = await itemIn(call, id);
  const post = (fields: Record<string, string | null>, files: Record<string, [Uint8Array, string, string?]>) =>
    fetchAs("pd", "POST", `/api/requests/${id}/assets`, form(fields, files));

  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await post({ kind: "item_image" }, { file: [svg, "logo.png", "image/png"] })).status, 415);
  const html = new TextEncoder().encode("<!doctype html><title>x</title>");
  assert.equal((await post({ kind: "dieline" }, { file: [html, "dieline.pdf", "application/pdf"] })).status, 415);
  const big = new Uint8Array(20 * 1024 * 1024 + 1);
  big.set(PNG);
  assert.equal((await post({ kind: "item_image" }, { file: [big, "huge.png"] })).status, 413);
  assert.equal(
    (await post({ kind: "item_image" }, { file: [fakeImage(PNG), "a.png"], thumb: [new TextEncoder().encode("%PDF-1.4"), "t.pdf"] })).status,
    415,
    "thumbnails must be images",
  );
  assert.equal((await post({ kind: "item_image" }, {})).status, 400);
  assert.equal((await post({ kind: "selfie" }, { file: [fakeImage(PNG), "a.png"] })).status, 400);
  assert.equal((await post({ kind: "item_image", item_id: "not-here" }, { file: [fakeImage(PNG), "a.png"] })).status, 400);
  assert.equal((await post({ kind: "item_image", width: "wide" }, { file: [fakeImage(PNG), "a.png"] })).status, 400);
  assert.equal(r2.objects.size, 0, "nothing was stored");

  // PDF, AI and EPS go up as they are and download rather than open inline (PDF opens).
  const ai = await post({ kind: "reference_graphic", item_id: itemId }, { file: [new TextEncoder().encode("%PDF-1.6 ai"), "Pattern.ai"] });
  assert.equal(ai.status, 201);
  const aiAsset = ((await ai.json()) as any).asset;
  assert.equal(aiAsset.has_thumb, 0);
  assert.equal(aiAsset.width, null);
  const served = await fetchAs("pd", "GET", `/api/assets/${aiAsset.id}`);
  assert.equal(served.headers.get("Content-Type"), "application/postscript");
  assert.match(served.headers.get("Content-Disposition") ?? "", /^attachment;/);
});

test("removing files deletes them from storage once no duplicate still uses them", async () => {
  const { call, fetchAs, r2 } = setup();
  const id = await newDraft(call);
  const itemId = await itemIn(call, id);
  const up = await fetchAs(
    "pd",
    "POST",
    `/api/requests/${id}/assets`,
    form({ kind: "item_image", item_id: itemId }, { file: [fakeImage(PNG), "a.png"], thumb: [fakeImage(PNG, "t"), "t.png"] }),
  );
  const { id: assetId } = (await up.json()) as any;
  assert.equal(r2.objects.size, 2);

  const copy = (await call("pd", "POST", `/api/requests/${id}/items/${itemId}/duplicate`)).body.item;
  assert.equal(copy.assets.length, 1);
  assert.notEqual(copy.assets[0].id, assetId);

  assert.equal((await call("pd", "DELETE", `/api/requests/${id}/assets/${assetId}`)).status, 200);
  assert.equal(r2.objects.size, 2, "the copy still uses the files");
  assert.equal((await fetchAs("pd", "GET", `/api/assets/${copy.assets[0].id}`)).status, 200);

  assert.equal((await call("pd", "DELETE", `/api/requests/${id}/items/${copy.id}`)).status, 200);
  assert.equal(r2.objects.size, 0, "deleting the last item that used them removes the files");
  assert.equal((await call("pd", "DELETE", `/api/requests/${id}/assets/${assetId}`)).status, 404);
});

test("renders delivered through the old upload route become request files", async () => {
  const { fetchAs, r2 } = setup(`
    INSERT INTO render_requests (id, title, requested_by, status)
      VALUES ('11111111-1111-1111-1111-111111111111', 'Legacy', 'pd', 'Delivered');
    INSERT INTO request_access (request_id, department, level)
      VALUES ('11111111-1111-1111-1111-111111111111', 'Industrial Design', 'edit');
    INSERT INTO renders (id, request_id, uploaded_by, file_url, version) VALUES (
      'render-1', '11111111-1111-1111-1111-111111111111', 'id',
      'renders/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222-Final mug.png', 3);
  `);
  await r2.bucket.put(
    "renders/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222-Final mug.png",
    new TextEncoder().encode("<html>uploaded as text/html</html>"),
    { httpMetadata: { contentType: "text/html" } },
  );
  const res = await fetchAs("id", "GET", "/api/requests/11111111-1111-1111-1111-111111111111");
  const { assets } = (await res.json()) as any;
  assert.equal(assets.length, 1);
  assert.equal(assets[0].kind, "delivered_render");
  assert.equal(assets[0].filename, "Final mug.png");

  // Old files had no checked type, so they download instead of opening as a page on this site.
  const served = await fetchAs("id", "GET", "/api/assets/render-1");
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "application/octet-stream");
  assert.match(served.headers.get("Content-Disposition") ?? "", /^attachment;/);
  assert.equal((await fetchAs("sales", "GET", "/api/assets/render-1")).status, 404);
});

test("snapshots keep their angle and finishes, count as item images, and refuse bad details", async () => {
  const { call, fetchAs } = setup();
  const id = await newDraft(call);
  const itemId = await itemIn(call, id);
  const meta = {
    view: "3d",
    product: "24oz tumbler",
    material: { slug: "stainless_steel", label: "S. Steel" },
    body: { id: "fin-brushed", name: "Brushed" },
    graphic: { id: "gfx-1", label: "Laser" },
    camera: { azimuth: 32.4, elevation: 18, zoom: 100 },
    extra: "dropped",
  };
  const res = await fetchAs(
    "pd",
    "POST",
    `/api/requests/${id}/assets`,
    form({ kind: "snapshot", item_id: itemId, meta: JSON.stringify(meta) }, { file: [fakeImage(PNG), "snapshot.png"] }),
  );
  assert.equal(res.status, 201);
  const { asset } = (await res.json()) as any;
  const stored = JSON.parse(asset.meta);
  assert.deepEqual(stored.camera, { azimuth: 32, elevation: 18, zoom: 100 });
  assert.equal(stored.body.name, "Brushed");
  assert.equal(stored.extra, undefined, "unknown keys are dropped");

  const item = (await call("pd", "GET", `/api/requests/${id}/items/${itemId}`)).body.item;
  assert.equal(item.assets[0].kind, "snapshot");
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" })).status, 200, "a snapshot is enough to submit");

  const bad = await fetchAs("pd", "POST", `/api/requests/${id}/assets`, form({ kind: "snapshot", item_id: itemId, meta: "{nope" }, { file: [fakeImage(PNG), "s.png"] }));
  assert.equal(bad.status, 400);
  const huge = await fetchAs("pd", "POST", `/api/requests/${id}/assets`, form({ kind: "snapshot", item_id: itemId, meta: JSON.stringify({ product: "x".repeat(3000) }) }, { file: [fakeImage(PNG), "s.png"] }));
  assert.equal(huge.status, 400);
});
