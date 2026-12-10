/**
 * /api/dev — the developer analytics window's data. Developers only (see isDeveloper); everyone else
 * gets 404. Spec: docs/17-developer-analytics.md.
 *
 *   GET /api/dev/summary?range=24h|7d|30d   totals, a time series, routes, people, today and this month
 *   GET /api/dev/live                       the most recent API calls, large transfers and server errors
 *   GET /api/dev/storage                    database size and row counts; stored files by folder
 *   GET /api/dev/issues                     what the issue checker sees now, with suggested fixes
 *   POST /api/dev/issues/email              email every open issue now (to ISSUE_ALERT_EMAILS)
 */
import { checkIssues, type IssueEnv } from "./dev-issues.ts";
import { listOperationsSnapshots, operationsCsv } from "./operations-report.ts";
import { hourOf, METER_ROUTE } from "./usage-meter.ts";

type DevEnv = IssueEnv;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const RANGES: Record<string, { span: number; bucket: "hour" | "day" }> = {
  "24h": { span: DAY, bucket: "hour" },
  "7d": { span: 7 * DAY, bucket: "day" },
  "30d": { span: 30 * DAY, bucket: "day" },
};
const KEEP_HOURLY_MS = 90 * DAY;
const KEEP_EVENTS = 500;
/** R2 lists 1,000 objects a call (a Class A operation); stop after this many calls. */
const MAX_LIST_PAGES = 20;

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: JSON_HEADERS });

const FIELDS = ["requests", "errors", "bytesIn", "bytesOut", "d1Queries", "d1RowsRead", "d1RowsWritten", "r2ClassA", "r2ClassB", "r2BytesWritten", "msTotal"] as const;
type Totals = Record<(typeof FIELDS)[number], number>;

type Row = Totals & { hour: string; route: string; userId: string };

const zero = (): Totals => Object.fromEntries(FIELDS.map((f) => [f, 0])) as Totals;
function addTo(into: Totals, row: Totals) {
  for (const f of FIELDS) into[f] += row[f];
}

function sum(rows: Row[]): Totals {
  const out = zero();
  for (const r of rows) addTo(out, r);
  return out;
}

function groupBy(rows: Row[], key: (r: Row) => string): Map<string, Totals> {
  const out = new Map<string, Totals>();
  for (const r of rows) {
    const k = key(r);
    let t = out.get(k);
    if (!t) out.set(k, (t = zero()));
    addTo(t, r);
  }
  return out;
}

async function summary(db: D1Database, range: string, now: number, meterOn: boolean) {
  const { span, bucket } = RANGES[range];
  const step = bucket === "hour" ? HOUR : DAY;
  // Whole buckets, ending with the one in progress (UTC).
  const end = Math.floor(now / step) * step;
  const start = end - span + step;
  const today = new Date(now).toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01T00:00`;
  const rangeStart = hourOf(start);

  await db.batch([
    db.prepare("DELETE FROM usage_hourly WHERE hour < ?").bind(hourOf(now - KEEP_HOURLY_MS)),
    db.prepare("DELETE FROM usage_events WHERE id <= (SELECT MAX(id) FROM usage_events) - ?").bind(KEEP_EVENTS),
  ]);
  // One read covers the chosen range, today and this month.
  const { results } = await db
    .prepare(
      `SELECT hour, route, user_id AS userId, requests, errors, bytes_in AS bytesIn, bytes_out AS bytesOut,
              d1_queries AS d1Queries, d1_rows_read AS d1RowsRead, d1_rows_written AS d1RowsWritten,
              r2_class_a AS r2ClassA, r2_class_b AS r2ClassB, r2_bytes_written AS r2BytesWritten, ms_total AS msTotal
       FROM usage_hourly WHERE hour >= ?`,
    )
    .bind(rangeStart < monthStart ? rangeStart : monthStart)
    .all<Row>();
  const inRange = results.filter((r) => r.hour >= rangeStart);

  const keyLength = bucket === "hour" ? 13 : 10;
  const buckets = groupBy(inRange, (r) => r.hour.slice(0, keyLength));
  const series = [];
  for (let t = start; t <= end; t += step) {
    const key = new Date(t).toISOString().slice(0, keyLength);
    series.push({ at: new Date(t).toISOString(), ...(buckets.get(key) ?? zero()) });
  }

  const people = await db.prepare("SELECT id, email, full_name FROM profiles").all<{ id: string; email: string; full_name: string | null }>();
  const names = new Map(people.results.map((p) => [p.id, p.full_name || p.email]));
  const first = await db.prepare("SELECT MIN(hour) AS hour FROM usage_hourly").first<{ hour: string | null }>();

  return {
    generatedAt: new Date(now).toISOString(),
    range,
    bucket,
    meterOn,
    since: first?.hour ? `${first.hour}:00Z` : null,
    totals: sum(inRange),
    today: sum(results.filter((r) => r.hour.startsWith(today))),
    month: sum(results.filter((r) => r.hour >= monthStart)),
    series,
    routes: [...groupBy(inRange, (r) => r.route)].map(([route, t]) => ({ route, ...t })),
    people: [...groupBy(inRange, (r) => (r.route === METER_ROUTE ? METER_ROUTE : r.userId))].map(([id, t]) => ({
      name: id === METER_ROUTE ? "The analytics meter itself" : id ? (names.get(id) ?? "Removed profile") : "No person (scripts, styles, sign-in page)",
      ...t,
    })),
  };
}

async function live(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.at, e.method, e.path, e.status, e.bytes_in AS bytesIn, e.bytes_out AS bytesOut, e.ms,
              e.d1_rows_read AS d1RowsRead, e.d1_rows_written AS d1RowsWritten, e.r2_ops AS r2Ops,
              COALESCE(p.full_name, p.email) AS name
       FROM usage_events e LEFT JOIN profiles p ON p.id = e.user_id
       ORDER BY e.id DESC LIMIT 50`,
    )
    .all();
  return { events: results };
}

