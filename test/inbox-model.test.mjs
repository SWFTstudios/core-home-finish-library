import test from "node:test";
import assert from "node:assert/strict";
import { needsYou, notificationHref, notificationText, relativeDay, sortRequests, timeline } from "../public/js/inbox-model.js";

const now = new Date(2027, 2, 17); // Wednesday 17 March 2027

test("what needs you: questions first, then reviews and changes, then assigned items; soonest first", () => {
  const rows = needsYou(
    {
      assigned: [
        { id: "a1", name: "Whisk", status: "In Progress", request_id: "r2", request_title: "Gadgets", deadline: "2027-03-25" },
        { id: "a2", name: "Ladle", status: "Changes Requested", request_id: "r2", request_title: "Gadgets", deadline: "2027-03-25" },
        { id: "a3", name: "Tongs", status: "Not Started", request_id: "r3", request_title: "Grill", deadline: "2027-03-18" },
      ],
      questions: [{ id: "q1", body: "Which Pantone?", item_id: "i1", item_name: "Mug", request_id: "r1", request_title: "Spring", author_name: "Indy", deadline: "2027-03-20" }],
      waiting: [
        { id: "i1", name: "Mug", status: "Needs Info", request_id: "r1", request_title: "Spring" },
        { id: "i2", name: "Bowl", option_label: "Option 2", status: "Ready for Review", request_id: "r1", request_title: "Spring", deadline: "2027-03-20" },
      ],
    },
    now,
  );
  assert.deepEqual(
    rows.map((r) => r.label),
    ["Answer Indy's question", "Review Bowl · Option 2", "Make changes to Ladle", "Tongs", "Whisk"],
  );
  assert.equal(rows[0].href, "/requests/r1/items/i1");
  assert.equal(rows[0].quote, "Which Pantone?");
  assert.equal(rows[3].days, 1);
});

test("relative days read naturally", () => {
  assert.equal(relativeDay("2027-03-17", now), "today");
  assert.equal(relativeDay("2027-03-18", now), "tomorrow");
  assert.equal(relativeDay("2027-03-16", now), "yesterday");
  assert.equal(relativeDay("2027-03-20", now), "in 3 days");
  assert.equal(relativeDay("2027-03-10", now), "7 days ago");
  assert.equal(relativeDay("2027-05-01", now), "May 1");
  assert.equal(relativeDay(null, now), "");
});

test("the timeline groups due and meeting dates; delivered work has nothing due", () => {
  const groups = timeline(
    [
      { id: "a", title: "A", status: "In Progress", deadline: "2027-03-12", meeting_date: "2027-03-24" },
      { id: "b", title: "B", status: "Submitted", deadline: "2027-03-17" },
      { id: "c", title: "C", status: "Delivered", deadline: "2027-03-19", meeting_date: "2027-03-19" },
      { id: "d", title: "D", status: "Submitted", deadline: "2027-07-01" },
      { id: "e", title: "E", status: "Draft", deadline: "2027-03-18" },
    ],
    now,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.events.map((e) => `${e.request.id}:${e.kind}`)]),
    [
      ["Overdue", ["a:due"]],
      ["Today", ["b:due"]],
      ["This week", ["c:meeting", "a:meeting"]],
    ],
  );
  const later = timeline([{ id: "f", status: "Submitted", deadline: "2027-04-10" }], now);
  assert.deepEqual(later.map((g) => g.label), ["Later"]);
  assert.equal(timeline([{ id: "g", status: "Submitted", deadline: "2027-07-01" }], now).length, 0, "past the 60-day horizon");
});

test("notifications read as sentences and open the right page", () => {
  const base = { actor_name: "Pat", request_title: "Spring", request_id: "r1" };
  assert.equal(notificationText({ ...base, kind: "sent" }), 'Pat sent you "Spring"');
  assert.equal(notificationText({ ...base, kind: "assigned", item_name: "Mug" }), 'Pat assigned you "Mug" in "Spring"');
  assert.equal(notificationText({ ...base, kind: "needs_info", item_name: "Mug" }), 'Pat asked a question about "Mug" in "Spring"');
  assert.equal(notificationText({ kind: "changes" }), "Someone asked for changes to an item in a render request");
  assert.equal(notificationText({ ...base, kind: "updated" }), 'Pat sent an update to "Spring"');
  assert.equal(notificationHref({ request_id: "r1", item_id: "i1" }), "/requests/r1/items/i1");
  assert.equal(notificationHref({ request_id: "r1" }), "/requests/r1");
});

test("requests sent to you or yours come first, soonest due first", () => {
  const sorted = sortRequests([
    { id: "x", deadline: "2027-03-18" },
    { id: "y", sent_to_me: true, deadline: "2027-04-01" },
    { id: "z", mine: true, deadline: "2027-03-20" },
    { id: "w", sent_to_me: true },
  ]);
  assert.deepEqual(sorted.map((r) => r.id), ["z", "y", "w", "x"]);
});
