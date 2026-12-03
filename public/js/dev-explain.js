/**
 * Plain-language hover explanations for the developer analytics window (/dev/), written from the live
 * numbers so they say what is going on right now. No DOM, so they are unit tested in Node. Each
 * function returns a list of short paragraphs; the window shows them in its hover card.
 */
import { formatBytes, formatCount } from "./dev-analytics-model.js";

const RANGE_TEXT = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days" };
const rangeText = (range) => RANGE_TEXT[range] ?? "this range";

const per = (total, count) => (count ? total / count : 0);
const avgMs = (row) => (row.requests ? Math.round(row.msTotal / row.requests) : null);

/** What known routes are for. Keys are route names as src/usage-meter.ts routeName() writes them. */
const ROUTES = {
  "/api/dev/summary": "This window's totals call: it adds up every hourly counter in the range (plus today and this month), so its rows read grow with how much the app is used. It runs on open and every 5 minutes while the window is live.",
  "/api/dev/live": "This window's live log, polled every 10 seconds while the window is live and visible. A written row here is your session's last-seen time, which every signed-in request updates at most every 10 minutes.",
  "/api/dev/storage": "This window's Stored data card: counts every table's rows and lists the file bucket. It only runs on open and when you press Recount.",
  "/api/dev/issues": "This window's issue check: the same checks the hourly email runs, without sending anything.",
  "/api/dev/issues/email": "The “Email me these now” button: sends every open issue to the alert address.",
  "/api/catalog": "The finish catalog for one material: finishes, graphics and which go together. The Studio and the Library load it on open.",
  "/api/finishes": "Finish search, used by pickers.",
  "/api/me": "Who is signed in: the top bar asks on every page.",
  "/api/models": "The Studio's shared model library: list and upload.",
  "/api/models/:id": "One saved Studio model.",
  "/api/models/:id/files/*": "A saved model's files (GLB, textures) streamed from the file bucket.",
  "/api/models/:id/thumb": "A saved model's thumbnail from the file bucket.",
  "/api/requests": "Render requests: the Projects list, and creating one.",
  "/api/requests/:id": "One render request: open, save or delete.",
  "/api/inbox": "The Inbox: notifications for the signed-in person.",
  "/api/folders": "Folders on the Projects page.",
  "/api/auth/request-code": "Sends a sign-in code by email (Cloudflare Email Service).",
  "/api/auth/verify": "Checks a sign-in code and starts a session.",
  "/login/": "The sign-in page (served as a file, no database reads).",
  "/studio/": "The Studio page shell; its scripts and models load separately.",
  "/library.html": "The Library page shell.",
  "(analytics meter)": "Not a page anyone opens: these are the meter saving its own counters. Every couple of seconds of activity it writes one row per route and person, plus one per live-log entry, so it writes rows while reading none. That is the cost of measuring.",
  "(signed out)": "Requests from someone who isn't signed in, sent to the sign-in page. Grouped together so addresses typed by strangers don't each get a row.",
  "(not found)": "Requests for addresses that don't exist (404). Usually bots probing, or a broken link.",
};

function routeAbout(route) {
  if (ROUTES[route]) return ROUTES[route];
  if (route.startsWith("/api/requests/")) return "Part of a render request (items, files, people, status or updates).";
  if (route.startsWith("/api/admin/")) return "An Admin call (people and access).";
  if (route.startsWith("/assets/")) return "Images and brand files served from the static assets.";
  if (route === "/js/*" || route === "/css/*" || route === "/vendor/*") return "Scripts and styles. Static files: no database or file-bucket use, only data served.";
  if (route === "/data/*") return "Static data files, such as finish render overrides and HDRIs.";
  if (route.endsWith(".html") || route.endsWith("/")) return "A page shell, served as a static file.";
  return null;
}

