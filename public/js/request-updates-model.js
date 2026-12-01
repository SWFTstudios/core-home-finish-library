/**
 * Words for the update bar on a sent render request (request-updates.js). Pure, so it is unit
 * tested in Node (test/request-updates-model.test.mjs).
 */

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "3 changes haven't been sent to anyone yet." / "Everyone has the latest." */
export function pendingText(count) {
  if (!count) return "Everyone on this request has the latest.";
  return `${plural(count, "change")} ${count === 1 ? "hasn't" : "haven't"} been sent to anyone yet.`;
}

/** "Goes to 4 people by email and in their inbox." */
export function recipientsText(count) {
  if (!count) return "Nobody else is on this request yet. Add people on the Program step to send them updates.";
  return `Goes to ${plural(count, "person", "people")} on this request, by email and in their inbox.`;
}

/** "Updated by Indy Designer · Dec 1, 3:04 PM" (the date's year only when it isn't this year). */
export function updateMeta(update, now = new Date()) {
  const at = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(update.sent_at) ? update.sent_at : `${update.sent_at.replace(" ", "T")}Z`);
  const sameYear = at.getFullYear() === now.getFullYear();
  const when = at.toLocaleString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
  return `Updated by ${update.sent_by_name || "someone"} · ${when}`;
}

/** "What changed (3)" for an update's details toggle; null when it was only a note. */
export function changesToggle(update) {
  const n = update.lines?.length ?? 0;
  return n ? `What changed (${n})` : null;
}

/** "Update sent to 4 people." */
export function sentText(notified) {
  return notified ? `Update sent to ${plural(notified, "person", "people")}.` : "Update saved. Nobody else is on this request yet.";
}
