/** The developer analytics window (/dev/). Data: /api/dev/* (src/dev-analytics.ts). */
import { areaTotals, formatBytes, formatCount, formatShare, niceMax, planUsage } from "./dev-analytics-model.js";
import {
  COLUMN_TIPS,
  explainArea,
  explainEvent,
  explainFile,
  explainFolder,
  explainLimit,
  explainPerson,
  explainRoute,
  explainTable,
  explainTile,
  issuesFor,
  SECTION_TIPS,
} from "./dev-explain.js";
import { applyStoredTheme } from "./session.js";

applyStoredTheme();

const LIVE_EVERY_MS = 10_000;
const SUMMARY_EVERY_MS = 5 * 60_000;
/** Watching costs database reads too, so live updates stop after this long without a click or key. */
const IDLE_MS = 30 * 60_000;

const $ = (id) => document.getElementById(id);

function readPref(key, allowed, fallback) {
  try {
    const v = localStorage.getItem(`chDev.${key}`);
    return allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function savePref(key, value) {
  try {
    localStorage.setItem(`chDev.${key}`, value);
  } catch {
    /* storage blocked */
  }
}

const state = {
  range: readPref("range", ["24h", "7d", "30d"], "24h"),
  plan: readPref("plan", ["free", "paid"], "paid"),
  measure: "bytesOut",
  sort: "bytesOut",
  live: true,
  summary: null,
  storage: null,
  issues: null,
  lastInput: Date.now(),
  summaryAt: 0,
};

/** Build an element; strings become text, never markup (paths and names come from the server). */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// ---------------------------------------------------------------- hover explanations

/**
 * One hover card for the whole window. An element gets a function (not text), called each time it is
 * hovered or focused, so the card always explains the numbers as they are now.
 */
const tips = new WeakMap();
const hint = el("div", { class: "dev-hint", role: "tooltip", id: "dev-hint", hidden: true });
document.body.append(hint);
let hintFor = null;

/** `explain` returns paragraphs, or { lines, issues }. Rows and headers become focusable for keyboards. */
function tip(node, explain) {
  tips.set(node, explain);
  node.classList.add("has-tip");
  if (!node.matches("button, a, input, select, [tabindex]")) node.tabIndex = 0;
  return node;
}

function showHint(node) {
  const made = tips.get(node)();
  const { lines, issues = [] } = Array.isArray(made) ? { lines: made } : made;
  hint.replaceChildren(
    ...lines.filter(Boolean).map((line) => el("p", {}, line)),
    ...issues.map((i) =>
      el("div", { class: `dev-hint-issue is-${i.severity}` }, el("b", {}, `${i.severity.toUpperCase()}: ${i.title}`), el("p", {}, i.detail), el("p", {}, `Fix: ${i.fix}`)),
    ),
  );
  hint.hidden = false;
  hintFor = node;
  node.setAttribute("aria-describedby", "dev-hint");
  const box = node.getBoundingClientRect();
  const width = hint.offsetWidth;
  const height = hint.offsetHeight;
  const left = Math.min(Math.max(8, box.left), window.innerWidth - width - 8);
  const below = box.bottom + 6;
  hint.style.left = `${left}px`;
  hint.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, box.top - height - 6) : below}px`;
}

function hideHint(node) {
  if (node && node !== hintFor) return;
  hint.hidden = true;
  hintFor?.removeAttribute("aria-describedby");
  hintFor = null;
}

const tipTarget = (e) => e.target.closest?.(".has-tip");
document.addEventListener("pointerover", (e) => {
  const node = tipTarget(e);
  if (node && node !== hintFor) showHint(node);
});
document.addEventListener("pointerout", (e) => {
  const node = tipTarget(e);
  if (node && !node.contains(e.relatedTarget)) hideHint(node);
});
document.addEventListener("focusin", (e) => tipTarget(e) && showHint(tipTarget(e)));
document.addEventListener("focusout", (e) => tipTarget(e) && hideHint(tipTarget(e)));
document.addEventListener("keydown", (e) => e.key === "Escape" && hideHint());
window.addEventListener("scroll", () => hideHint(), true);

/** The open issues for a section, optionally one row of it. */
const issuesAt = (section, key) => issuesFor(state.issues?.issues, section, key);

function table(columns, rows, { empty = "Nothing recorded yet.", sortKey, onSort, rowTip, rowIssues } = {}) {
  if (!rows.length) return el("p", { class: "dev-empty" }, empty);
  const head = columns.map((c) => {
    const th = el(
      "th",
      { scope: "col", class: c.num && "num", "aria-sort": onSort && c.key === sortKey ? "descending" : null },
      onSort && c.num ? el("button", { type: "button", onclick: () => onSort(c.key) }, c.label) : c.label,
    );
    const text = c.tip ?? COLUMN_TIPS[c.key];
    return text ? tip(th, () => [text, ...(onSort && c.num ? ["Select to sort by it."] : [])]) : th;
  });
  const body = rows.map((row) => {
    const issues = rowIssues ? rowIssues(row) : [];
    const tr = el(
      "tr",
      { class: issues.length ? `has-issue is-${issues[0].severity}` : null },
      ...columns.map((c, i) =>
        el(
          "td",
          { class: c.num ? "num" : c.class },
          i === 0 && issues.length ? el("span", { class: "dev-flag-dot", "aria-label": `${issues.length} issue` }, "!") : null,
          String(c.format ? c.format(row[c.key], row) : row[c.key]),
        ),
      ),
    );
    return rowTip ? tip(tr, () => ({ lines: rowTip(row), issues })) : tr;
  });
  return el("table", {}, el("thead", {}, el("tr", {}, ...head)), el("tbody", {}, ...body));
}

async function get(path) {
  const res = await fetch(path, { headers: { Accept: "application/json" }, credentials: "same-origin" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 ? "You are signed out. Sign in again in the main window." : data.error || `Request failed (${res.status})`);
  return data;
}

function setStatus(text, isError = false) {
  $("status").textContent = text;
  $("status").classList.toggle("is-error", isError);
}

// ---------------------------------------------------------------- totals and allowances

function renderTiles() {
  const t = state.summary.totals;
  const tiles = [
    ["bytesOut", "Data served", formatBytes(t.bytesOut)],
    ["bytesIn", "Data uploaded", formatBytes(t.bytesIn)],
    ["requests", "Requests", formatCount(t.requests), t.requests ? `${Math.round(t.msTotal / t.requests)} ms average server wait` : ""],
    ["d1RowsRead", "Database rows read", formatCount(t.d1RowsRead), `${formatCount(t.d1Queries)} queries`],
    ["d1RowsWritten", "Database rows written", formatCount(t.d1RowsWritten)],
    ["r2", "File storage operations", formatCount(t.r2ClassA + t.r2ClassB), `${formatBytes(t.r2BytesWritten)} stored by uploads`],
    ["errors", "Server errors", formatCount(t.errors)],
  ];
  $("tiles").replaceChildren(
    ...tiles.map(([key, label, value, sub]) =>
      tip(el("li", { class: key === "errors" && t.errors ? "is-alert" : null }, el("span", { class: "dev-label" }, label), el("strong", {}, value), el("span", { class: "dev-sub" }, sub ?? "")), () =>
        explainTile(key, state.summary),
      ),
    ),
  );
}

const PERIOD = { today: "today", month: "this month", now: "now" };
const STATE_TEXT = { ok: "", near: "▲ Near the limit", over: "■ Over the limit", unknown: "" };

function renderLimits() {
  $("limits").replaceChildren(
    ...planUsage(state.plan, state.summary, state.storage).map((l) => {
      const fmt = l.unit === "bytes" ? formatBytes : formatCount;
      const fill = el("span", {});
      fill.style.width = `${Math.min((l.share ?? 0) * 100, 100)}%`;
      return tip(el(
        "li",
        { class: `is-${l.state}` },
        el("div", { class: "dev-meter-head" }, el("span", {}, `${l.label}, ${PERIOD[l.window]}`), el("b", {}, formatShare(l.share))),
        el("div", { class: "dev-track", "aria-hidden": "true" }, fill),
        el("div", { class: "dev-meter-foot" }, el("span", {}, `${l.used === null ? "–" : fmt(l.used)} of ${fmt(l.max)}`), el("span", { class: "dev-flag" }, STATE_TEXT[l.state])),
      ), () => ({ lines: explainLimit(l), issues: issuesAt("limits", l.id) }));
    }),
  );
}

// ---------------------------------------------------------------- chart

const isBytes = (m) => m.startsWith("bytes");

function bucketLabel(point, long = false) {
  const date = new Date(point.at);
  if (state.summary.bucket === "hour") {
    return date.toLocaleString("en-US", long ? { month: "short", day: "numeric", hour: "numeric" } : { hour: "numeric" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function renderChart() {
  const { series } = state.summary;
  const m = state.measure;
  const fmt = isBytes(m) ? formatBytes : formatCount;
  const top = niceMax(Math.max(...series.map((p) => p[m])));
  const tip = el("div", { class: "dev-tip", hidden: true });
  const show = (point, bar) => {
    tip.textContent = `${bucketLabel(point, true)}: ${fmt(point[m])}`;
    tip.hidden = false;
    const box = $("chart").getBoundingClientRect();
    const at = bar.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(Math.max(at.left - box.left + at.width / 2, half), box.width - half)}px`;
  };
  const every = Math.ceil(series.length / 8);
  const bars = series.map((point, i) => {
    const fill = el("span", {});
    fill.style.height = `${(point[m] / top) * 100}%`;
    if (point[m] > 0) fill.style.minHeight = "2px";
    const bar = el("button", { type: "button", class: "dev-bar", "aria-label": `${bucketLabel(point, true)}: ${fmt(point[m])}` }, fill);
    for (const type of ["pointerenter", "focus"]) bar.addEventListener(type, () => show(point, bar));
    for (const type of ["pointerleave", "blur"]) bar.addEventListener(type, () => (tip.hidden = true));
    const tick = (series.length - 1 - i) % every === 0 ? bucketLabel(point) : "";
    return el("div", { class: "dev-col" }, bar, el("span", { class: "dev-tick" }, tick));
  });
  $("chart").replaceChildren(
    el("div", { class: "dev-scale" }, el("span", {}, fmt(top)), el("span", {}, fmt(top / 2)), el("span", {}, "0")),
    el("div", { class: "dev-plot" }, ...bars),
    tip,
  );
  $("chart-table").replaceChildren(
    table(
      [
        { key: "at", label: "When", format: (_, p) => bucketLabel(p, true) },
        { key: m, label: $("measure").selectedOptions[0].textContent, num: true, format: fmt },
      ],
      [...series].reverse(),
    ),
  );
}

