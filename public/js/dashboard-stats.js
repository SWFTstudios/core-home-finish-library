const OPEN = new Set(["Draft", "Submitted", "Revision Requested"]);

/** Parse a YYYY-MM-DD deadline as a local calendar day (Date.parse would read it as UTC). */
function deadlineDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** The day `n` business days (Mon–Fri) after `day`. */
export function addBusinessDays(day, n) {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  let left = n;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) left -= 1;
  }
  return d;
}

/**
 * Headline counts for the dashboard tiles, over the requests the list shows (archived ones are
 * left out). "Due soon" is undelivered work due within 3 business days, or overdue.
 */
export function summarizeRequests(requests, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const horizon = addBusinessDays(today, 3);
  const active = requests.filter((r) => !r.archived_at);
  const summary = { total: active.length, open: 0, inProgress: 0, dueSoon: 0, delivered: 0, needsInfo: 0 };
  for (const r of active) {
    if (OPEN.has(r.status)) summary.open += 1;
    if (r.status === "In Progress") summary.inProgress += 1;
    if (r.needs_info_count) summary.needsInfo += 1;
    if (r.status === "Delivered") {
      summary.delivered += 1;
      continue;
    }
    const due = deadlineDay(r.deadline);
    if (due && due <= horizon) summary.dueSoon += 1;
  }
  return summary;
}

/** The status a list row shows: Archived, In Review (everything open is ready for review), or the stored one. */
export function rowStatus(r) {
  if (r.archived_at) return "Archived";
  const total = r.item_count ?? 0;
  const ready = r.ready_count ?? 0;
  const approved = r.approved_count ?? 0;
  if (r.status === "In Progress" && ready > 0 && ready + approved === total) return "In Review";
  return r.status;
}

export function greetingFor(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
