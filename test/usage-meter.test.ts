import test from "node:test";
import assert from "node:assert/strict";
import { countBody, meterRequest, routeName } from "../src/usage-meter.ts";
import { handleDevApi } from "../src/dev-analytics.ts";
import { isDeveloper } from "../src/auth-policy.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";
import { createFakeR2 } from "./helpers/fake-r2.ts";

/** Runs one metered request and waits for the numbers to be saved. */
async function meter(env: any, request: Request, handler: Parameters<typeof meterRequest>[3]) {
  const waiting: Promise<unknown>[] = [];
  const response = await meterRequest(request, env, { waitUntil: (p) => void waiting.push(p) }, handler, { flushDelayMs: 0 });
  const body = await response.text();
  await Promise.all(waiting);
  return { response, body };
}

function setup() {
  const { db, raw } = createTestDb();
  const r2 = createFakeR2();
  raw.exec("INSERT INTO profiles (id, email, full_name) VALUES ('p1', 'dev@corehome.com', 'Dev Person')");
  return { env: { DB: db, RENDERS: r2.bucket }, raw };
}

test("ids and static files collapse into stable route names", () => {
  assert.equal(routeName("/api/requests/6f1c0b9e-1111-2222-3333-444455556666/items/abc", 200), "/api/requests/:id/items/:id");
  assert.equal(routeName("/api/models/m1/files/tex/base.png", 200), "/api/models/:id/files/*");
  assert.equal(routeName("/requests/abc-123/edit", 200), "/requests/:id/edit");
  assert.equal(routeName("/assets/ceramic/finishes/white.webp", 200), "/assets/ceramic/*");
  assert.equal(routeName("/js/studio/studio-app.js", 200), "/js/*");
  assert.equal(routeName("/studio/", 200), "/studio/");
  assert.equal(routeName("/wp-admin.php", 404), "(not found)");
  assert.equal(routeName("/anything", 302, true), "(signed out)");
});

test("a streamed body without Content-Length is counted as it is sent", async () => {
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(1000));
      c.enqueue(new Uint8Array(234));
      c.close();
    },
  });
  const counted = countBody("GET", new Response(stream));
  assert.equal((await counted.response.arrayBuffer()).byteLength, 1234);
  assert.equal(await counted.bytes, 1234);
  assert.equal(await countBody("HEAD", new Response(null, { headers: { "Content-Length": "99" } })).bytes, 0);
});

test("requests, bytes, queries and file operations are totalled per hour, route and person", async () => {
  const { env, raw } = setup();
  for (let i = 0; i < 2; i++) {
    const { body } = await meter(env, new Request("https://x.test/api/requests/abc?q=secret"), async (metered, visitor) => {
      visitor.userId = "p1";
      assert.equal((await metered.DB!.prepare("SELECT full_name FROM profiles WHERE id = ?").bind("p1").first<{ full_name: string }>())?.full_name, "Dev Person");
      await metered.DB!.batch([metered.DB!.prepare("UPDATE profiles SET job_title = ? WHERE id = ?").bind("WD", "p1")]);
      await metered.RENDERS!.put("requests/a/b.png", new Uint8Array(50));
      await metered.RENDERS!.get("requests/a/b.png");
      return new Response("hello");
    });
    assert.equal(body, "hello");
  }
  const row = raw.prepare("SELECT * FROM usage_hourly WHERE route = '/api/requests/:id'").get() as Record<string, unknown>;
  assert.equal(row.user_id, "p1");
  assert.equal(row.requests, 2);
  assert.equal(row.bytes_out, 10);
  assert.equal(row.d1_queries, 4);
  assert.equal(row.r2_class_a, 2);
  assert.equal(row.r2_class_b, 2);
  assert.equal(row.r2_bytes_written, 100);
  const events = raw.prepare("SELECT path FROM usage_events").all() as { path: string }[];
  assert.deepEqual(events.map((e) => e.path), ["/api/requests/abc", "/api/requests/abc"]);
});

test("a missing usage table never breaks the request", async () => {
  const { env, raw } = setup();
  raw.exec("DROP TABLE usage_hourly");
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { response, body } = await meter(env, new Request("https://x.test/studio/"), async () => new Response("ok"));
    assert.equal(response.status, 200);
    assert.equal(body, "ok");
    const res = await handleDevApi(new Request("https://x.test/api/dev/summary"), env, new URL("https://x.test/api/dev/summary"));
    assert.equal(res.status, 503);
  } finally {
    console.warn = warn;
  }
});

test("the developer API reports totals, series, people, live events and stored data", async () => {
  const { env } = setup();
  await meter(env, new Request("https://x.test/api/me"), async (metered, visitor) => {
    visitor.userId = "p1";
    await metered.RENDERS!.put("studio-models/m/a.glb", new Uint8Array(2048));
    return new Response("{}");
  });
  const call = async (path: string) => {
    const url = new URL(`https://x.test${path}`);
    const res = await handleDevApi(new Request(url), env, url);
    return { status: res.status, data: (await res.json()) as any };
  };
  const { data } = await call("/api/dev/summary?range=24h");
  assert.equal(data.series.length, 24);
  assert.equal(data.totals.requests, 1);
  assert.equal(data.series.at(-1).requests, 1);
  assert.equal(data.today.r2ClassA, 1);
  assert.equal(data.people[0].name, "Dev Person");
  assert.equal((await call("/api/dev/summary?range=7d")).data.series.length, 7);
  assert.equal((await call("/api/dev/summary?range=constructor")).status, 400);
  assert.equal((await call("/api/dev/live")).data.events[0].path, "/api/me");
  const storage = (await call("/api/dev/storage")).data;
  assert.equal(storage.files.bytes, 2048);
  assert.equal(storage.files.folders[0].folder, "studio-models/");
  assert.ok(storage.database.tables.some((t: { name: string; rows: number }) => t.name === "profiles" && t.rows === 1));
});

test("only listed developers qualify; being an Admin is not enough", () => {
  assert.equal(isDeveloper("elombe.kisala@corehome.com"), true);
  assert.equal(isDeveloper("someone@corehome.com"), false);
  assert.equal(isDeveloper("A@corehome.com", "a@corehome.com, b@corehome.com"), true);
  assert.equal(isDeveloper("elombe.kisala@corehome.com", ""), false);
});
