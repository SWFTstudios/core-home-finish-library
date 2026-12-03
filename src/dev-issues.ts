/**
 * The issue checker behind the developer analytics window (/dev/): looks at the usage counters, the
 * live log, the database and the file bucket for errors, slow or heavy routes, unexpected writes,
 * orphaned or missing files, empty tables and failures that would otherwise go unnoticed, and says
 * what to do about each. A cron trigger runs it every hour and emails new issues to
 * ISSUE_ALERT_EMAILS (subject starts with ALERT_TAG, so a mail rule can file them).
 * Spec: docs/17-developer-analytics.md.
 */
import { METER_ROUTE } from "./usage-meter.ts";

type Severity = "high" | "medium" | "low";

interface Issue {
  /** Stable for the same problem, so it is emailed once and tracked while it lasts. */
  id: string;
  severity: Severity;
  title: string;
  /** What was seen, with the numbers. */
  detail: string;
  /** What to do about it. */
  fix: string;
  /** Where it shows in the window: a route, a table, a file folder, an allowance or the whole app. */
  where: { section: "routes" | "tables" | "files" | "limits" | "app"; key?: string };
}

export interface IssueEnv {
  DB: D1Database;
  RENDERS?: R2Bucket;
  USAGE_METER?: string;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  /** Who gets issue emails (comma separated). Empty: no emails. */
  ISSUE_ALERT_EMAILS?: string;
  /** The app's address for links in the email; defaults to the production Worker. */
  APP_ORIGIN?: string;
}

/** Every alert subject starts with this, so an Outlook rule can move them into their own folder. */
export const ALERT_TAG = "[Core Finish Library]";
const DEFAULT_ORIGIN = "https://core-home-finish-library.elombe.workers.dev";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** A high issue that is still open is emailed again after this long. */
const REMIND_HIGH_MS = DAY;
const MAX_LIST_PAGES = 20;

/** Thresholds, named so the window and the docs can quote them. */
const LIMITS = {
  slowMs: 1500,
  verySlowMs: 5000,
  heavyRowsPerRequest: 2000,
  minRequests: 3,
  notFoundPerDay: 20,
  rejectedPerDay: 5,
  meterShare: 0.8,
  meterMinRows: 200,
  expiredSessions: 200,
  unusedCodesPerDay: 3,
  allowanceNear: 0.75,
};

/** Workers Paid allowances (the account's plan); public/js/dev-analytics-model.js has both plans. */
const PAID_MONTH = [
  { id: "requests", label: "Worker requests", max: 10_000_000 },
  { id: "d1RowsRead", label: "Database rows read", max: 25_000_000_000 },
  { id: "d1RowsWritten", label: "Database rows written", max: 50_000_000 },
] as const;
const PAID_STORAGE = { d1Bytes: 5e9, r2Bytes: 10e9 };