/** The hover text for one route row. */
export function explainRoute(row, summary) {
  const range = rangeText(summary?.range);
  const total = summary?.totals?.bytesOut || 0;
  const out = [];
  const about = routeAbout(row.route);
  if (about) out.push(about);
  if (row.route === "(analytics meter)") {
    out.push(`It wrote ${formatCount(row.d1RowsWritten)} rows in ${range}${summary ? `, ${share(row.d1RowsWritten, summary.totals.d1RowsWritten)} of all rows written` : ""}.`);
    return out;
  }
  if (row.requests) {
    out.push(
      `${formatCount(row.requests)} ${row.requests === 1 ? "request" : "requests"} in ${range} served ${formatBytes(row.bytesOut)}` +
        ` (about ${formatBytes(per(row.bytesOut, row.requests))} each${total ? `, ${share(row.bytesOut, total)} of everything served` : ""}).`,
    );
  }
  if (row.d1RowsRead || row.d1RowsWritten) {
    out.push(
      `The database read ${formatCount(row.d1RowsRead)} rows (${formatCount(Math.round(per(row.d1RowsRead, row.requests)))} per request) and wrote ${formatCount(row.d1RowsWritten)}.` +
        (row.route === "/api/dev/summary" && row.d1RowsRead ? " Each call reads one row per hour, route and person in the range, so this grows as the app is used." : ""),
    );
  } else if (row.requests) out.push("No database use.");
  if (row.bytesIn) out.push(`${formatBytes(row.bytesIn)} uploaded.`);
  const ms = avgMs(row);
  if (ms !== null) out.push(`The server took ${ms} ms on average${ms >= 1500 ? ", which is slow" : ms <= 50 ? ", which is quick" : ""}.`);
  out.push(row.errors ? `${formatCount(row.errors)} server ${row.errors === 1 ? "error" : "errors"} (5xx). See Live activity for when.` : "No server errors.");
  return out;
}

/** The hover text for one person row. */
export function explainPerson(row, summary) {
  const range = rangeText(summary?.range);
  const total = summary?.totals?.bytesOut || 0;
  if (row.name === "The analytics meter itself") {
    return ["The meter's own database writes, counted separately so they aren't charged to anyone.", `${formatCount(row.d1RowsWritten)} rows written in ${range}.`];
  }
  const out = [];
  if (row.name.startsWith("No person")) out.push("Requests made before anyone is known: the sign-in page, its scripts and styles, and signed-out visitors.");
  out.push(
    `${formatCount(row.requests)} requests in ${range}, ${formatBytes(row.bytesOut)} served${total ? ` (${share(row.bytesOut, total)} of the total)` : ""}, ${formatBytes(row.bytesIn)} uploaded.`,
  );
  if (row.d1RowsRead || row.d1RowsWritten) out.push(`Their requests read ${formatCount(row.d1RowsRead)} database rows and wrote ${formatCount(row.d1RowsWritten)}.`);
  return out;
}

/** What each table holds. */
const TABLES = {
  finishes: "The finish catalog: one row per finish (material, color, process, price band).",
  finish_graphic_compat: "Which graphic applications (logos, prints) work on which finish: one row per finish and graphic pair.",
  graphic_application_types: "The kinds of graphic application per material, such as laser etch or pad print.",
  material_types: "The materials (stainless steel, plastic, glass…).",
  profiles: "People who have signed in, with their team and role.",
  sessions: "Signed-in browsers. Each lasts until it expires; expired ones are not deleted yet.",
  auth_codes: "Sign-in codes sent by email. Codes older than a day are deleted when a new one is requested.",
  request_access: "Which teams can see which parts of a render request.",
  profile_request_access_defaults: "Each person's default access for new render requests.",
  render_requests: "Render requests (Projects).",
  request_items: "Products inside render requests.",
  request_assets: "Files attached to render requests; each points to a file in requests/ in the bucket.",
  request_people: "Who a render request was sent to.",
  notifications: "Inbox entries, and whether their email was sent, skipped or failed.",
  studio_models: "Models saved to the Studio's shared library; files live under studio-models/ in the bucket.",
  usage_hourly: "This window's counters: one row per hour, route and person, kept 90 days.",
  usage_events: "This window's live log: the latest 500 API calls, errors and large transfers.",
  dev_issues: "The issue checker's memory: when each issue was first seen, emailed and cleared.",
  folders: "Folders on the Projects page.",
};