async function databaseStorage(db: D1Database) {
  const list = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '!_cf!_%' ESCAPE '!' AND name NOT LIKE 'd1!_%' ESCAPE '!' ORDER BY name")
    .all<{ name: string }>();
  const tables: { name: string; rows: number }[] = [];
  let bytes: number | null = null;
  for (const { name } of list.results) {
    const count = await db.prepare(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '""')}"`).all<{ n: number }>();
    tables.push({ name, rows: count.results[0]?.n ?? 0 });
    bytes = (count.meta as { size_after?: number } | undefined)?.size_after ?? bytes;
  }
  tables.sort((a, b) => b.rows - a.rows);
  return { bytes, tables };
}

async function fileStorage(bucket: R2Bucket) {
  const folders = new Map<string, { objects: number; bytes: number }>();
  const largest: { key: string; bytes: number }[] = [];
  let objects = 0;
  let bytes = 0;
  let cursor: string | undefined;
  let truncated = false;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const result = await bucket.list({ cursor, limit: 1000 });
    for (const o of result.objects) {
      const folder = o.key.includes("/") ? `${o.key.split("/")[0]}/` : "(top level)";
      const f = folders.get(folder) ?? { objects: 0, bytes: 0 };
      f.objects += 1;
      f.bytes += o.size;
      folders.set(folder, f);
      objects += 1;
      bytes += o.size;
      largest.push({ key: o.key, bytes: o.size });
    }
    largest.sort((a, b) => b.bytes - a.bytes).splice(10);
    truncated = result.truncated;
    if (!result.truncated) break;
    cursor = result.cursor;
  }
  return {
    objects,
    bytes,
    truncated,
    folders: [...folders].map(([folder, f]) => ({ folder, ...f })).sort((a, b) => b.bytes - a.bytes),
    largest,
  };
}

/** Routes under /api/dev. The caller has already checked that the viewer is a developer. */
export async function handleDevApi(request: Request, env: DevEnv, url: URL, now = Date.now()): Promise<Response> {
  if (url.pathname === "/api/dev/issues/email") {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const result = await checkIssues(env, { now, send: "all" });
    return json({ generatedAt: new Date(now).toISOString(), ...result });
  }
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  try {
    if (url.pathname === "/api/dev/issues") {
      // Looking doesn't email: the hourly check does that, so opening the window never repeats an alert.
      return json({ generatedAt: new Date(now).toISOString(), ...(await checkIssues(env, { now, send: "none" })) });
    }
    if (url.pathname === "/api/dev/operations" || url.pathname === "/api/dev/report.csv") {
      const days = Number(url.searchParams.get("days") ?? "30");
      const snapshots = await listOperationsSnapshots(env.DB, days);
      if (url.pathname.endsWith(".csv")) {
        return new Response(operationsCsv(snapshots), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="core-finish-library-operations.csv"',
            "Cache-Control": "no-store",
          },
        });
      }
      return json({ generatedAt: new Date(now).toISOString(), days, snapshots });
    }
    if (url.pathname === "/api/dev/summary") {
      const range = url.searchParams.get("range") ?? "24h";
      if (!Object.hasOwn(RANGES, range)) return json({ error: "range must be 24h, 7d or 30d" }, 400);
      return json(await summary(env.DB, range, now, env.USAGE_METER !== "off"));
    }
    if (url.pathname === "/api/dev/live") return json(await live(env.DB));
    if (url.pathname === "/api/dev/storage") {
      return json({
        generatedAt: new Date(now).toISOString(),
        database: await databaseStorage(env.DB),
        files: env.RENDERS ? await fileStorage(env.RENDERS) : null,
      });
    }
  } catch (err) {
    if (String(err).includes("no such table: usage_")) {
      return json({ error: "The usage tables are missing. Run: npm run db:migrate:usage" }, 503);
    }
    if (String(err).includes("no such table: operations_snapshots")) {
      return json({ error: "Operations reporting is not set up. Run: npm run db:migrate:operations" }, 503);
    }
    throw err;
  }
  return json({ error: "Not found" }, 404);
}