interface RouteTotals {
  route: string;
  requests: number;
  errors: number;
  msTotal: number;
  d1RowsRead: number;
  d1RowsWritten: number;
}

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (v: number) => `${Math.round(v * 100)}%`;
function bytes(v: number) {
  if (v < 1000) return `${v} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    v /= 1000;
    i += 1;
  } while (v >= 1000 && i < units.length - 1);
  return `${Number(v.toFixed(1))} ${units[i]}`;
}
const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;

async function count(db: D1Database, sql: string, ...binds: unknown[]): Promise<number | null> {
  try {
    const row = await db.prepare(sql).bind(...binds).first<{ n: number }>();
    return row?.n ?? 0;
  } catch {
    return null; // table not there yet (migration not run); other checks cover that
  }
}

// ---------------------------------------------------------------- traffic: errors, speed, reads, writes

async function trafficIssues(db: D1Database, now: number, meterOn: boolean): Promise<Issue[]> {
  const out: Issue[] = [];
  const since = new Date(now - DAY).toISOString().slice(0, 13) + ":00";
  const lastHour = new Date(now - HOUR).toISOString().slice(0, 13) + ":00";
  let rows: (RouteTotals & { hour: string })[];
  try {
    rows = (
      await db
        .prepare(
          `SELECT hour, route, requests, errors, ms_total AS msTotal, d1_rows_read AS d1RowsRead, d1_rows_written AS d1RowsWritten
           FROM usage_hourly WHERE hour >= ?`,
        )
        .bind(since)
        .all<RouteTotals & { hour: string }>()
    ).results;
  } catch (err) {
    if (!String(err).includes("no such table")) throw err;
    return [
      {
        id: "meter:tables-missing",
        severity: "high",
        title: "The usage tables are missing",
        detail: "Nothing is being counted, so this window and the issue checker see no traffic.",
        fix: "Run npm run db:migrate:usage against the remote database, then reload.",
        where: { section: "app" },
      },
    ];
  }

  const routes = new Map<string, RouteTotals>();
  for (const r of rows) {
    const t = routes.get(r.route) ?? { route: r.route, requests: 0, errors: 0, msTotal: 0, d1RowsRead: 0, d1RowsWritten: 0 };
    t.requests += r.requests;
    t.errors += r.errors;
    t.msTotal += r.msTotal;
    t.d1RowsRead += r.d1RowsRead;
    t.d1RowsWritten += r.d1RowsWritten;
    routes.set(r.route, t);
  }

  for (const t of routes.values()) {
    if (t.route === METER_ROUTE) continue;
    const where = { section: "routes" as const, key: t.route };
    if (t.errors > 0) {
      const share = t.errors / Math.max(t.requests, 1);
      out.push({
        id: `errors:${t.route}`,
        severity: share >= 0.05 || t.errors >= 5 ? "high" : "medium",
        title: `Server errors on ${t.route}`,
        detail: `${plural(t.errors, "request")} of ${n(t.requests)} failed with a 5xx in the last 24 hours (${pct(share)}).`,
        fix: `Find the failing calls in Live activity (status 500+), then read the exception in Cloudflare Workers logs (Observability, or npx wrangler tail) for ${t.route}. Add a test that reproduces it before fixing.`,
        where,
      });
    }
    if (t.requests >= LIMITS.minRequests) {
      const avg = t.msTotal / t.requests;
      if (avg >= LIMITS.slowMs) {
        out.push({
          id: `slow:${t.route}`,
          severity: avg >= LIMITS.verySlowMs ? "high" : "medium",
          title: `${t.route} is slow`,
          detail: `The server took ${n(avg)} ms on average over ${plural(t.requests, "request")} in the last 24 hours (the warning starts at ${n(LIMITS.slowMs)} ms).`,
          fix: "Check how many queries it runs one after another; batch them with DB.batch, add an index for its WHERE clause, or cache the answer if it rarely changes.",
          where,
        });
      }
      const perRequest = t.d1RowsRead / t.requests;
      if (perRequest >= LIMITS.heavyRowsPerRequest) {
        out.push({
          id: `heavy-reads:${t.route}`,
          severity: "medium",
          title: `${t.route} reads a lot of the database`,
          detail: `${n(perRequest)} rows read per request (${n(t.d1RowsRead)} over ${plural(t.requests, "request")}). That usually means a full table scan.`,
          fix: "Run the route's query with EXPLAIN QUERY PLAN; add an index for the columns it filters or joins on, or add a LIMIT.",
          where,
        });
      }
    }
  }

  // Error spike: the last hour against the rest of the day.
  const errorsLastHour = rows.filter((r) => r.hour >= lastHour).reduce((s, r) => s + r.errors, 0);
  const errorsBefore = rows.filter((r) => r.hour < lastHour).reduce((s, r) => s + r.errors, 0);
  if (errorsLastHour >= 3 && errorsLastHour > 3 * (errorsBefore / 23)) {
    out.push({
      id: "errors:spike",
      severity: "high",
      title: "Server errors are spiking",
      detail: `${plural(errorsLastHour, "server error")} in the last hour, against ${n(errorsBefore)} in the 23 hours before.`,
      fix: "Check whether a deploy just went out (Cloudflare dashboard → Workers → Deployments); roll back with npx wrangler rollback if it did, then look at the errors in Workers logs.",
      where: { section: "app" },
    });
  }

  const notFound = routes.get("(not found)")?.requests ?? 0;
  if (notFound >= LIMITS.notFoundPerDay) {
    out.push({
      id: "not-found",
      severity: "low",
      title: "Many requests for addresses that don't exist",
      detail: `${n(notFound)} requests got a 404 in the last 24 hours.`,
      fix: "Open Live activity or Workers logs to see the addresses. A broken link or missing asset in the app needs fixing; bots probing for /wp-admin and the like can be ignored.",
      where: { section: "routes", key: "(not found)" },
    });
  }

  // The meter's own writes against everything else.
  const meterRows = routes.get(METER_ROUTE)?.d1RowsWritten ?? 0;
  const allRows = [...routes.values()].reduce((s, t) => s + t.d1RowsWritten, 0);
  if (meterRows >= LIMITS.meterMinRows && meterRows / Math.max(allRows, 1) >= LIMITS.meterShare) {
    out.push({
      id: "meter:overhead",
      severity: "low",
      title: "The analytics meter writes more than the app",
      detail: `${pct(meterRows / allRows)} of database rows written in the last 24 hours (${n(meterRows)} of ${n(allRows)}) were the meter saving its own counters.`,
      fix: "Fine on Workers Paid (50 million writes a month). To cut it, raise FLUSH_DELAY_MS in src/usage-meter.ts, or stop logging small API calls in isNotable.",
      where: { section: "routes", key: METER_ROUTE },
    });
  }

  if (!meterOn) {
    out.push({
      id: "meter:off",
      severity: "low",
      title: "Usage metering is switched off",
      detail: "USAGE_METER is set to off, so no new traffic is counted and traffic checks can't see problems.",
      fix: "Remove USAGE_METER (or set it to on) in the Worker's settings and deploy.",
      where: { section: "app" },
    });
  } else if (!rows.length) {
    const active = await count(db, "SELECT COUNT(*) AS n FROM sessions WHERE last_seen_at >= ?", now - DAY);
    if (active) {
      out.push({
        id: "meter:silent",
        severity: "high",
        title: "The meter is saving nothing",
        detail: `${plural(active, "person was", "people were")} active in the last 24 hours, but no usage was recorded. The meter's writes are failing without an error to the user.`,
        fix: "Look for “[usage] could not save usage numbers” in Workers logs; most often migration 013 is missing on the remote database (npm run db:migrate:usage).",
        where: { section: "app" },
      });
    }
  }

  // From the live log: rejected API calls, and read-only calls that changed data.
  try {
    const { results: events } = await db
      .prepare("SELECT method, path, status, d1_rows_written AS written FROM usage_events WHERE at >= ?")
      .bind(now - DAY)
      .all<{ method: string; path: string; status: number; written: number }>();
    const rejected = new Map<string, number>();
    const writes = new Map<string, number>();
    for (const e of events) {
      const path = e.path.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/:id");
      if (e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 404 && path.startsWith("/api/")) {
        rejected.set(`${e.status} ${e.method} ${path}`, (rejected.get(`${e.status} ${e.method} ${path}`) ?? 0) + 1);
      }
      // One written row is the session's last-seen time, updated every 10 minutes; more is a real write.
      if ((e.method === "GET" || e.method === "HEAD") && e.written > 1 && !path.startsWith("/api/dev/")) {
        writes.set(path, Math.max(writes.get(path) ?? 0, e.written));
      }
    }
    for (const [key, times] of rejected) {
      if (times < LIMITS.rejectedPerDay) continue;
      out.push({
        id: `rejected:${key}`,
        severity: "medium",
        title: `Calls keep being rejected: ${key}`,
        detail: `${n(times)} times in the last 24 hours. Repeated 4xx answers usually mean the page sends something the API no longer accepts, or a check is too strict.`,
        fix: "Reproduce it from the page that makes the call and compare the request with what the handler validates.",
        where: { section: "app" },
      });
    }
    for (const [path, most] of writes) {
      out.push({
        id: `get-writes:${path}`,
        severity: "low",
        title: `A read-only call changed data: GET ${path}`,
        detail: `It wrote up to ${plural(most, "row")} in one call. Reads that write cost more and can change data when a link is prefetched or a page reloads.`,
        fix: "Check the handler for INSERT, UPDATE or DELETE on the GET path; move them to a POST, or confirm it is meant to (for example cleanup).",
        where: { section: "routes", key: path },
      });
    }
  } catch {
    /* usage tables missing: reported above */
  }
  return out;
}