export function explainTable(row, database) {
  const out = [TABLES[row.name] ?? "An app table."];
  out.push(`${formatCount(row.rows)} ${row.rows === 1 ? "row" : "rows"} right now.`);
  if (row.rows === 0) out.push("Empty. If the app should have data here, a migration or import may not have run on this database.");
  if (database?.bytes && database.tables?.length) {
    const all = database.tables.reduce((s, t) => s + t.rows, 0);
    if (all) out.push(`${share(row.rows, all)} of all rows; the database is ${formatBytes(database.bytes)} in total.`);
  }
  return out;
}

export function explainFolder(row, files) {
  const about =
    row.folder === "requests/"
      ? "Files attached to render requests, stored as requests/<request id>/<file id>. Each should have a row in request_assets."
      : row.folder === "studio-models/"
        ? "Models in the Studio's shared library, stored as studio-models/<model id>/files/… with a thumbnail."
        : row.folder === "renders/"
          ? "Renders delivered through the retired upload route; now read as request files."
          : "Files in this folder of the render-portal-files bucket.";
  const ofBucket = files?.bytes ? ` (${share(row.bytes, files.bytes)} of the bucket)` : "";
  return [about, `${formatCount(row.objects)} ${row.objects === 1 ? "file" : "files"}, ${formatBytes(row.bytes)}${ofBucket}, averaging ${formatBytes(per(row.bytes, row.objects))} each.`];
}

export function explainFile(row) {
  const parts = row.key.split("/");
  const out = [row.key];
  if (parts[0] === "requests" && parts.length >= 3) {
    out.push(`A file attached to render request ${parts[1]}${parts[2].includes("-thumb") ? " (its preview thumbnail)" : ""}.`);
  } else if (parts[0] === "studio-models") out.push(`Part of Studio model ${parts[1]}.`);
  out.push(`${formatBytes(row.bytes)}. Every download of it is one file read (Class B).`);
  return out;
}

/** Hover text for the tiles at the top. */
export function explainTile(key, summary) {
  const t = summary.totals;
  const range = rangeText(summary.range);
  const texts = {
    bytesOut: [`Everything the Worker sent to browsers in ${range}: pages, scripts, images, models and API answers.`, "Measured before network compression, so text travels smaller than this."],
    bytesIn: [`Everything browsers sent up in ${range}: mostly file and model uploads, plus form saves.`],
    requests: [
      `Every request that reached the Worker in ${range}, pages and files included. Browser-cached files that never reach the server aren't counted.`,
      t.requests ? `The server took ${Math.round(per(t.msTotal, t.requests))} ms on average before it started answering.` : "",
    ],
    d1RowsRead: [
      `Rows the database looked at to answer ${formatCount(t.d1Queries)} queries in ${range} (${formatCount(Math.round(per(t.d1RowsRead, t.d1Queries)))} per query).`,
      "A query that scans a whole table counts every row it looks at, even if it returns few. That is what Cloudflare bills.",
    ],
    d1RowsWritten: [`Rows inserted, updated or deleted in ${range}, including the meter's own counters (see “(analytics meter)” below).`],
    r2: [`Calls to the file bucket in ${range}: ${formatCount(t.r2ClassA)} writes and lists (Class A) and ${formatCount(t.r2ClassB)} reads (Class B).`, `${formatBytes(t.r2BytesWritten)} of new files were stored.`],
    errors: [
      t.errors ? `${formatCount(t.errors)} requests failed with a 5xx in ${range}. The Errors column and Live activity show where.` : `No server errors (5xx) in ${range}.`,
      "Rejected calls (4xx) are not errors here; the issue checker watches those.",
    ],
  };
  return (texts[key] ?? []).filter(Boolean);
}

/** Hover text for the column headers of the usage tables. */
export const COLUMN_TIPS = {
  route: "The address, with ids replaced by :id so one kind of request is one row.",
  name: "Who made the requests (their profile name).",
  bytesOut: "Data the server sent back, before compression.",
  bytesIn: "Data the browser sent up (uploads and saves).",
  requests: "How many times it was called.",
  d1RowsRead: "Database rows looked at; this is what Cloudflare bills, not rows returned.",
  d1RowsWritten: "Database rows inserted, updated or deleted.",
  msTotal: "Average time the server took before answering, in milliseconds.",
  errors: "Server errors (status 500 or more).",
  rows: "Rows in the table right now.",
  objects: "Files in the folder.",
  bytes: "Total size.",
  status: "The HTTP status: 2xx worked, 3xx redirected, 4xx was rejected, 5xx was a server error.",
  r2Ops: "File-bucket calls the request made.",
  ms: "Time the server took, in milliseconds.",
};

