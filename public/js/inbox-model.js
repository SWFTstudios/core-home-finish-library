/**
 * The inbox's logic without the page: what needs the person, a timeline of due and meeting dates,
 * and notifications in words. Pure, so it is unit tested in Node (test/inbox-model.test.mjs).
 */

const DAY = 24 * 60 * 60 * 1000;

function dayIndex(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

function today(now) {
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY);
}

const itemPath = (requestId, itemId) => (itemId ? `/requests/${requestId}/items/${itemId}` : `/requests/${requestId}`);
const itemTitle = (row) => [row.name ?? row.item_name, row.option_label].filter(Boolean).join(" · ");

/**
 * Things waiting on the person, most urgent first: questions to answer, items to review, changes
 * asked of them, and items assigned to them.
 */
export function needsYou({ assigned = [], questions = [], waiting = [] }, now = new Date()) {
  const rows = [];
  for (const q of questions) {
    rows.push({
      kind: "question",
      label: `Answer ${q.author_name ?? "ID"}'s question`,
      detail: [q.item_name, q.request_title].filter(Boolean).join(" · "),
      quote: q.body,
      href: itemPath(q.request_id, q.item_id),
      deadline: q.deadline ?? null,
      rank: 0,
    });
  }
  for (const i of waiting) {
    if (i.status === "Needs Info") continue; // its question is listed above
    rows.push({ kind: "review", label: `Review ${itemTitle(i) || "an item"}`, detail: i.request_title, href: itemPath(i.request_id, i.id), deadline: i.deadline ?? null, rank: 1 });
  }
  for (const i of assigned) {
    const changes = i.status === "Changes Requested";
    rows.push({
      kind: changes ? "changes" : "assigned",
      label: changes ? `Make changes to ${itemTitle(i)}` : itemTitle(i) || "An item",
      detail: [i.request_title, changes ? null : i.status].filter(Boolean).join(" · "),
      href: itemPath(i.request_id, i.id),
      deadline: i.deadline ?? null,
      rank: changes ? 1 : 2,
    });
  }
  const t = today(now);
  // Overdue and soonest first within each kind of task.
  return rows
    .map((r) => ({ ...r, days: dayIndex(r.deadline) === null ? null : dayIndex(r.deadline) - t }))
    .sort((a, b) => a.rank - b.rank || (a.days ?? 1e9) - (b.days ?? 1e9));
}

/** "today", "tomorrow", "in 3 days", "2 days ago", or a date further out. */
export function relativeDay(value, now = new Date()) {
  const d = dayIndex(value);
  if (d === null) return "";
  const diff = d - today(now);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff === -1) return "yesterday";
  if (diff > 1 && diff <= 14) return `in ${diff} days`;
  if (diff < -1 && diff >= -14) return `${-diff} days ago`;
  const [y, m, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * Due dates and meeting dates of the person's requests, grouped: Overdue, Today, This week (next 7
 * days), Later (up to `horizonDays`). Delivered requests have nothing due; their meetings still show.
 */
export function timeline(requests, now = new Date(), horizonDays = 60) {
  const t = today(now);
  const events = [];
  for (const r of requests) {
    const due = dayIndex(r.deadline);
    if (due !== null && r.status !== "Delivered" && r.status !== "Draft") events.push({ kind: "due", day: due, date: r.deadline, request: r });
    const meet = dayIndex(r.meeting_date);
    if (meet !== null && meet >= t) events.push({ kind: "meeting", day: meet, date: r.meeting_date, request: r });
  }
  const groups = [
    { id: "overdue", label: "Overdue", test: (d) => d < t },
    { id: "today", label: "Today", test: (d) => d === t },
    { id: "week", label: "This week", test: (d) => d > t && d <= t + 7 },
    { id: "later", label: "Later", test: (d) => d > t + 7 && d <= t + horizonDays },
  ];
  return groups
    .map((g) => ({ id: g.id, label: g.label, events: events.filter((e) => g.test(e.day)).sort((a, b) => a.day - b.day || (a.kind === "meeting" ? -1 : 1)) }))
    .filter((g) => g.events.length);
}

/** A notification as a sentence. */
export function notificationText(n) {
  const who = n.actor_name || "Someone";
  const title = n.request_title ? `"${n.request_title}"` : "a render request";
  const item = n.item_name ? `"${n.item_name}"` : "an item";
  switch (n.kind) {
    case "sent":
      return `${who} sent you ${title}`;
    case "added":
      return `${who} added you to ${title}`;
    case "assigned":
      return `${who} assigned you ${item} in ${title}`;
    case "needs_info":
      return `${who} asked a question about ${item} in ${title}`;
    case "changes":
      return `${who} asked for changes to ${item} in ${title}`;
    case "updated":
      return `${who} sent an update to ${title}`;
    default:
      return `${who} updated ${title}`;
  }
}

/** Where a notification goes when opened. */
export function notificationHref(n) {
  return n.request_id ? itemPath(n.request_id, n.item_id) : "/inbox/";
}

/** The person's requests: ones sent to them or theirs first, then the rest; soonest due first. */
export function sortRequests(requests) {
  const due = (r) => dayIndex(r.deadline) ?? 1e9;
  return [...requests].sort((a, b) => Number(!!(b.sent_to_me || b.mine)) - Number(!!(a.sent_to_me || a.mine)) || due(a) - due(b));
}