// ---------------------------------------------------------------- database: empty tables, piling rows, silent email failures

async function databaseIssues(db: D1Database, now: number): Promise<Issue[]> {
  const out: Issue[] = [];
  for (const [table, what] of [
    ["finishes", "finish catalog"],
    ["material_types", "material list"],
  ] as const) {
    if ((await count(db, `SELECT COUNT(*) AS n FROM ${table}`)) === 0) {
      out.push({
        id: `empty:${table}`,
        severity: "high",
        title: `The ${what} is empty`,
        detail: `${table} has no rows, so the Library and Studio fall back to the static catalog or show nothing.`,
        fix: "Re-import it: npm run db:seed (remote), or rerun the finish import (npm run import:finishes). Check recent migrations for a DELETE.",
        where: { section: "tables", key: table },
      });
    }
  }

  const expired = await count(db, "SELECT COUNT(*) AS n FROM sessions WHERE expires_at < ?", now);
  if (expired !== null && expired >= LIMITS.expiredSessions) {
    out.push({
      id: "sessions:expired",
      severity: "low",
      title: "Expired sign-ins are piling up",
      detail: `${n(expired)} expired sessions are still stored. Nothing deletes them, so the table only grows.`,
      fix: "Delete them on sign-in or from the hourly check: DELETE FROM sessions WHERE expires_at < now.",
      where: { section: "tables", key: "sessions" },
    });
  }

  const unused = await count(db, "SELECT COUNT(*) AS n FROM auth_codes WHERE used_at IS NULL AND expires_at < ? AND created_at >= ?", now, now - DAY);
  if (unused !== null && unused >= LIMITS.unusedCodesPerDay) {
    out.push({
      id: "auth:codes-unused",
      severity: "medium",
      title: "Sign-in codes are expiring unused",
      detail: `${plural(unused, "code")} sent in the last 24 hours expired without being entered. People may not be getting the email.`,
      fix: "Check Email Service sending logs in the Cloudflare dashboard (Email → Email Sending) for bounces or spam filtering, and ask someone to look in their junk folder.",
      where: { section: "tables", key: "auth_codes" },
    });
  }

  const since = new Date(now - 7 * DAY).toISOString().replace("T", " ").slice(0, 19);
  const failed = await count(db, "SELECT COUNT(*) AS n FROM notifications WHERE email_status = 'failed' AND created_at >= ?", since);
  if (failed) {
    out.push({
      id: "notify:failed",
      severity: "medium",
      title: "Request emails failed to send",
      detail: `${plural(failed, "notification email")} failed in the last 7 days. People saw it in their Inbox but were never emailed.`,
      fix: "Find “[notify] email failed” in Workers logs for the reason. The next save or submit retries them.",
      where: { section: "tables", key: "notifications" },
    });
  }
  const skipped = await count(db, "SELECT COUNT(*) AS n FROM notifications WHERE email_status = 'skipped' AND created_at >= ?", since);
  if (skipped) {
    out.push({
      id: "notify:skipped",
      severity: "medium",
      title: "Request emails were skipped",
      detail: `${plural(skipped, "notification")} in the last 7 days were recorded but not emailed, which happens when the EMAIL binding or AUTH_EMAIL_FROM is missing.`,
      fix: "Check that the deployed Worker has the send_email binding and AUTH_EMAIL_FROM from wrangler.jsonc. Entries made by local development against this database can be ignored.",
      where: { section: "tables", key: "notifications" },
    });
  }
  return out;
}

