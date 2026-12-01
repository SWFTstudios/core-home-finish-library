import test from "node:test";
import assert from "node:assert/strict";
import { addBusinessDays, greetingFor, rowStatus, summarizeRequests } from "../public/js/dashboard-stats.js";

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
  assert.deepEqual(s, { total: 5, open: 3, inProgress: 1, dueSoon: 0, delivered: 1, needsInfo: 0 });
});

test("due soon covers overdue work and the next 3 business days, but not delivered work", () => {
  // now is Thursday 19 November 2026; 3 business days later is Tuesday 24 November.
  const s = summarizeRequests(
    [
      { status: "Submitted", deadline: "2026-11-10" },
      { status: "In Progress", deadline: "2026-11-19" },
      { status: "Draft", deadline: "2026-11-24" },
      { status: "Draft", deadline: "2026-11-25" },
      { status: "Delivered", deadline: "2026-11-20" },
      { status: "Submitted", deadline: null },
    ],
    now,
  );
  assert.equal(s.dueSoon, 3);
});

test("business days skip weekends", () => {
  const fri = new Date(2026, 10, 20);
  assert.equal(addBusinessDays(fri, 1).getDate(), 23, "Friday + 1 = Monday");
  assert.equal(addBusinessDays(fri, 3).getDate(), 25);
  assert.equal(addBusinessDays(new Date(2026, 10, 21), 1).getDate(), 23, "Saturday + 1 = Monday");
});

test("archived requests are left out; requests waiting on PD are counted", () => {
  const s = summarizeRequests(
    [
      { status: "Delivered", archived_at: "2026-11-01" },
      { status: "In Progress", needs_info_count: 2 },
      { status: "Submitted", needs_info_count: 0 },
    ],
    now,
  );
  assert.equal(s.total, 2);
  assert.equal(s.delivered, 0);
  assert.equal(s.needsInfo, 1);
});

test("list rows show In Review and Archived", () => {
  assert.equal(rowStatus({ status: "In Progress", item_count: 3, ready_count: 2, approved_count: 1 }), "In Review");
  assert.equal(rowStatus({ status: "In Progress", item_count: 3, ready_count: 1, approved_count: 1 }), "In Progress");
  assert.equal(rowStatus({ status: "Delivered", archived_at: "x" }), "Archived");
  assert.equal(rowStatus({ status: "Submitted" }), "Submitted");
});

test("greeting follows the time of day", () => {
  assert.equal(greetingFor(new Date(2026, 0, 1, 9)), "Good morning");
  assert.equal(greetingFor(new Date(2026, 0, 1, 13)), "Good afternoon");
  assert.equal(greetingFor(new Date(2026, 0, 1, 20)), "Good evening");
});