export function explainLimit(limit) {
  const window = limit.window === "today" ? "resets at 00:00 UTC" : limit.window === "month" ? "resets on the 1st (UTC)" : "is what is stored right now";
  const out = [`${limit.label}: Cloudflare's included amount ${window}.`];
  if (limit.used === null) out.push("Not known yet; press Recount in Stored data.");
  else {
    out.push(`This app has used ${formatShare100(limit.share)} so far.`);
    if (limit.state === "near") out.push("Over 75%: find the route that drives it in “What uses the data”.");
    if (limit.state === "over") out.push("Over the allowance: usage beyond it is billed per use (Paid) or blocked (Free).");
  }
  out.push("Other apps on the same Cloudflare account share it.");
  return out;
}

export function explainArea(area, areas) {
  const total = areas.reduce((s, a) => s + a.bytesOut, 0);
  const notes = {
    "This analytics window": "This window's own calls and the meter's writes: the cost of watching.",
    "Signed out and missing pages": "Signed-out visitors and addresses that don't exist.",
    Pages: "Page shells (HTML).",
    API: "The app's data calls.",
    "Uploaded files and models": "Files and models streamed from the file bucket.",
    "Images and 3D assets": "Static images, HDRIs and 3D files.",
    "Scripts and styles": "JavaScript and CSS.",
  };
  return [notes[area.area] ?? area.area, `${formatBytes(area.bytesOut)} over ${formatCount(area.requests)} requests${total ? `, ${share(area.bytesOut, total)} of everything served` : ""}.`];
}

export function explainEvent(e) {
  const out = [`${e.method} ${e.path} by ${e.name ?? "someone not signed in"} at ${new Date(e.at).toLocaleTimeString("en-US")}.`];
  out.push(
    e.status >= 500
      ? `Status ${e.status}: the server failed. Look up this time in Cloudflare Workers logs for the exception.`
      : e.status >= 400
        ? `Status ${e.status}: the request was rejected (${e.status === 401 ? "not signed in" : e.status === 403 ? "not allowed" : e.status === 404 ? "not found" : "bad input"}).`
        : `Status ${e.status}: it worked.`,
  );
  out.push(`${formatBytes(e.bytesOut)} served, ${formatBytes(e.bytesIn)} uploaded, ${formatCount(e.d1RowsRead)} rows read, ${formatCount(e.d1RowsWritten)} written, ${e.r2Ops} file calls, ${e.ms} ms.`);
  if (e.method === "GET" && e.d1RowsWritten === 1) out.push("The one written row is the session's last-seen time.");
  return out;
}

/** Hover text for each section heading. */
export const SECTION_TIPS = {
  issues: "Problems the checker can see right now, worst first, each with a suggested fix. An hourly check emails new ones to the alert address; opening this window never sends email.",
  limits: "This app's use against the Cloudflare plan's included amounts. Switch Free or Paid at the top.",
  chart: "One measure over time. Hover a bar for its value.",
  routes: "Where the data goes, grouped by route. Hover a row for what it is and what its numbers mean.",
  people: "The same totals split by who made the requests.",
  storage: "What is stored now: database rows per table and files per folder. Counted when you open the window or press Recount.",
  live: "The latest API calls, server errors and big transfers, newest first. Hover a row for what happened.",
};

function share(part, whole) {
  if (!whole) return "0%";
  const v = part / whole;
  return v > 0 && v < 0.01 ? "<1%" : `${Math.round(v * 100)}%`;
}
function formatShare100(v) {
  return v === null ? "–" : v > 0 && v < 0.001 ? "<0.1%" : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
}

/** The open issues that belong to a row (matched on where.section and where.key). */
export function issuesFor(issues, section, key) {
  return (issues ?? []).filter((i) => i.where?.section === section && (key === undefined || i.where.key === key));
}
