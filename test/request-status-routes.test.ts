import test from "node:test";
import assert from "node:assert/strict";
import { newDraft, setup, type Call } from "./helpers/request-api.ts";

/** A submitted request with two complete items; ID can edit, Graphic Design can view. */
async function twoItems(call: Call) {
  const id = await newDraft(call);
  const ids: string[] = [];
  for (const name of ["Mug", "Bowl"]) {
    const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name, arrangement: "single", packaging_needed: "no" })).body.item;
    await call("pd", "POST", `/api/requests/${id}/assets`, { item_id: item.id, kind: "item_image", legacy_path: "X:/a.jpg" });
    ids.push(item.id);
  }
  const res = await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id, mug: ids[0], bowl: ids[1] };
}

const status = async (call: Call, id: string) => (await call("pd", "GET", `/api/requests/${id}`)).body.request;

test("ID works items through; the request's status follows; PD approves", async () => {
  const { call } = setup();
  const { id, mug, bowl } = await twoItems(call);
  const item = (itemId: string) => `/api/requests/${id}/items/${itemId}`;

  const take = await call("id", "PATCH", item(mug), { assignee_id: "id", status: "In Progress" });
  assert.equal(take.status, 200, JSON.stringify(take.body));
  assert.equal(take.body.item.assignee_name, "Indy Designer");
  assert.equal(take.body.item.status_changed_by, "id");
  assert.equal(take.body.request_status, "In Progress");

  assert.equal((await call("id", "PATCH", item(mug), { status: "Approved" })).status, 403, "ID can't approve");
  assert.equal((await call("pd", "PATCH", item(mug), { status: "Approved" })).status, 403, "not ready yet");
  assert.equal((await call("id", "PATCH", item(mug), { status: "Ready for Review" })).status, 200);
  assert.equal((await call("id", "PATCH", item(bowl), { status: "Ready for Review" })).status, 200);
  let r = await status(call, id);
  assert.equal(r.status, "In Progress");
  assert.equal(r.display_status, "In Review", "everything open waits on PD");

  assert.equal((await call("pd", "PATCH", item(mug), { status: "Approved" })).status, 200);
  const changes = await call("pd", "PATCH", item(bowl), { status: "Changes Requested" });
  assert.equal(changes.body.request_status, "Revision Requested");
  assert.equal((await call("id", "PATCH", item(mug), { status: "In Progress" })).status, 403, "approved stays approved for ID");
  await call("id", "PATCH", item(bowl), { status: "In Progress" });
  await call("id", "PATCH", item(bowl), { status: "Ready for Review" });
  const done = await call("pd", "PATCH", item(bowl), { status: "Approved" });
  assert.equal(done.body.request_status, "Delivered");

  // Graphic Design can view but not move anything.
  assert.equal((await call("gd", "PATCH", item(bowl), { status: "In Progress" })).status, 403);
});

test("assignment: ID takes items for themselves; PD can hand them to anyone who can edit", async () => {
  const { call } = setup();
  const { id, mug, bowl } = await twoItems(call);
  const item = (itemId: string) => `/api/requests/${id}/items/${itemId}`;
  assert.equal((await call("id", "PATCH", item(mug), { assignee_id: "pd" })).status, 403);
  assert.equal((await call("pd", "PATCH", item(mug), { assignee_id: "id" })).status, 200);
  assert.equal((await call("pd", "PATCH", item(bowl), { assignee_id: "gd" })).status, 403, "view-only can't be assigned");
  assert.equal((await call("pd", "PATCH", item(bowl), { assignee_id: "sales" })).status, 403, "no access can't be assigned");
  assert.equal((await call("id", "PATCH", item(mug), { assignee_id: null })).status, 200, "let it go");
});

test("people only submit or take back a request; archiving is the preparer's", async () => {
  const { call } = setup();
  const { id } = await twoItems(call);
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Delivered" })).status, 400);
  assert.equal((await call("id", "PATCH", `/api/requests/${id}`, { status: "In Progress" })).status, 400);
  assert.equal((await call("id", "PATCH", `/api/requests/${id}`, { archived: true })).status, 403);
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { archived: true })).status, 200);
  const r = await status(call, id);
  assert.ok(r.archived_at);
  assert.equal(r.display_status, "Archived");
  const list = (await call("pd", "GET", "/api/requests")).body.requests;
  assert.ok(list[0].archived_at);
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { archived: false })).status, 200);
  assert.equal((await status(call, id)).archived_at, null);
});

test("questions for PD: item comments that need info, counted until resolved", async () => {
  const { call } = setup();
  const { id, mug } = await twoItems(call);
  const ask = await call("id", "POST", `/api/requests/${id}/comments`, { body: "Which Pantone for the handle?", item_id: mug, needs_info: true });
  assert.equal(ask.status, 201);
  await call("id", "PATCH", `/api/requests/${id}/items/${mug}`, { status: "Needs Info" });
  assert.equal((await call("gd", "POST", `/api/requests/${id}/comments`, { body: "Nice" })).status, 403, "view can't comment");
  assert.equal((await call("id", "POST", `/api/requests/${id}/comments`, { body: "x", item_id: "elsewhere" })).status, 400);

  let list = (await call("pd", "GET", "/api/requests")).body.requests;
  assert.equal(list[0].needs_info_count, 2, "the item and the question");
  const detail = (await call("pd", "GET", `/api/requests/${id}`)).body;
  assert.equal(detail.my_role, "preparer");
  const comment = detail.comments.find((c: any) => c.id === ask.body.id);
  assert.equal(comment.item_id, mug);
  assert.equal(comment.needs_info, 1);

  await call("pd", "POST", `/api/requests/${id}/comments`, { body: "Use 4155 C", item_id: mug });
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}/comments/${ask.body.id}`, { resolved: true })).status, 200);
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}/comments/nope`, { resolved: true })).status, 404);
  await call("id", "PATCH", `/api/requests/${id}/items/${mug}`, { status: "In Progress" });
  list = (await call("pd", "GET", "/api/requests")).body.requests;
  assert.equal(list[0].needs_info_count, 0);
  assert.equal((await call("id", "GET", `/api/requests/${id}`)).body.my_role, "renderer");
});

test("delivered renders are files ID adds to an item", async () => {
  const { call } = setup();
  const { id, mug } = await twoItems(call);
  const res = await call("id", "POST", `/api/requests/${id}/assets`, { item_id: mug, kind: "delivered_render", legacy_path: "X:/final/mug.png" });
  assert.equal(res.status, 201);
  const item = (await call("pd", "GET", `/api/requests/${id}/items/${mug}`)).body.item;
  assert.ok(item.assets.some((a: any) => a.kind === "delivered_render"));
});