// ---------------------------------------------------------------- files: orphans and missing files

async function fileIssues(db: D1Database, bucket: R2Bucket): Promise<Issue[]> {
  const keys = new Map<string, number>();
  let truncated = false;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const result = await bucket.list({ cursor, limit: 1000 });
    for (const o of result.objects) keys.set(o.key, o.size);
    truncated = result.truncated;
    if (!result.truncated) break;
    cursor = result.cursor;
  }

  const known = new Set<string>();
  const missing: string[] = [];
  try {
    const { results } = await db.prepare("SELECT r2_key, thumb_key FROM request_assets WHERE r2_key IS NOT NULL OR thumb_key IS NOT NULL").all<{ r2_key: string | null; thumb_key: string | null }>();
    for (const r of results) {
      for (const k of [r.r2_key, r.thumb_key]) {
        if (!k) continue;
        known.add(k);
        if (!truncated && !keys.has(k)) missing.push(k);
      }
    }
  } catch {
    return []; // request tables not migrated here
  }
  const models = new Set<string>();
  try {
    const { results } = await db.prepare("SELECT id FROM studio_models").all<{ id: string }>();
    for (const m of results) models.add(m.id);
  } catch {
    /* studio not migrated */
  }

  const out: Issue[] = [];
  const orphans = { requests: { files: 0, bytes: 0, example: "" }, "studio-models": { files: 0, bytes: 0, example: "" } };
  const modelsWithFiles = new Set<string>();
  for (const [key, size] of keys) {
    const [folder, id] = key.split("/");
    if (folder === "requests" && !known.has(key)) {
      orphans.requests.files += 1;
      orphans.requests.bytes += size;
      orphans.requests.example ||= key;
    }
    if (folder === "studio-models" && id) {
      modelsWithFiles.add(id);
      if (!models.has(id)) {
        orphans["studio-models"].files += 1;
        orphans["studio-models"].bytes += size;
        orphans["studio-models"].example ||= key;
      }
    }
  }
  for (const [folder, o] of Object.entries(orphans)) {
    if (!o.files) continue;
    out.push({
      id: `orphans:${folder}`,
      severity: "medium",
      title: `Orphaned files in ${folder}/`,
      detail: `${plural(o.files, "file")} (${bytes(o.bytes)}) are stored but no ${folder === "requests" ? "request file" : "saved model"} points to them, for example ${o.example}. They cost storage and nobody can open them.`,
      fix:
        folder === "requests"
          ? "Usually an upload whose database insert failed, or a request file deleted without its R2 object. Make the delete also remove r2_key and thumb_key, then delete the listed keys (npx wrangler r2 object delete render-portal-files/<key>)."
          : "A model deleted without its files, or an upload that failed half way. Delete the studio-models/<id>/ prefix for ids that are not in studio_models.",
      where: { section: "files", key: `${folder}/` },
    });
  }
  if (missing.length) {
    out.push({
      id: "missing:requests",
      severity: "high",
      title: "Request files are missing from storage",
      detail: `${plural(missing.length, "file")} recorded in request_assets are not in the bucket, for example ${missing[0]}. Opening them gives an error.`,
      fix: "Ask the uploader to upload them again, or delete the request_assets rows that point to them. Check that nothing deletes R2 objects outside the request-file routes.",
      where: { section: "files", key: "requests/" },
    });
  }
  const noFiles = truncated ? [] : [...models].filter((id) => !modelsWithFiles.has(id));
  if (noFiles.length) {
    out.push({
      id: "missing:studio-models",
      severity: "high",
      title: "Saved Studio models have no files",
      detail: `${plural(noFiles.length, "model")} in studio_models (for example ${noFiles[0]}) have nothing under studio-models/<id>/, so they won't open.`,
      fix: "Delete those studio_models rows, or upload the model again.",
      where: { section: "tables", key: "studio_models" },
    });
  }
  return out;
}

