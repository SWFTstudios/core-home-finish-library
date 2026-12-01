import test from "node:test";
import assert from "node:assert/strict";
import { assigneeChange, displayStatus, itemStatusChange, roleFor, rollUpStatus } from "../src/request-status.ts";

const pd = { id: "pd", team: "PD", department: "Product Development" };
const id = { id: "id", team: "ID", department: "Industrial Design" };
const gd = { id: "gd", team: "GD", department: "Graphic Design" };
const admin = { id: "ad", team: "Admin", department: null };
const access = { "Industrial Design": "edit", "Graphic Design": "comment" } as const;

test("roles: the preparer (and Admins), the render team, commenters and viewers", () => {
  assert.equal(roleFor(pd, "pd", "edit"), "preparer");
  assert.equal(roleFor(admin, "pd", "edit"), "preparer");
  assert.equal(roleFor(id, "pd", access["Industrial Design"]), "renderer");
  assert.equal(roleFor(gd, "pd", access["Graphic Design"]), "commenter");
  assert.equal(roleFor(gd, "pd", "view"), "viewer");
});

test("the render team moves items up to ready for review, but can't approve", () => {
  assert.equal(itemStatusChange("renderer", false, "Not Started", "In Progress"), null);
  assert.equal(itemStatusChange("renderer", false, "In Progress", "Needs Info"), null);
  assert.equal(itemStatusChange("renderer", false, "Changes Requested", "In Progress"), null);
  assert.equal(itemStatusChange("renderer", false, "In Progress", "Ready for Review"), null);
  assert.equal(itemStatusChange("renderer", false, null, "In Progress"), null, "no status counts as not started");
  assert.ok(itemStatusChange("renderer", false, "Ready for Review", "Approved"));
  assert.ok(itemStatusChange("renderer", false, "Ready for Review", "Changes Requested"));
  assert.ok(itemStatusChange("renderer", false, "Approved", "In Progress"), "approved items stay approved");
});

test("the preparer approves or asks for changes once an item is ready", () => {
  assert.equal(itemStatusChange("preparer", false, "Ready for Review", "Approved"), null);
  assert.equal(itemStatusChange("preparer", false, "Ready for Review", "Changes Requested"), null);
  assert.equal(itemStatusChange("preparer", false, "Approved", "Changes Requested"), null, "reopen an approved item");
  assert.ok(itemStatusChange("preparer", false, "In Progress", "Approved"));
  assert.ok(itemStatusChange("preparer", false, "In Progress", "Ready for Review"));
  assert.equal(itemStatusChange("preparer", true, "Not Started", "Approved"), null, "Admins can do anything");
});

test("commenters and viewers can't change statuses; unknown statuses are refused", () => {
  assert.ok(itemStatusChange("commenter", false, "In Progress", "Ready for Review"));
  assert.ok(itemStatusChange("viewer", false, "In Progress", "Ready for Review"));
  assert.match(itemStatusChange("preparer", true, "In Progress", "Shipped") ?? "", /status must be one of/);
  assert.equal(itemStatusChange("viewer", false, "In Progress", "In Progress"), null, "no change is fine");
});

test("assignment: the render team takes items; the preparer hands them out", () => {
  assert.equal(assigneeChange("renderer", false, "id", null, "id"), null);
  assert.equal(assigneeChange("renderer", false, "id", "id", null), null);
  assert.ok(assigneeChange("renderer", false, "id", null, "someone-else"));
  assert.ok(assigneeChange("renderer", false, "id", "someone-else", null));
  assert.ok(assigneeChange("renderer", false, "id", "someone-else", "id"), "taking someone else's item");
  assert.equal(assigneeChange("preparer", false, "pd", "id", "id2"), null);
  assert.ok(assigneeChange("commenter", false, "gd", null, "gd"));
});

test("the request's status follows its items once submitted", () => {
  assert.equal(rollUpStatus("Draft", ["Approved"]), "Draft");
  assert.equal(rollUpStatus("Submitted", []), "Submitted");
  assert.equal(rollUpStatus("Submitted", ["Not Started", null]), "Submitted");
  assert.equal(rollUpStatus("Submitted", ["Not Started", "In Progress"]), "In Progress");
  assert.equal(rollUpStatus("In Progress", ["Approved", "Changes Requested"]), "Revision Requested");
  assert.equal(rollUpStatus("Revision Requested", ["Approved", "In Progress"]), "In Progress");
  assert.equal(rollUpStatus("In Progress", ["Approved", "Approved"]), "Delivered");
  assert.equal(rollUpStatus("Delivered", ["Approved", "Changes Requested"]), "Revision Requested");
});

test("on screen: In Review while everything open waits on the preparer; Archived wins", () => {
  assert.equal(displayStatus("In Progress", ["Approved", "Ready for Review"]), "In Review");
  assert.equal(displayStatus("In Progress", ["Ready for Review", "In Progress"]), "In Progress");
  assert.equal(displayStatus("Delivered", ["Approved"]), "Delivered");
  assert.equal(displayStatus("Delivered", ["Approved"], "2027-04-01T00:00:00Z"), "Archived");
});
