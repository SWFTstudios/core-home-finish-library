import test from "node:test";
import assert from "node:assert/strict";
import { cleanNote, cleanPagePath, handleFeedbackApi, handleFeedbackReviewApi, noteEmail } from "../src/feedback.ts";
import { createTestDb } from "./helpers/d1-sqlite.ts";
import { createFakeR2 } from "./helpers/fake-r2.ts";
import { profileFor } from "./helpers/request-api.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const image = (extra = "pixels") => new Uint8Array([...PNG, ...new TextEncoder().encode(extra)]);

function world(extra: Record<string, unknown> = {}) {
  const { db, raw } = createTestDb();
  const r2 = createFakeR2();
  const emails: any[] = [];
  const env = {
    DB: db,
    RENDERS: r2.bucket,
    EMAIL: { send: async (m: any) => void emails.push(m) } as unknown as SendEmail,
    AUTH_EMAIL_FROM: "Core Home <no-reply@example.test>",
    FEEDBACK_EMAILS: "boss@example.test",
    APP_ORIGIN: "https://app.example.test",
    ...extra,
  };
  const send = async (fields: Record<string, string>, files: [Uint8Array, string][] = []) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    for (const [bytes, name] of files) form.append("files", new File([bytes], name));
    const url = new URL("https://app.example.test/api/feedback");
    return handleFeedbackApi(new Request(url, { method: "POST", body: form, headers: { "User-Agent": "TestBrowser/1" } }), env, url, profileFor("pd"))!;
  };
  const review = (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://app.example.test${path}`);
    return handleFeedbackReviewApi(new Request(url, { method, body: body ? JSON.stringify(body) : undefined }), env, url)!;
  };
  return { env, raw, r2, emails, send, review };
}

test("a note is saved, its screenshots are filed under reviews/feedback, and it is emailed", async () => {
  const { send, r2, emails, raw } = world();
  const res = await send(
    { title: "Wheel is hard to find", details: "I looked for ages.", kind: "confusing", page_path: "/studio/?material=glass", page_title: "Studio | Core Home Finish Library", viewport: "1440x900" },
    [[image("a"), "C:\\shots\\Studio wheel.png"], [image("b"), "second.png"]],
  );
  assert.equal(res.status, 201);
  const out = (await res.json()) as any;
  assert.equal(out.files, 2);
  assert.equal(out.emailed, true);

  const keys = [...r2.objects.keys()];
  assert.equal(keys.length, 2);
  for (const k of keys) assert.match(k, new RegExp(`^reviews/feedback/\\d{4}-\\d{2}/${out.id}/[0-9a-f-]+\\.png$`));

  const note = raw.prepare("SELECT * FROM feedback_notes WHERE id = ?").get(out.id) as any;
  assert.equal(note.kind, "confusing");
  assert.equal(note.email, "pd@example.test");
  assert.equal(note.page_path, "/studio/?material=glass");
  assert.equal(note.status, "new");
  assert.equal(note.email_status, "sent");
  assert.deepEqual((raw.prepare("SELECT filename FROM feedback_files ORDER BY filename").all() as any[]).map((f) => f.filename), ["Studio wheel.png", "second.png"]);

  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "boss@example.test");
  assert.match(emails[0].subject, /^\[Core Feedback\] Wheel is hard to find/);
  assert.match(emails[0].text, /From: Pat Preparer, PD <pd@example\.test>/);
  assert.match(emails[0].text, /Page: Studio \| Core Home Finish Library \(\/studio\/\?material=glass\)/);
  assert.match(emails[0].text, /I looked for ages\./);
  assert.match(emails[0].text, /Studio wheel\.png.*\/api\/dev\/feedback\/files\//);
});

