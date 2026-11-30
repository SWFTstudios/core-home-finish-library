const OPEN = new Set(["Draft", "Submitted", "Revision Requested"]);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse a YYYY-MM-DD deadline as a local calendar day (Date.parse would read it as UTC). */
function deadlineDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Headline counts for the dashboard tiles. "Due soon" is undelivered work due within the next 7 days, or overdue. */
export function summarizeRequests(requests, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const horizon = new Date(today.getTime() + 7 * DAY_MS);
  const summary = { total: requests.length, open: 0, inProgress: 0, dueSoon: 0, delivered: 0 };
  for (const r of requests) {
    if (OPEN.has(r.status)) summary.open += 1;
    if (r.status === "In Progress") summary.inProgress += 1;
    if (r.status === "Delivered") {
      summary.delivered += 1;
      continue;
    }
    const due = deadlineDay(r.deadline);
    if (due && due <= horizon) summary.dueSoon += 1;
  }
  return summary;
}

export function greetingFor(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
