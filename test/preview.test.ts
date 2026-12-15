import test from "node:test";
import assert from "node:assert/strict";
import { canShowPreviewCode, withPreviewGuards } from "../src/preview.ts";

const guardedEmail = (env: Parameters<typeof withPreviewGuards>[0], email: SendEmail) =>
  withPreviewGuards({ ...env, EMAIL: email }).EMAIL!;

const PREVIEW = { ENVIRONMENT: "preview", PREVIEW_EMAIL_TO: "Owner@corehome.com", PREVIEW_SHOW_CODES: "1" };

function fakeEmail() {
  const sent: Array<{ to: unknown }> = [];
  return { sent, binding: { send: async (m: { to: unknown }) => { sent.push(m); return { messageId: "x" }; } } as unknown as SendEmail };
}

test("test accounts are test.* and demo.* at the company domain only", () => {
  const shown = (email: string) => canShowPreviewCode(PREVIEW, email, "corehome.com");
  assert.equal(shown("test.admin@corehome.com"), true);
  assert.equal(shown("Demo.PD1@corehome.com"), true);
  assert.equal(shown("maria.tovar@corehome.com"), false);
  assert.equal(shown("test.admin@corehome.com.evil.io"), false);
  assert.equal(shown("test@corehome.com"), false);
});

test("sign-in codes are shown only on a preview that turns it on, only for test accounts", () => {
  assert.equal(canShowPreviewCode(PREVIEW, "test.admin@corehome.com", "corehome.com"), true);
  assert.equal(canShowPreviewCode(PREVIEW, "maria.tovar@corehome.com", "corehome.com"), false);
  assert.equal(canShowPreviewCode({ ...PREVIEW, PREVIEW_SHOW_CODES: "0" }, "test.admin@corehome.com", "corehome.com"), false);
  assert.equal(canShowPreviewCode({ ENVIRONMENT: "production", PREVIEW_SHOW_CODES: "1" }, "test.admin@corehome.com", "corehome.com"), false);
  assert.equal(canShowPreviewCode({ PREVIEW_SHOW_CODES: "1" }, "test.admin@corehome.com", "corehome.com"), false);
});

test("a preview emails only PREVIEW_EMAIL_TO and silently skips everyone else", async () => {
  const { sent, binding } = fakeEmail();
  const guarded = guardedEmail(PREVIEW, binding);
  await guarded.send({ from: "a@b.c", to: "someone.else@corehome.com", subject: "s", text: "t" } as never);
  assert.equal(sent.length, 0);
  await guarded.send({ from: "a@b.c", to: "owner@corehome.com", subject: "s", text: "t" } as never);
  assert.equal(sent.length, 1);
  await guarded.send({ from: "a@b.c", to: ["owner@corehome.com", "x@corehome.com"], subject: "s", text: "t" } as never);
  assert.deepEqual(sent[1].to, ["owner@corehome.com"]);
});

test("with no PREVIEW_EMAIL_TO a preview sends no email at all", async () => {
  const { sent, binding } = fakeEmail();
  await guardedEmail({ ENVIRONMENT: "preview" }, binding).send({ from: "a@b.c", to: "owner@corehome.com", subject: "s" } as never);
  assert.equal(sent.length, 0);
});

test("production and local env pass through untouched", () => {
  const { binding } = fakeEmail();
  const prod = { ENVIRONMENT: "production", EMAIL: binding };
  assert.equal(withPreviewGuards(prod), prod);
  const local = { EMAIL: binding };
  assert.equal(withPreviewGuards(local), local);
  const preview = { ...PREVIEW, EMAIL: binding };
  assert.notEqual(withPreviewGuards(preview).EMAIL, binding);
});

test("wrangler.jsonc: the previews block never points at production data", async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const config = JSON.parse(text);
  const p = config.previews;
  assert.ok(p, "has a previews block");
  assert.equal(p.vars.ENVIRONMENT, "preview");
  assert.equal(config.vars.ENVIRONMENT, "production");
  for (const prod of config.d1_databases) for (const test of p.d1_databases) {
    assert.notEqual(test.database_id, prod.database_id);
    assert.notEqual(test.database_name, prod.database_name);
  }
  for (const prod of config.r2_buckets) for (const test of p.r2_buckets) assert.notEqual(test.bucket_name, prod.bucket_name);
  assert.equal(p.d1_databases[0].binding, "DB");
  assert.equal(p.r2_buckets[0].binding, "RENDERS");
  assert.equal(p.vars.ISSUE_ALERT_EMAILS, "");
  assert.ok(p.vars.PREVIEW_EMAIL_TO && !p.vars.PREVIEW_EMAIL_TO.includes("*"));
  const staging = JSON.parse(readFileSync(new URL("../wrangler.staging-db.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
  assert.equal(staging.d1_databases[0].database_id, p.d1_databases[0].database_id);
});
