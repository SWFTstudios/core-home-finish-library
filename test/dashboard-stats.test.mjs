import test from "node:test";
import assert from "node:assert/strict";
import { greetingFor, summarizeRequests } from "../public/js/dashboard-stats.js";

const now = new Date(2026, 10, 19, 15, 0);

test("tiles count open, in-progress and delivered work", () => {
  const s = summarizeRequests(
    [
      { status: "Draft" },
      { status: "Submitted" },
      { status: "Revision Requested" },
      { status: "In Progress" },
      { status: "Delivered" },
    ],
    now,
  );
  assert.deepEqual(s, { total: 5, open: 3, inProgress: 1, dueSoon: 0, delivered: 1 });
});

test("due soon covers overdue and the next 7 days, but not delivered work", () => {
  const s = summarizeRequests(
    [
      { status: "Submitted", deadline: "2026-11-10" },
      { status: "In Progress", deadline: "2026-11-19" },
      { status: "Draft", deadline: "2026-11-26" },
      { status: "Draft", deadline: "2026-11-27" },
      { status: "Delivered", deadline: "2026-11-20" },
      { status: "Submitted", deadline: null },
    ],
    now,
  );
  assert.equal(s.dueSoon, 3);
});

test("greeting follows the time of day", () => {
  assert.equal(greetingFor(new Date(2026, 0, 1, 9)), "Good morning");
  assert.equal(greetingFor(new Date(2026, 0, 1, 13)), "Good afternoon");
  assert.equal(greetingFor(new Date(2026, 0, 1, 20)), "Good evening");
});
