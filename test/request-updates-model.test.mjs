import test from "node:test";
import assert from "node:assert/strict";
import { changesToggle, pendingText, recipientsText, sentText, updateMeta } from "../public/js/request-updates-model.js";

test("pending and recipient counts in words", () => {
  assert.equal(pendingText(0), "Everyone on this request has the latest.");
  assert.equal(pendingText(1), "1 change hasn't been sent to anyone yet.");
  assert.equal(pendingText(3), "3 changes haven't been sent to anyone yet.");
  assert.match(recipientsText(0), /^Nobody else/);
  assert.equal(recipientsText(1), "Goes to 1 person on this request, by email and in their inbox.");
  assert.equal(sentText(4), "Update sent to 4 people.");
});

test("an update's line names who sent it and when, in local time", () => {
  const now = new Date("2027-03-02T12:00:00Z");
  const meta = updateMeta({ sent_by_name: "Indy Designer", sent_at: "2027-03-01T15:04:00.000Z" }, now);
  assert.match(meta, /^Updated by Indy Designer · Mar 1, \d{1,2}:04 (AM|PM)$/);
  assert.match(updateMeta({ sent_at: "2026-12-01 10:00:00" }, now), /^Updated by someone · Dec 1, 2026/);
  assert.equal(changesToggle({ lines: ["a", "b"] }), "What changed (2)");
  assert.equal(changesToggle({ lines: [] }), null);
});
