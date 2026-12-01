import test from "node:test";
import assert from "node:assert/strict";
import { newDraft, setup, type Call } from "./helpers/request-api.ts";

async function submitted(call: Call, people: unknown[] = []) {
  const id = await newDraft(call, { access: {} });
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Mug", arrangement: "single", packaging_needed: "no" })).body.item;
  await call("pd", "POST", `/api/requests/${id}/assets`, { item_id: item.id, kind: "item_image", legacy_path: "X:/a.jpg" });
  if (people.length) await call("pd", "PUT", `/api/requests/${id}/people`, { people });
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" })).status, 200);
  return { id, itemId: item.id as string };
}

test("the inbox shows requests sent to you, your items and your notifications", async () => {
  const { call } = setup();
  const { id, itemId } = await submitted(call, [{ email: "id@example.test", level: "edit" }]);
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { assignee_id: "id", status: "In Progress" });

  const inbox = (await call("id", "GET", "/api/inbox")).body;
  assert.equal(inbox.requests.length, 1);
  assert.equal(inbox.requests[0].sent_to_me, true);
  assert.equal(inbox.requests[0].mine, false);
  assert.deepEqual(inbox.assigned.map((i: any) => [i.name, i.status, i.request_title]), [["Mug", "In Progress", "Spring line review"]]);
  assert.equal(inbox.unread, 1);
  assert.equal(inbox.notifications[0].kind, "sent");
  assert.equal(inbox.notifications[0].can_open, true);
  assert.equal((await call("id", "GET", "/api/notifications?count=1")).body.unread, 1);
});

test("PD's inbox lists questions to answer and items to review", async () => {
  const { call } = setup();
  const { id, itemId } = await submitted(call, ["id@example.test"]);
  await call("id", "POST", `/api/requests/${id}/comments`, { body: "Which Pantone?", item_id: itemId, needs_info: true });
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { status: "Ready for Review" });
  const inbox = (await call("pd", "GET", "/api/inbox")).body;
  assert.deepEqual(inbox.questions.map((q: any) => [q.body, q.item_name, q.author_name]), [["Which Pantone?", "Mug", "Indy Designer"]]);
  assert.deepEqual(inbox.waiting.map((i: any) => [i.name, i.status]), [["Mug", "Ready for Review"]]);
  assert.equal(inbox.requests[0].mine, true);
  assert.equal((await call("id", "GET", "/api/inbox")).body.questions.length, 0, "questions are the preparer's to answer");
});

test("only what you can open: removed people lose the request, and archived requests drop out", async () => {
  const { call } = setup();
  const { id, itemId } = await submitted(call, ["id@example.test"]);
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { assignee_id: "id" });
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [] });

  const gone = (await call("id", "GET", "/api/inbox")).body;
  assert.equal(gone.requests.length, 0);
  assert.equal(gone.assigned.length, 0, "an item assigned before losing access isn't listed");
  assert.equal(gone.notifications[0].can_open, false, "the old notification stays, but can't be opened");

  await call("pd", "PUT", `/api/requests/${id}/people`, { people: ["id@example.test"] });
  assert.equal((await call("id", "GET", "/api/inbox")).body.requests.length, 1);
  await call("pd", "PATCH", `/api/requests/${id}`, { archived: true });
  assert.equal((await call("id", "GET", "/api/inbox")).body.requests.length, 0);
  assert.equal((await call("sales", "GET", "/api/inbox")).body.requests.length, 0);
});