test("notes need a title or details; files must be real images within limits", async () => {
  const { send, r2 } = world();
  assert.equal((await send({ title: "  ", details: "" })).status, 400);
  const fromDetails = await send({ title: "", details: "The export button does nothing on Safari" });
  assert.equal(fromDetails.status, 201);
  assert.equal((await send({ title: "x" }, [[new TextEncoder().encode("<svg onload=alert(1)>"), "x.png"]])).status, 415);
  assert.equal((await send({ title: "x" }, [[new TextEncoder().encode("%PDF-1.4 hi"), "x.pdf"]])).status, 415);
  const seven = Array.from({ length: 7 }, (_, i): [Uint8Array, string] => [image(String(i)), `s${i}.png`]);
  assert.equal((await send({ title: "x" }, seven)).status, 400);
  assert.equal(r2.objects.size, 0, "nothing is stored for refused notes");
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  big.set(PNG);
  assert.equal((await send({ title: "x" }, [[big, "big.png"]])).status, 413);
});

test("a failed email still keeps the note; no recipients means no email", async () => {
  const failing = world({ EMAIL: { send: async () => { throw new Error("boom"); } } });
  const res = await failing.send({ title: "Kept anyway" });
  assert.equal(res.status, 201);
  assert.equal(((await res.json()) as any).emailed, false);
  assert.equal((failing.raw.prepare("SELECT email_status FROM feedback_notes").get() as any).email_status, "failed");

  const off = world({ FEEDBACK_EMAILS: "" });
  await off.send({ title: "Quiet" });
  assert.equal(off.emails.length, 0);
  assert.equal((off.raw.prepare("SELECT email_status FROM feedback_notes").get() as any).email_status, "skipped");
});

test("people can't flood the inbox: 20 notes an hour", async () => {
  const { send } = world();
  for (let i = 0; i < 20; i++) assert.equal((await send({ title: `n${i}` })).status, 201);
  assert.equal((await send({ title: "one more" })).status, 429);
});

test("developers list notes with files, review them, and open a file", async () => {
  const { send, review } = world();
  const { id } = (await (await send({ title: "First", page_path: "/library.html" }, [[image(), "a.png"]])).json()) as any;
  await send({ title: "Second", page_path: "/studio/" });

  const all = (await (await review("GET", "/api/dev/feedback")).json()) as any;
  assert.equal(all.notes.length, 2);
  assert.equal(all.counts.new, 2);
  const first = all.notes.find((n: any) => n.id === id);
  assert.equal(first.files.length, 1);
  assert.equal(first.files[0].r2_key, undefined, "storage keys stay private");

  assert.equal(((await (await review("GET", "/api/dev/feedback?page=/library.html")).json()) as any).notes.length, 1);

  assert.equal((await review("PATCH", `/api/dev/feedback/${id}`, { status: "planned", review_note: "Next sprint" })).status, 200);
  assert.equal((await review("PATCH", `/api/dev/feedback/${id}`, { status: "nonsense" })).status, 400);
  assert.equal((await review("PATCH", "/api/dev/feedback/nope", { status: "done" })).status, 404);
  const planned = (await (await review("GET", "/api/dev/feedback?status=planned")).json()) as any;
  assert.equal(planned.notes[0].review_note, "Next sprint");

  const file = await review("GET", `/api/dev/feedback/files/${first.files[0].id}`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("Content-Type"), "image/png");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), image());
  assert.equal((await review("GET", "/api/dev/feedback/files/nope")).status, 404);
});

test("pure helpers: page paths stay on this site; emails escape what people typed", () => {
  assert.equal(cleanPagePath("/studio/?a=1"), "/studio/?a=1");
  assert.equal(cleanPagePath("https://evil.test/x"), "/");
  assert.equal(cleanPagePath("//evil.test"), "/");
  const form = new FormData();
  form.set("title", "<b>hi</b>\nthere");
  form.set("kind", "weird");
  const { value } = cleanNote(form);
  assert.equal(value.title, "<b>hi</b> there");
  assert.equal(value.kind, "other");
  const mail = noteEmail({ id: "i", note: value, files: [], at: "now", origin: "https://o.test", from: { name: null, email: "a@b.test", team: null } });
  assert.ok(!mail.html.includes("<b>hi</b>"));
  assert.match(mail.html, /&lt;b&gt;hi&lt;\/b&gt;/);
  assert.match(mail.text, /No files attached\./);
});