// ---------------------------------------------------------------- breakdowns

const USAGE_COLUMNS = [
  { key: "bytesOut", label: "Served", num: true, format: formatBytes },
  { key: "bytesIn", label: "Uploaded", num: true, format: formatBytes },
  { key: "requests", label: "Requests", num: true, format: formatCount },
  { key: "d1RowsRead", label: "Rows read", num: true, format: formatCount },
  { key: "d1RowsWritten", label: "Rows written", num: true, format: formatCount },
];

function renderBreakdowns() {
  const areas = areaTotals(state.summary.routes);
  const biggest = Math.max(...areas.map((a) => a.bytesOut), 1);
  $("areas").replaceChildren(
    ...areas.map((a) => {
      const fill = el("span", {});
      fill.style.width = `${(a.bytesOut / biggest) * 100}%`;
      return tip(el("li", {}, el("span", {}, a.area), el("div", { class: "dev-track", "aria-hidden": "true" }, fill), el("b", {}, formatBytes(a.bytesOut))), () => explainArea(a, areas));
    }),
  );
  const bySort = (rows) => [...rows].sort((a, b) => b[state.sort] - a[state.sort]);
  const options = {
    rowIssues: (row) => issuesAt("routes", row.route),
    rowTip: (row) => explainRoute(row, state.summary),
    sortKey: state.sort,
    onSort: (key) => {
      state.sort = key;
      renderBreakdowns();
    },
  };
  $("routes").replaceChildren(
    table(
      [
        { key: "route", label: "Route", class: "path" },
        ...USAGE_COLUMNS,
        { key: "msTotal", label: "Avg ms", num: true, format: (v, r) => (r.requests ? Math.round(v / r.requests) : "–") },
        { key: "errors", label: "Errors", num: true, format: formatCount },
      ],
      bySort(state.summary.routes),
      options,
    ),
  );
  $("people").replaceChildren(
    table([{ key: "name", label: "Person" }, ...USAGE_COLUMNS], bySort(state.summary.people), {
      ...options,
      rowIssues: null,
      rowTip: (row) => explainPerson(row, state.summary),
    }),
  );
}

