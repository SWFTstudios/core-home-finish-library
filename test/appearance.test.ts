// Appearance API: what is accepted, what is stored per person, and that nobody sees anyone else's.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanAppearance, handleAppearanceApi } from "../src/appearance.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";

const SEED = `INSERT INTO profiles (id, email, full_name) VALUES ('a', 'a@example.test', 'Ada'), ('b', 'b@example.test', 'Bo');`;
const as = (id: string) => ({ id, email: `${id}@example.test` }) as never;
const call = (db: D1Database, id: string, method: string, body?: unknown) =>
  handleAppearanceApi(new Request("https://x.test/api/me/appearance", { method, body: body === undefined ? undefined : JSON.stringify(body) }), db, as(id));

test("a preset, custom colours and spacing are cleaned and lower-cased", () => {
  assert.deepEqual(cleanAppearance({ preset: "midnight" }).value, { preset: "midnight", custom: null, density: "comfortable" });
  const custom = cleanAppearance({ preset: "custom", custom: { bg: "#FFFFFF", ink: "#000000", accent: "#0B57D0" }, density: "compact" }).value;
  assert.deepEqual(custom, { preset: "custom", custom: { bg: "#ffffff", ink: "#000000", accent: "#0b57d0" }, density: "compact" });
  assert.deepEqual(cleanAppearance({}).value, { preset: null, custom: null, density: "comfortable" });
});

test("bad themes, colours and spacing are refused", () => {
  assert.ok(cleanAppearance({ preset: "<script>" }).error);
  assert.ok(cleanAppearance({ preset: "custom" }).error, "custom needs colours");
  assert.ok(cleanAppearance({ custom: { bg: "red", ink: "#000000", accent: "#000000" } }).error);
  assert.ok(cleanAppearance({ custom: { bg: "url(x)", ink: "#000000", accent: "#000000" } }).error);
  assert.ok(cleanAppearance({ density: "huge" }).error);
});

test("settings are saved per person, replaced on the next save, and can be reset", async () => {
  const { db, raw } = createTestDb();
  raw.exec(SEED);
  assert.deepEqual(await (await call(db, "a", "GET")).json(), { appearance: null });
  assert.equal((await call(db, "a", "PUT", { preset: "forest", density: "compact" })).status, 200);
  assert.equal((await call(db, "a", "PUT", { preset: "rose" })).status, 200);
  assert.deepEqual(await (await call(db, "a", "GET")).json(), { appearance: { preset: "rose", custom: null, density: "comfortable" } });
  assert.deepEqual(await (await call(db, "b", "GET")).json(), { appearance: null }, "another person sees nothing");
  assert.equal((await call(db, "a", "PUT", { preset: "nope nope" })).status, 400);
  await call(db, "a", "DELETE");
  assert.deepEqual(await (await call(db, "a", "GET")).json(), { appearance: null });
  assert.equal((await call(db, "a", "POST")).status, 405);
});

test("the table is created on first use when the migration has not been run", async () => {
  const { db, raw } = createTestDb();
  raw.exec(SEED);
  raw.exec("DROP TABLE profile_appearance");
  assert.equal((await call(db, "a", "PUT", { preset: "ocean" })).status, 200);
  assert.equal(((await (await call(db, "a", "GET")).json()) as { appearance: { preset: string } }).appearance.preset, "ocean");
});
