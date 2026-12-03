import test from "node:test";
import assert from "node:assert/strict";
import { areaTotals, formatBytes, formatShare, niceMax, planUsage } from "../public/js/dev-analytics-model.js";

test("usage is compared with the right window for each plan", () => {
  const summary = { today: { requests: 80_000, d1RowsRead: 0, d1RowsWritten: 120_000 }, month: { requests: 500_000, d1RowsWritten: 120_000, d1RowsRead: 0, r2ClassA: 5, r2ClassB: 5 } };
  const free = Object.fromEntries(planUsage("free", summary, null).map((l) => [l.id, l]));
  assert.equal(free.requests.state, "near");
  assert.equal(free.d1RowsWritten.state, "over");
  assert.equal(free.d1Bytes.state, "unknown");
  const paid = Object.fromEntries(planUsage("paid", summary, { database: { bytes: 1000 }, files: { bytes: 0 } }).map((l) => [l.id, l]));
  assert.equal(paid.requests.used, 500_000);
  assert.equal(paid.requests.state, "ok");
  assert.equal(planUsage("free", summary, null).length, planUsage("paid", summary, null).length);
});

test("numbers and areas read plainly", () => {
  assert.equal(formatBytes(999), "999 B");
  assert.equal(formatBytes(1_500_000), "1.5 MB");
  assert.equal(formatBytes(999_999), "1 MB");
  assert.equal(formatShare(0.00001), "<0.1%");
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(2300), 2500);
  const area = (route) => areaTotals([{ route, bytesOut: 0, requests: 0 }])[0].area;
  assert.equal(area("/api/assets/:id"), "Uploaded files and models");
  assert.equal(area("/api/dev/summary"), "This analytics window");
  assert.equal(area("/assets/ceramic/*"), "Images and 3D assets");
  assert.equal(areaTotals([{ route: "/js/*", bytesOut: 1, requests: 1 }, { route: "/css/*", bytesOut: 2, requests: 1 }])[0].bytesOut, 3);
});

test("hover explanations use the live numbers", async () => {
  const { explainRoute, explainTile, explainTable, explainEvent, issuesFor } = await import("../public/js/dev-explain.js");
  const summary = { range: "24h", totals: { bytesOut: 66_000, d1RowsWritten: 106, d1RowsRead: 267, d1Queries: 30, requests: 60, msTotal: 6000 } };
  const route = explainRoute({ route: "/api/dev/summary", bytesOut: 43_000, bytesIn: 0, requests: 6, d1RowsRead: 104, d1RowsWritten: 0, msTotal: 1020, errors: 0 }, summary);
  assert.match(route[0], /totals call/);
  assert.ok(route.some((l) => /6 requests in the last 24 hours served 43 KB/.test(l)));
  assert.ok(route.some((l) => /104 rows \(17 per request\)/.test(l)));
  assert.ok(route.some((l) => /170 ms/.test(l)));
  const meter = explainRoute({ route: "(analytics meter)", bytesOut: 0, requests: 0, d1RowsRead: 0, d1RowsWritten: 105, msTotal: 0, errors: 0 }, summary);
  assert.ok(meter.some((l) => /105 rows.*99% of all rows written/.test(l)));
  assert.match(explainTile("d1RowsRead", summary)[0], /30 queries/);
  assert.match(explainTable({ name: "finishes", rows: 0 }, null).join(" "), /Empty/);
  assert.match(explainEvent({ method: "GET", path: "/api/me", status: 500, bytesOut: 0, bytesIn: 0, d1RowsRead: 0, d1RowsWritten: 0, r2Ops: 0, ms: 4, at: 0 }).join(" "), /server failed/);
  const issues = [{ where: { section: "routes", key: "/a" } }, { where: { section: "tables", key: "t" } }];
  assert.equal(issuesFor(issues, "routes", "/a").length, 1);
  assert.equal(issuesFor(null, "routes", "/a").length, 0);
});
