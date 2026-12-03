/** The developer analytics window (/dev/). Data: /api/dev/* (src/dev-analytics.ts). */
import { areaTotals, formatBytes, formatCount, formatShare, niceMax, planUsage } from "./dev-analytics-model.js";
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

function table(columns, rows, { empty = "Nothing recorded yet.", sortKey, onSort } = {}) {
  if (!rows.length) return el("p", { class: "dev-empty" }, empty);
  const head = columns.map((c) =>
    el(
      "th",
      { scope: "col", class: c.num && "num", "aria-sort": onSort && c.key === sortKey ? "descending" : null },
      onSort && c.num ? el("button", { type: "button", onclick: () => onSort(c.key) }, c.label) : c.label,
    ),
  );
  const body = rows.map((row) =>
    el("tr", {}, ...columns.map((c) => el("td", { class: c.num ? "num" : c.class }, String(c.format ? c.format(row[c.key], row) : row[c.key])))),
  );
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
    ["Data served", formatBytes(t.bytesOut)],
    ["Data uploaded", formatBytes(t.bytesIn)],
    ["Requests", formatCount(t.requests), t.requests ? `${Math.round(t.msTotal / t.requests)} ms average server wait` : ""],
    ["Database rows read", formatCount(t.d1RowsRead), `${formatCount(t.d1Queries)} queries`],
    ["Database rows written", formatCount(t.d1RowsWritten)],
    ["File storage operations", formatCount(t.r2ClassA + t.r2ClassB), `${formatBytes(t.r2BytesWritten)} stored by uploads`],
    ["Server errors", formatCount(t.errors)],
  ];
  $("tiles").replaceChildren(
    ...tiles.map(([label, value, sub]) => el("li", {}, el("span", { class: "dev-label" }, label), el("strong", {}, value), el("span", { class: "dev-sub" }, sub ?? ""))),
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
      return el(
        "li",
        { class: `is-${l.state}` },
        el("div", { class: "dev-meter-head" }, el("span", {}, `${l.label}, ${PERIOD[l.window]}`), el("b", {}, formatShare(l.share))),
        el("div", { class: "dev-track", "aria-hidden": "true" }, fill),
        el("div", { class: "dev-meter-foot" }, el("span", {}, `${l.used === null ? "–" : fmt(l.used)} of ${fmt(l.max)}`), el("span", { class: "dev-flag" }, STATE_TEXT[l.state])),
      );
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
      return el("li", {}, el("span", {}, a.area), el("div", { class: "dev-track", "aria-hidden": "true" }, fill), el("b", {}, formatBytes(a.bytesOut)));
    }),
  );
  const bySort = (rows) => [...rows].sort((a, b) => b[state.sort] - a[state.sort]);
  const options = {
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
  $("people").replaceChildren(table([{ key: "name", label: "Person" }, ...USAGE_COLUMNS], bySort(state.summary.people), options));
}

function renderStorage() {
  const { database, files } = state.storage;
  $("tables").replaceChildren(
    el("p", { class: "dev-figure" }, database.bytes === null ? "Size not reported by this database" : `${formatBytes(database.bytes)} in total`),
    table([{ key: "name", label: "Table", class: "path" }, { key: "rows", label: "Rows", num: true, format: formatCount }], database.tables),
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
      { empty: "No files stored." },
    ),
  );
  $("largest").replaceChildren(
    table([{ key: "key", label: "File", class: "path" }, { key: "bytes", label: "Size", num: true, format: formatBytes }], files.largest, { empty: "No files stored." }),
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
    ),
  );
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
$("refresh").addEventListener("click", () => run(loadSummary, loadLive));
$("storage-refresh").addEventListener("click", () => run(loadStorage));
$("live-toggle").addEventListener("click", () => {
  setLive(!state.live);
  if (state.live) run(loadSummary, loadLive);
});
for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, () => (state.lastInput = Date.now()), true);

setInterval(() => {
  if (!state.live || document.hidden) return;
  if (Date.now() - state.lastInput > IDLE_MS) return setLive(false);
  run(loadLive, ...(Date.now() - state.summaryAt >= SUMMARY_EVERY_MS ? [loadSummary] : []));
}, LIVE_EVERY_MS);

run(loadSummary, loadStorage, loadLive);
