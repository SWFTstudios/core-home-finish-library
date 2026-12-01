import test from "node:test";
import assert from "node:assert/strict";
import { newDraft, setup, type Call } from "./helpers/request-api.ts";

/** A submitted request with one item, sent to ID and to someone who hasn't signed in yet. */
async function sentRequest(call: Call) {
  const id = await newDraft(call, { access: {} });
  const item = (await call("pd", "POST", `/api/requests/${id}/items`, { name: "Mug", arrangement: "single", packaging_needed: "no" })).body.item;
  await call("pd", "POST", `/api/requests/${id}/assets`, { item_id: item.id, kind: "item_image", legacy_path: "X:/a.jpg" });
  await call("pd", "PUT", `/api/requests/${id}/people`, {
    people: [{ email: "id@example.test", level: "edit" }, { email: "new.person@example.test", level: "view" }],
  });
  assert.equal((await call("pd", "PATCH", `/api/requests/${id}`, { status: "Submitted" })).status, 200);
  return { id, itemId: item.id as string };
}

test("drafts record nothing; edits after sending are recorded and merged until an update goes out", async () => {
  const { call, emails } = setup();
  const draft = await newDraft(call, { access: {} });
  await call("pd", "PATCH", `/api/requests/${draft}`, { account: "Retailer A" });
  assert.deepEqual((await call("pd", "GET", `/api/requests/${draft}/changes`)).body.pending, []);

  const { id, itemId } = await sentRequest(call);
  emails.length = 0;
  await call("pd", "PATCH", `/api/requests/${id}`, { deadline: "2027-05-01" });
  await call("pd", "PATCH", `/api/requests/${id}`, { deadline: "2027-05-08" });
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { finish_id: "fin-black" });
  await call("pd", "POST", `/api/requests/${id}/items/${itemId}/variants`, { label: "Colorway 1", parts: [{ part: "Body", color_kind: "pantone", pantone: "Warm Gray 7 C" }] });
  // Status changes have their own flow; they aren't part of an update.
  await call("pd", "PATCH", `/api/requests/${id}/items/${itemId}`, { status: "In Progress" });

  const changes = (await call("pd", "GET", `/api/requests/${id}/changes`)).body;
  assert.equal(changes.recipients, 2, "ID and the invitee; never the sender");
  const lines = changes.pending.map((c: any) => c.line);
  assert.equal(lines.length, 3, JSON.stringify(lines));
  assert.match(lines[0], /^Due date: (.+) → 2027-05-08$/);
  assert.equal(lines[1], "Mug: Finish set to Matte Black");
  assert.equal(lines[2], "Mug: Colorways set to Colorway 1: Body Warm Gray 7 C");
  assert.equal(emails.length, 0, "saving alone emails nobody");

  // Changing something back drops it from the list.
  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { finish_id: null });
  assert.equal((await call("pd", "GET", `/api/requests/${id}/changes`)).body.pending.length, 2);
});

test("sending an update emails everyone linked with the changes, and keeps the history", async () => {
  const { call, emails, raw } = setup();
  const { id, itemId } = await sentRequest(call);
  // Graphic Design can edit as a department; GD hears because they're assigned the item.
  await call("pd", "PUT", `/api/requests/${id}/access`, { access: { "Graphic Design": "edit" } });
  const assigned = await call("pd", "PATCH", `/api/requests/${id}/items/${itemId}`, { assignee_id: "gd" });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
  emails.length = 0;

  await call("id", "PATCH", `/api/requests/${id}/items/${itemId}`, { arrangement: "lineup" });
  const sent = await call("id", "POST", `/api/requests/${id}/updates`, { note: "Lineup please, see the deck" });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.update.change_count, 1);
  assert.deepEqual(emails.map((e) => e.to).sort(), ["gd@example.test", "new.person@example.test", "pd@example.test"]);
  const mail = emails.find((e) => e.to === "pd@example.test")!;
  assert.equal(mail.subject, "Indy Designer updated Spring line review");
  assert.ok(mail.text.includes("• Mug: Layout: Single → Lineup"), mail.text);
  assert.ok(mail.text.includes('Indy added: "Lineup please, see the deck"'));
  const invite = emails.find((e) => e.to === "new.person@example.test")!;
  assert.match(invite.text, /Sign in to see it/);

  const inbox = raw.prepare("SELECT kind, note FROM notifications WHERE email = 'pd@example.test' AND kind = 'updated'").all().map((r) => ({ ...r }));
  assert.deepEqual(inbox, [{ kind: "updated", note: "Lineup please, see the deck" }]);

  // Everyone who can see the request sees the history; only editors see pending changes.
  assert.equal((await call("sales", "GET", `/api/requests/${id}/changes`)).status, 404, "no access, no history");
  const viewer = (await call("pd", "GET", `/api/requests/${id}/changes`)).body;
  assert.deepEqual(viewer.pending, []);
  assert.equal(viewer.updates[0].sent_by_name, "Indy Designer");
  assert.deepEqual(viewer.updates[0].lines, ["Mug: Layout: Single → Lineup"]);

  // Nothing new and no note: nothing to send.
  assert.equal((await call("id", "POST", `/api/requests/${id}/updates`, {})).status, 400);
});

test("only editors of a sent request can send updates", async () => {
  const { call } = setup();
  const draft = await newDraft(call, { access: {} });
  assert.equal((await call("pd", "POST", `/api/requests/${draft}/updates`, { note: "x" })).status, 400);
  const { id } = await sentRequest(call);
  await call("pd", "PUT", `/api/requests/${id}/people`, { people: [{ email: "sales@example.test", level: "view" }] });
  assert.equal((await call("sales", "POST", `/api/requests/${id}/updates`, { note: "x" })).status, 403);
  assert.equal((await call("sales", "GET", `/api/requests/${id}/changes`)).body.pending.length, 0);
  assert.equal((await call("pd", "POST", `/api/requests/${id}/updates`, { note: "x".repeat(1001) })).status, 400);
});