// ---------------------------------------------------------------- allowances

async function allowanceIssues(db: D1Database, now: number): Promise<Issue[]> {
  const monthStart = `${new Date(now).toISOString().slice(0, 7)}-01T00:00`;
  let month: Record<string, number> | null;
  try {
    month = await db
      .prepare("SELECT SUM(requests) AS requests, SUM(d1_rows_read) AS d1RowsRead, SUM(d1_rows_written) AS d1RowsWritten FROM usage_hourly WHERE hour >= ?")
      .bind(monthStart)
      .first<Record<string, number>>();
  } catch {
    return [];
  }
  const out: Issue[] = [];
  for (const limit of PAID_MONTH) {
    const used = month?.[limit.id] ?? 0;
    const share = used / limit.max;
    if (share < LIMITS.allowanceNear) continue;
    out.push({
      id: `allowance:${limit.id}`,
      severity: share >= 1 ? "high" : "medium",
      title: `${limit.label} ${share >= 1 ? "are over" : "are near"} this month's allowance`,
      detail: `${pct(share)} used (${n(used)} of ${n(limit.max)}) on Workers Paid. Beyond it Cloudflare bills per use.`,
      fix: "Sort “What uses the data” by that column to find the route; cache it, or cut how often the page calls it.",
      where: { section: "limits", key: limit.id },
    });
  }
  return out;
}