function renderStorage() {
  const { database, files } = state.storage;
  $("tables").replaceChildren(
    el("p", { class: "dev-figure" }, database.bytes === null ? "Size not reported by this database" : `${formatBytes(database.bytes)} in total`),
    table([{ key: "name", label: "Table", class: "path", tip: "The database table." }, { key: "rows", label: "Rows", num: true, format: formatCount }], database.tables, {
      rowTip: (row) => explainTable(row, database),
      rowIssues: (row) => issuesAt("tables", row.name),
    }),
  );
  if (!files) {
    $("folders").replaceChildren(el("p", { class: "dev-empty" }, "File storage isn't connected here."));
    $("largest").replaceChildren();
    return;
  }
  $("folders").replaceChildren(
    el("p", { class: "dev-figure" }, `${formatBytes(files.bytes)} in ${formatCount(files.objects)} files${files.truncated ? " (first part of the bucket only)" : ""}`),
    table(
      [
        { key: "folder", label: "Folder", class: "path" },
        { key: "objects", label: "Files", num: true, format: formatCount },
        { key: "bytes", label: "Size", num: true, format: formatBytes },
      ],
      files.folders,
      { empty: "No files stored.", rowTip: (row) => explainFolder(row, files), rowIssues: (row) => issuesAt("files", row.folder) },
    ),
  );
  $("largest").replaceChildren(
    table([{ key: "key", label: "File", class: "path", tip: "Where the file is stored in the bucket." }, { key: "bytes", label: "Size", num: true, format: formatBytes }], files.largest, {
      empty: "No files stored.",
      rowTip: explainFile,
    }),
  );
}

