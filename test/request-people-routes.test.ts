import test from "node:test";
import assert from "node:assert/strict";
import { newDraft, setup, type Call } from "./helpers/request-api.ts";

/** A draft with one complete item, ready to submit. */
async function readyDraft(call: Call) {
  const id = await newDraft(call, { access: {} });
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Mug", arrangement: "single", packaging_needed: "no" })).body.item;
  await call("pd", "POST", `/api/requests/${id}/assets`, { item_id: item.id, kind: "item_image", legacy_path: "X:/a.jpg" });
  return { id, itemId: item.id as string };
}

test("a draft tells nobody; submitting emails each person once, and invites new people", async () => {
  const { call, emails } = setup();
  const { id } = await readyDraft(call);
  const put = await call("pd", "PUT", `/api/requests/${id}/people`, {
    people: [{ email: "ID@example.test", level: "edit" }, { email: "new.person@example.test", level: "comment" }],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual(put.body.people.map((p: any) => [p.email, p.level, p.full_name]), [
    ["id@example.test", "edit", "Indy Designer"],
    ["new.person@example.test", "comment", null],
  ]);
  assert.equal(emails.length, 0, "drafts don't notify");

  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" })).status, 200);
  assert.deepEqual(emails.map((e) => e.to).sort(), ["id@example.test", "new.person@example.test"]);
  const sent = emails.find((e) => e.to === "id@example.test")!;
  assert.match(sent.subject, /sent you a render request: Spring line review/);
  assert.ok(sent.text.includes(`https://example.test/requests/${id}`));
  const invite = emails.find((e) => e.to === "new.person@example.test")!;
  assert.match(invite.subject, /invited you/);
  assert.ok(invite.text.includes(`https://example.test/login/?next=${encodeURIComponent(`/requests/${id}`)}`));

  // Saving the same list again, or adding one person, emails only the new person.
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: put.body.people });
  assert.equal(emails.length, 2);
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [...put.body.people, "sam@example.test"] });
  assert.equal(emails.length, 3);
  assert.match(emails[2].subject, /Pat Preparer (sent|invited) you/);
  assert.equal(emails[2].to, "sam@example.test");
});

test("people sent the request by name can open it at their level, and lose it when removed", async () => {
  const { call } = setup();
  const { id } = await readyDraft(call);
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal((await call("sales", "GET", `/api/requests/${id}`)).status, 404, "no department access");

  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [{ email: "sales@example.test", level: "view" }] });
  const seen = await call("sales", "GET", `/api/requests/${id}`);
  assert.equal(seen.status, 200);
  assert.equal(seen.body.my_access, "view");
  assert.equal(seen.body.my_role, "viewer");
  const list = (await call("sales", "GET", "/api/requests")).body.requests;
  assert.equal(list[0].sent_to_me, true);
  assert.equal((await call("sales", "PATCH", `/api/requests/${id}`, { account: "x" })).status, 403);

  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [] });
  assert.equal((await call("sales", "GET", `/api/requests/${id}`)).status, 404);
});

test("only the preparer chooses people, and only company addresses", async () => {
  const { call } = setup();
  const { id } = await readyDraft(call);
  await call("pd", "PUT", `/api/requests/${id}/access`, { access: { "Industrial Design": "edit" } });
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal((await call("id", "PUT", `/api/requests/${id}/people`, { people: ["sam@example.test"] })).status, 403);
  const bad = await call("pd", "PUT", `/api/requests/${id}/people`, { people: ["someone@gmail.com"] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /Only @example.test addresses/);
  assert.equal((await call("id", "GET", `/api/requests/${id}/people`)).status, 200, "anyone who can see it sees who it went to");
});

test("assignments, questions and change requests notify the right person", async () => {
  const { call, emails } = setup();
  const { id, itemId } = await readyDraft(call);
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [{ email: "sales@example.test", level: "edit" }, "id@example.test"] });
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  emails.length = 0;

  // PD hands the item to someone who was given edit access by name.
  const assign = await call("pd", "PATCH", `/api/requests/${id}/items/${itemId}`, { assignee_id: "sales" });
  assert.equal(assign.status, 200, JSON.stringify(assign.body));
  assert.deepEqual(emails.map((e) => [e.to, e.subject]), [["sales@example.test", "Pat Preparer assigned you Mug in Spring line review"]]);

  // A question for PD emails PD.
  await call("sales", "POST", `/api/requests/${id}/comments`, { body: "Which Pantone for the lid?", item_id: itemId, needs_info: true });
  assert.equal(emails.at(-1)!.to, "pd@example.test");
  assert.equal(emails.at(-1)!.subject, "Question about Mug");

  // Asking for changes emails whoever has the item.
  await call("sales", "PATCH", `/api/requests/${id}/items/${itemId}`, { status: "In Progress" });
  await call("sales", "PATCH", `/api/requests/${id}/items/${itemId}`, { status: "Ready for Review" });
  const before = emails.length;
  await call("pd", "PATCH", `/api/requests/${id}/items/${itemId}`, { status: "Changes Requested" });
  assert.equal(emails.length, before + 1);
  assert.equal(emails.at(-1)!.subject, "Changes requested: Mug");

  // Nobody is told about their own action.
  const own = emails.length;
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { assignee_id: null }).catch(() => null);
  assert.equal(emails.length, own);
});

test("each person sees their notifications and can mark them read", async () => {
  const { call } = setup();
  const { id } = await readyDraft(call);
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: ["id@example.test"] });
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  const mine = await call("id", "GET", "/api/notifications");
  assert.equal(mine.body.unread, 1);
  assert.equal(mine.body.notifications[0].kind, "sent");
  assert.equal(mine.body.notifications[0].request_title, "Spring line review");
  assert.equal(mine.body.notifications[0].actor_name, "Pat Preparer");
  assert.equal((await call("pd", "GET", "/api/notifications")).body.notifications.length, 0, "not other people's");
  await call("id", "POST", "/api/notifications/read", { all: true });
  assert.equal((await call("id", "GET", "/api/notifications")).body.unread, 0);
  assert.equal((await call("id", "POST", "/api/notifications/read", {})).status, 400);
});

test("the directory finds people by name or email", async () => {
  const { call } = setup();
  const r = await call("pd", "GET", "/api/people?q=indy");
  assert.deepEqual(r.body.people.map((p: any) => p.email), ["id@example.test"]);
  assert.equal((await call("pd", "GET", "/api/people?q=example.test")).body.people.length, 5);
});

test("from localhost nothing is emailed, but notifications are still recorded", async () => {
  const { call, emails, raw } = setup("", { origin: "http://localhost:8799" });
  const { id } = await readyDraft(call);
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: ["id@example.test"] });
  await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal(emails.length, 0);
  const row = raw.prepare("SELECT email_status FROM notifications").get() as { email_status: string };
  assert.equal(row.email_status, "skipped");
});