async function storageIssues(db: D1Database): Promise<Issue[]> {
  try {
    const result = await db.prepare("SELECT 1").all();
    const size = (result.meta as { size_after?: number } | undefined)?.size_after;
    if (size && size / PAID_STORAGE.d1Bytes >= LIMITS.allowanceNear) {
      return [
        {
          id: "allowance:d1Bytes",
          severity: "medium",
          title: "The database is nearly full",
          detail: `${bytes(size)} of ${bytes(PAID_STORAGE.d1Bytes)}.`,
          fix: "Check Stored data for the biggest tables; prune old usage rows and expired sessions.",
          where: { section: "limits", key: "d1Bytes" },
        },
      ];
    }
  } catch {
    /* no meta */
  }
  return [];
}

const ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

/** Every issue the checker can see right now, worst first. */
export async function detectIssues(env: IssueEnv, now = Date.now()): Promise<Issue[]> {
  const meterOn = env.USAGE_METER !== "off";
  const groups = await Promise.all([
    trafficIssues(env.DB, now, meterOn),
    databaseIssues(env.DB, now),
    allowanceIssues(env.DB, now),
    storageIssues(env.DB),
    env.RENDERS ? fileIssues(env.DB, env.RENDERS).catch((err) => [fileCheckFailed(err)]) : Promise.resolve([]),
  ]);
  return groups.flat().sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.title.localeCompare(b.title));
}

function fileCheckFailed(err: unknown): Issue {
  return {
    id: "files:check-failed",
    severity: "medium",
    title: "The file storage check failed",
    detail: `Listing the bucket failed: ${String(err).slice(0, 200)}`,
    fix: "Check the RENDERS binding in wrangler.jsonc and that the bucket render-portal-files exists.",
    where: { section: "files" },
  };
}

// ---------------------------------------------------------------- tracking and email

interface Tracked {
  id: string;
  first_seen: number;
  emailed_at: number | null;
  resolved_at: number | null;
}

interface CheckResult {
  issues: (Issue & { firstSeen: number | null })[];
  /** Issues the email went out for, empty when nothing new. */
  emailed: string[];
  /** Why no email went out, when one was due. */
  emailNote: string | null;
  alertsTo: string[];
}