function renderEvents(events) {
  $("events").replaceChildren(
    table(
      [
        { key: "at", label: "Time", format: (v) => new Date(v).toLocaleTimeString("en-US") },
        { key: "method", label: "Method" },
        { key: "path", label: "Address", class: "path" },
        { key: "status", label: "Status", num: true },
        { key: "bytesOut", label: "Served", num: true, format: formatBytes },
        { key: "bytesIn", label: "Uploaded", num: true, format: formatBytes },
        { key: "d1RowsRead", label: "Rows read", num: true, format: formatCount },
        { key: "d1RowsWritten", label: "Written", num: true, format: formatCount },
        { key: "r2Ops", label: "File ops", num: true },
        { key: "ms", label: "ms", num: true },
        { key: "name", label: "Who", format: (v) => v ?? "–" },
      ],
      events,
      { rowTip: explainEvent, rowIssues: (e) => (e.status >= 500 ? [{ severity: "high", title: "Server error", detail: `This call failed with ${e.status}.`, fix: "Look up this time in Cloudflare Workers logs (Observability) for the exception." }] : []) },
    ),
  );
}

// ---------------------------------------------------------------- issues

const SEVERITY_TEXT = { high: "High", medium: "Medium", low: "Low" };

function renderIssues() {
  const { issues, alertsTo, emailNote } = state.issues;
  const count = { high: 0, medium: 0, low: 0 };
  for (const i of issues) count[i.severity] += 1;
  $("issues-summary").textContent = issues.length
    ? `${issues.length} open: ${count.high} high, ${count.medium} medium, ${count.low} low.`
    : "Nothing wrong that the checker can see.";
  $("issues-email").textContent = alertsTo.length
    ? `New issues are emailed hourly to ${alertsTo.join(", ")}, subject starting “[Core Finish Library]”.`
    : "Issue emails are off (set ISSUE_ALERT_EMAILS).";
  if (emailNote) $("issues-email").textContent += ` ${emailNote}`;
  $("issues").replaceChildren(
    ...issues.map((i) =>
      tip(
        el(
          "li",
          { class: `is-${i.severity}` },
          el("span", { class: "dev-sev" }, SEVERITY_TEXT[i.severity]),
          el("div", {}, el("strong", {}, i.title), el("p", {}, i.detail), el("p", { class: "dev-fix" }, el("b", {}, "Suggested fix: "), i.fix)),
        ),
        () => [
          `Seen since ${new Date(i.firstSeen).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.`,
          `Issue id: ${i.id}. It clears by itself once the check stops seeing it.`,
        ],
      ),
    ),
  );
  // Rows that carry an issue show it in their own hover card, so redraw them.
  if (state.summary) renderBreakdowns(), renderLimits();
  if (state.storage) renderStorage();
}

