/**
 * The developer analytics window's rules, with no DOM, so they are unit tested in Node: Cloudflare's
 * plan allowances, number formatting and how routes group into kinds of traffic.
 */

const MB = 1000 * 1000;
const GB = 1000 * MB;

/**
 * Included usage per plan (developers.cloudflare.com pricing and limits pages, checked 3 Dec 2026).
 * `window` is the period the allowance resets on: "today" (00:00 UTC), "month", or "now" for storage.
 */
const PLANS = {
  free: {
    label: "Workers Free",
    limits: [
      { id: "requests", label: "Worker requests", window: "today", max: 100_000 },
      { id: "d1RowsRead", label: "Database rows read", window: "today", max: 5_000_000 },
      { id: "d1RowsWritten", label: "Database rows written", window: "today", max: 100_000 },
      { id: "d1Bytes", label: "Database size", window: "now", max: 500 * MB, unit: "bytes" },
      { id: "r2Bytes", label: "File storage", window: "now", max: 10 * GB, unit: "bytes" },
      { id: "r2ClassA", label: "File writes and lists (Class A)", window: "month", max: 1_000_000 },
      { id: "r2ClassB", label: "File reads (Class B)", window: "month", max: 10_000_000 },
    ],
  },
  paid: {
    label: "Workers Paid",
    limits: [
      { id: "requests", label: "Worker requests", window: "month", max: 10_000_000 },
      { id: "d1RowsRead", label: "Database rows read", window: "month", max: 25_000_000_000 },
      { id: "d1RowsWritten", label: "Database rows written", window: "month", max: 50_000_000 },
      { id: "d1Bytes", label: "Database storage", window: "now", max: 5 * GB, unit: "bytes" },
      { id: "r2Bytes", label: "File storage", window: "now", max: 10 * GB, unit: "bytes" },
      { id: "r2ClassA", label: "File writes and lists (Class A)", window: "month", max: 1_000_000 },
      { id: "r2ClassB", label: "File reads (Class B)", window: "month", max: 10_000_000 },
    ],
  },
};

/** Each allowance with what has been used of it; `used` is null while it isn't known. */
export function planUsage(planId, summary, storage) {
  const plan = PLANS[planId] ?? PLANS.paid;
  return plan.limits.map((limit) => {
    const stored = { d1Bytes: storage?.database, r2Bytes: storage?.files };
    const used = (limit.id in stored ? stored[limit.id]?.bytes : summary?.[limit.window]?.[limit.id]) ?? null;
    const share = used === null ? null : used / limit.max;
    const state = share === null ? "unknown" : share >= 1 ? "over" : share >= 0.75 ? "near" : "ok";
    return { ...limit, used, share, state };
  });
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return "–";
  if (n < 1000) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i += 1;
  } while (v >= 999.95 && i < units.length - 1);
  return `${v >= 100 ? Math.round(v) : Number(v.toFixed(1))} ${units[i]}`;
}

export function formatCount(n) {
  if (!Number.isFinite(n)) return "–";
  if (n < 10_000) return Math.round(n).toLocaleString("en-US");
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function formatShare(share) {
  if (share === null) return "–";
  if (share > 0 && share < 0.001) return "<0.1%";
  return `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
}

/** The kind of traffic a route name (see routeName in src/usage-meter.ts) belongs to. */
function areaOf(route) {
  if (route === "(analytics meter)" || route.startsWith("/api/dev/") || route.startsWith("/dev")) return "This analytics window";
  if (route.startsWith("(")) return "Signed out and missing pages";
  if (/^\/api\/(assets\/|models\/:id\/(files|thumb))/.test(route)) return "Uploaded files and models";
  if (route.startsWith("/api/")) return "API";
  if (route.startsWith("/assets/") || route.startsWith("/data/") || /\.(png|jpe?g|webp|svg|hdr|glb)$/i.test(route)) return "Images and 3D assets";
  if (route.startsWith("/js/") || route.startsWith("/css/") || route.startsWith("/vendor/")) return "Scripts and styles";
  return "Pages";
}

export function areaTotals(routes) {
  const areas = new Map();
  for (const r of routes) {
    const area = areaOf(r.route);
    const a = areas.get(area) ?? { area, bytesOut: 0, requests: 0 };
    a.bytesOut += r.bytesOut;
    a.requests += r.requests;
    areas.set(area, a);
  }
  return [...areas.values()].sort((a, b) => b.bytesOut - a.bytesOut);
}

/** A round number at or above `max` for the top of the chart's scale. */
export function niceMax(max) {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((v) => v >= max);
}