function alertRecipients(env: IssueEnv): string[] {
  return (env.ISSUE_ALERT_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
}

/**
 * Detects issues, records when each was first seen and when it cleared (table dev_issues, migration
 * 014), and emails the ones that are new, came back, or are high and still open after a day. `send`
 * "all" emails every open issue (the window's "Email me these now").
 */
export async function checkIssues(env: IssueEnv, { now = Date.now(), send = "new" as "new" | "all" | "none" } = {}): Promise<CheckResult> {
  const issues = await detectIssues(env, now);
  const alertsTo = alertRecipients(env);
  let tracked = new Map<string, Tracked>();
  let tracking = true;
  try {
    const { results } = await env.DB.prepare("SELECT id, first_seen, emailed_at, resolved_at FROM dev_issues").all<Tracked>();
    tracked = new Map(results.map((r) => [r.id, r]));
  } catch {
    tracking = false; // migration 014 not run: show issues, but don't email (no way to avoid repeats)
  }

  const due = issues.filter((i) => {
    if (send === "all") return true;
    if (send === "none") return false;
    const t = tracked.get(i.id);
    if (!t || t.resolved_at !== null || t.emailed_at === null) return true;
    return i.severity === "high" && now - t.emailed_at >= REMIND_HIGH_MS;
  });

  let emailed: string[] = [];
  let emailNote: string | null = null;
  if (due.length) {
    if (!tracking && send !== "all") emailNote = "Run migration 014 (npm run db:migrate:issues) to turn on issue emails.";
    else if (!alertsTo.length) emailNote = "Issue emails are off: set ISSUE_ALERT_EMAILS.";
    else if (!env.EMAIL || !env.AUTH_EMAIL_FROM) emailNote = "No EMAIL binding here, so issue emails can't be sent.";
    else {
      const message = issueEmail(due, issues, env.APP_ORIGIN || DEFAULT_ORIGIN, now);
      for (const to of alertsTo) await env.EMAIL.send({ from: env.AUTH_EMAIL_FROM, to, ...message });
      emailed = due.map((i) => i.id);
    }
  }

  if (tracking) {
    const open = new Set(issues.map((i) => i.id));
    const sent = new Set(emailed);
    const statements = issues.map((i) =>
      env.DB.prepare(
        `INSERT INTO dev_issues (id, severity, title, first_seen, last_seen, emailed_at, resolved_at) VALUES (?1, ?2, ?3, ?4, ?4, ?5, NULL)
         ON CONFLICT (id) DO UPDATE SET severity = ?2, title = ?3, last_seen = ?4,
           first_seen = CASE WHEN resolved_at IS NOT NULL THEN ?4 ELSE first_seen END,
           emailed_at = CASE WHEN ?5 IS NOT NULL THEN ?5 WHEN resolved_at IS NOT NULL THEN NULL ELSE emailed_at END,
           resolved_at = NULL`,
      ).bind(i.id, i.severity, i.title, now, sent.has(i.id) ? now : null),
    );
    for (const t of tracked.values()) {
      if (!open.has(t.id) && t.resolved_at === null) {
        statements.push(env.DB.prepare("UPDATE dev_issues SET resolved_at = ? WHERE id = ?").bind(now, t.id));
      }
    }
    if (statements.length) await env.DB.batch(statements);
  }

  return {
    issues: issues.map((i) => {
      const t = tracked.get(i.id);
      return { ...i, firstSeen: t && t.resolved_at === null ? t.first_seen : now };
    }),
    emailed,
    emailNote,
    alertsTo,
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const LABEL: Record<Severity, string> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };

/**
 * One email for the issues that are due, with every open issue listed after them. Each issue carries
 * its id on its own line ("Issue id: …"), so a person or an agent reading the folder can track it.
 */
export function issueEmail(due: Issue[], open: Issue[], origin: string, now: number): { subject: string; text: string; html: string } {
  const worst = due[0];
  const subject = `${ALERT_TAG} ${LABEL[worst.severity]}: ${worst.title}${due.length > 1 ? ` (+${due.length - 1} more)` : ""}`;
  const others = open.filter((i) => !due.some((d) => d.id === i.id));
  const url = `${origin}/dev/`;
  const block = (i: Issue) => [`[${LABEL[i.severity]}] ${i.title}`, i.detail, `Suggested fix: ${i.fix}`, `Issue id: ${i.id}`].join("\n");
  const text = [
    `The Finish Library's issue check found ${plural(due.length, "issue")} to look at (${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC).`,
    "",
    ...due.map((i) => `${block(i)}\n`),
    ...(others.length ? ["Also still open:", ...others.map((i) => `- [${LABEL[i.severity]}] ${i.title} (${i.id})`), ""] : []),
    `Open the developer window: ${url}`,
  ].join("\n");
  const card = (i: Issue) => `<tr><td style="padding:14px 0;border-top:1px solid #e3e5ea">
<div style="font-size:12px;font-weight:700;letter-spacing:.06em;color:${i.severity === "high" ? "#b3261e" : i.severity === "medium" ? "#a15c00" : "#434655"}">${LABEL[i.severity]}</div>
<div style="font-size:16px;font-weight:600;padding:2px 0 6px">${esc(i.title)}</div>
<div style="font-size:14px;line-height:21px">${esc(i.detail)}</div>
<div style="font-size:14px;line-height:21px;padding-top:6px"><b>Suggested fix:</b> ${esc(i.fix)}</div>
<div style="font-size:12px;color:#6b6f7b;padding-top:6px">Issue id: ${esc(i.id)}</div></td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f6fb;font-family:Inter,Segoe UI,Arial,sans-serif;color:#111c2d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;padding:28px">
<tr><td style="font-size:18px;font-weight:600;padding-bottom:6px">Core Finish Library · issue check</td></tr>
<tr><td style="font-size:14px;color:#434655;padding-bottom:10px">${plural(due.length, "issue")} to look at.</td></tr>
${due.map(card).join("\n")}
${others.length ? `<tr><td style="padding-top:16px;font-size:14px"><b>Also still open</b><ul style="padding-left:18px;margin:6px 0">${others.map((i) => `<li>${LABEL[i.severity]}: ${esc(i.title)}</li>`).join("")}</ul></td></tr>` : ""}
<tr><td style="padding:16px 0 0"><a href="${esc(url)}" style="display:inline-block;background:#1d1b18;color:#fcfbf8;text-decoration:none;padding:11px 18px;border-radius:6px;font-size:14px">Open the developer window</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