async function loadIssues() {
  state.issues = await get("/api/dev/issues");
  renderIssues();
}

async function emailIssues() {
  const button = $("issues-send");
  button.disabled = true;
  try {
    const res = await fetch("/api/dev/issues/email", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    state.issues = data;
    renderIssues();
    setStatus(data.emailed.length ? `Emailed ${data.emailed.length} issues to ${data.alertsTo.join(", ")}.` : data.emailNote || "Nothing to email.");
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    button.disabled = false;
  }
}

// ---------------------------------------------------------------- loading

async function loadSummary() {
  const range = state.range;
  const summary = await get(`/api/dev/summary?range=${range}`);
  if (range !== state.range) return;
  state.summary = summary;
  state.summaryAt = Date.now();
  renderTiles();
  renderLimits();
  renderChart();
  renderBreakdowns();
  $("since").textContent = summary.since
    ? `Counting since ${new Date(summary.since).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}. Hourly totals are kept for 90 days.`
    : "Nothing counted yet. Numbers appear a few seconds after the app is used.";
}

async function loadStorage() {
  state.storage = await get("/api/dev/storage");
  renderStorage();
  if (state.summary) renderLimits();
}

const loadLive = async () => renderEvents((await get("/api/dev/live")).events);

async function run(...jobs) {
  try {
    await Promise.all(jobs.map((job) => job()));
    const off = state.summary && !state.summary.meterOn;
    setStatus(off ? "Metering is switched off (USAGE_METER)." : `Updated ${new Date().toLocaleTimeString("en-US")}`, off);
  } catch (err) {
    setStatus(err.message, true);
  }
}

function setLive(on) {
  state.live = on;
  $("live-toggle").setAttribute("aria-pressed", String(on));
  $("live-toggle").textContent = on ? "Live: on" : "Live: paused";
}

function segmented(id, key, onChange) {
  const buttons = [...$(id).querySelectorAll("button")];
  const paint = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === state[key])));
  buttons.forEach((b) =>
    b.addEventListener("click", () => {
      state[key] = b.dataset.value;
      savePref(key, state[key]);
      paint();
      onChange();
    }),
  );
  paint();
}

segmented("range", "range", () => run(loadSummary));
segmented("plan", "plan", () => state.summary && renderLimits());
$("measure").addEventListener("change", (e) => {
  state.measure = e.target.value;
  if (state.summary) renderChart();
});
$("refresh").addEventListener("click", () => run(loadSummary, loadLive, loadIssues));
$("issues-check").addEventListener("click", () => run(loadIssues));
$("issues-send").addEventListener("click", emailIssues);
for (const [section, text] of Object.entries(SECTION_TIPS)) {
  const heading = $(`${section}-h`);
  if (heading) tip(heading, () => [text]);
}
$("storage-refresh").addEventListener("click", () => run(loadStorage));
$("live-toggle").addEventListener("click", () => {
  setLive(!state.live);
  if (state.live) run(loadSummary, loadLive);
});
for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => (state.lastInput = Date.now()), true);

setInterval(() => {
  if (!state.live || document.hidden) return;
  if (Date.now() - state.lastInput > IDLE_MS) return setLive(false);
  run(loadLive, ...(Date.now() - state.summaryAt >= SUMMARY_EVERY_MS ? [loadSummary, loadIssues] : []));
}, LIVE_EVERY_MS);

run(loadSummary, loadStorage, loadLive, loadIssues);
