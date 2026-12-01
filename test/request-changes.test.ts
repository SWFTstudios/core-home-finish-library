import test from "node:test";
import assert from "node:assert/strict";
import {
  changeLine,
  colorwaysText,
  describeRequest,
  diffDescriptions,
  isTrackedWrite,
  mergePending,
  summarizeChanges,
  tracksChanges,
  updateRecipients,
} from "../src/request-changes.ts";

const item = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  name: "Whisk",
  option_label: "Option 1",
  finish_name: "Matte Black",
  arrangement: "single",
  variants: [{ label: "Colorway 1", parts: [{ part: "Handle", palette_name: "Crepe" }] }],
  assets: [{ filename: "front.jpg" }],
  ...over,
});
const request = { title: "Spring line review", deadline: "2027-03-20", round: 1 };

test("a request is described as labelled values, with enum labels and readable colorways", () => {
  const d = describeRequest(request, { items: [item()], palette: [{ name: "Crepe", pantone: "5035 C" }] });
  assert.equal(d["request:title"].value, "Spring line review");
  assert.equal(d["request:account"].value, null);
  assert.equal(d["palette"].value, "Crepe (5035 C)");
  assert.equal(d["item:i1"].value, "Whisk · Option 1");
  assert.equal(d["item:i1:arrangement"].value, "Single");
  assert.equal(d["item:i1:finish"].value, "Matte Black");
  assert.equal(d["item:i1:colorways"].value, "Colorway 1: Handle Crepe");
  assert.equal(d["item:i1:finish"].itemName, "Whisk · Option 1");
  assert.equal(colorwaysText([{ label: "Set 2", print_name: "Wavecrest", quantity: 4, parts: [] }]), "Set 2 (print Wavecrest, 4 pcs)");
});

test("diffs name each changed field; added or removed items are one change each", () => {
  const before = describeRequest(request, { items: [item()] });
  const after = describeRequest({ ...request, deadline: "2027-03-27" }, {
    items: [item({ finish_name: "Gold", assets: [{ filename: "front.jpg" }, { filename: "side.jpg" }] }), item({ id: "i2", name: "Ladle", option_label: null })],
  });
  const changes = diffDescriptions(before, after);
  assert.deepEqual(changes.map((c) => c.change_key), ["request:deadline", "item:i1:finish", "item:i1:files", "item:i2"]);
  assert.deepEqual(changes.map(changeLine), [
    "Due date: 2027-03-20 → 2027-03-27",
    "Whisk · Option 1: Finish: Matte Black → Gold",
    "Whisk · Option 1: Files: added side.jpg",
    "Added item Ladle",
  ]);
  const removed = diffDescriptions(after, before);
  assert.ok(removed.some((c) => changeLine(c) === "Removed item Ladle"));
  assert.equal(removed.filter((c) => c.item_id === "i2").length, 1);
  assert.deepEqual(diffDescriptions(before, before), []);
});

test("changes not yet sent merge: first before, latest after; changed back drops out", () => {
  const pending = [
    { id: "a", change_key: "request:deadline", item_id: null, item_name: null, label: "Due date", old_value: "2027-03-20", new_value: "2027-03-27" },
    { id: "b", change_key: "item:i1:finish", item_id: "i1", item_name: "Whisk", label: "Finish", old_value: "Matte Black", new_value: "Gold" },
  ];
  const plan = mergePending(pending, [
    { change_key: "request:deadline", item_id: null, item_name: null, label: "Due date", old_value: "2027-03-27", new_value: "2027-04-03" },
    { change_key: "item:i1:finish", item_id: "i1", item_name: "Whisk", label: "Finish", old_value: "Gold", new_value: "Matte Black" },
    { change_key: "request:round", item_id: null, item_name: null, label: "Round", old_value: "1", new_value: "2" },
  ]);
  assert.deepEqual(plan.updates, [{ id: "a", new_value: "2027-04-03", item_name: null }]);
  assert.deepEqual(plan.deletes, ["b"]);
  assert.deepEqual(plan.inserts.map((c) => c.change_key), ["request:round"]);
});

test("lines for set, cleared and long values; a summary caps the list", () => {
  const base = { change_key: "request:account", item_id: null, item_name: null, label: "Account" };
  assert.equal(changeLine({ ...base, old_value: null, new_value: "Retailer A" }), "Account set to Retailer A");
  assert.equal(changeLine({ ...base, old_value: "Retailer A", new_value: null }), "Account cleared (was Retailer A)");
  assert.match(changeLine({ ...base, label: "Notes", old_value: "x".repeat(200), new_value: "short" }), /^Notes: x{59}… → short$/);
  const many = Array.from({ length: 10 }, (_, i) => ({ ...base, old_value: null, new_value: String(i) }));
  const lines = summarizeChanges(many, 8);
  assert.equal(lines.length, 9);
  assert.equal(lines[8], "and 2 more changes");
});

test("only sent requests' writes to the request, items, colorways and files are tracked", () => {
  assert.equal(tracksChanges("Draft"), false);
  assert.equal(tracksChanges("Submitted"), true);
  assert.equal(isTrackedWrite("PATCH", undefined), true);
  assert.equal(isTrackedWrite("GET", "items"), false);
  assert.equal(isTrackedWrite("POST", "items/abc/variants"), true);
  assert.equal(isTrackedWrite("DELETE", "assets/abc"), true);
  assert.equal(isTrackedWrite("POST", "comments"), false);
  assert.equal(isTrackedWrite("PUT", "people"), false);
});

test("everyone linked hears once each, never the sender", () => {
  assert.deepEqual(
    updateRecipients([{ email: "ID@example.test" }, { email: "gd@example.test" }], "pd@example.test", ["id@example.test", null], "gd@example.test"),
    ["pd@example.test", "id@example.test"],
  );
});
