import test from "node:test";
import assert from "node:assert/strict";
import { cleanPeople, dedupeKey, diffPeople, maxLevel, notificationCopy, notificationEmail } from "../src/request-people.ts";

test("people: company addresses only, a level each, no repeats", () => {
  const { value, errors } = cleanPeople(
    [" Pat@CoreHome.com ", { email: "sam@corehome.com", level: "view" }, "pat@corehome.com", "x@gmail.com", "nope", { email: "a@corehome.com", level: "owner" }],
    "corehome.com",
  );
  assert.deepEqual(value, [
    { email: "pat@corehome.com", level: "edit" },
    { email: "sam@corehome.com", level: "view" },
  ]);
  assert.equal(errors.length, 3);
  assert.ok(errors.some((e) => e.includes("@corehome.com")));
  assert.deepEqual(cleanPeople("pat", "corehome.com").errors, ["people must be a list"]);
});

test("diff names who is new, removed and changed", () => {
  const d = diffPeople(
    [{ email: "a@x", level: "edit" }, { email: "b@x", level: "view" }],
    [{ email: "b@x", level: "edit" }, { email: "c@x", level: "edit" }],
  );
  assert.deepEqual(d.added.map((p) => p.email), ["c@x"]);
  assert.deepEqual(d.removed.map((p) => p.email), ["a@x"]);
  assert.deepEqual(d.changed.map((p) => p.email), ["b@x"]);
});

test("the higher access level wins", () => {
  assert.equal(maxLevel("view", "edit"), "edit");
  assert.equal(maxLevel("comment", null), "comment");
  assert.equal(maxLevel(null, null), null);
});

test("sent and added share one key per person, so nobody is emailed twice", () => {
  assert.equal(dedupeKey("sent", "r1", "a@x"), "sent:r1:a@x");
  assert.equal(dedupeKey("added", "r1", "a@x"), "sent:r1:a@x");
  assert.equal(dedupeKey("assigned", "r1", "a@x"), null);
});

const base = {
  requestTitle: "Spring line review",
  requestUrl: "https://example.test/requests/r1",
  signInUrl: "https://example.test/login/?next=%2Frequests%2Fr1",
  actorName: "Pat Preparer",
  dueDate: "Mar 20",
  invited: false,
};

test("a sent request names who sent it and links to it", () => {
  const c = notificationCopy({ ...base, kind: "sent" });
  assert.equal(c.subject, "Pat Preparer sent you a render request: Spring line review");
  assert.deepEqual(c.lines, ['Pat Preparer sent you the render request "Spring line review".', "It's due Mar 20."]);
  assert.equal(c.url, base.requestUrl);
});

test("people who haven't signed in get an invite that links to sign-in", () => {
  const c = notificationCopy({ ...base, kind: "added", invited: true });
  assert.match(c.subject, /invited you/);
  assert.ok(c.lines.at(-1)?.includes("Sign in with your Core Home email address"));
  assert.equal(c.button, "Sign in to see it");
  assert.equal(c.url, base.signInUrl);
});

test("assignments, questions and change requests say what they're about", () => {
  assert.equal(notificationCopy({ ...base, kind: "assigned", itemName: "Whisk" }).subject, "Pat Preparer assigned you Whisk in Spring line review");
  const q = notificationCopy({ ...base, kind: "needs_info", itemName: "Whisk", note: "Which Pantone?" });
  assert.equal(q.subject, "Question about Whisk");
  assert.equal(q.lines[1], '"Which Pantone?"');
  assert.equal(notificationCopy({ ...base, kind: "changes", itemName: "Whisk" }).subject, "Changes requested: Whisk");
});

test("email HTML escapes what people typed", () => {
  const e = notificationEmail({ ...base, kind: "needs_info", itemName: "<b>Mug</b>", note: '<script>alert("x")</script>' });
  assert.ok(!e.html.includes("<script>"));
  assert.ok(e.html.includes("&lt;script&gt;"));
  assert.ok(e.text.includes("Answer it: https://example.test/requests/r1"));
});
