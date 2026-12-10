/**
 * Compact hourly snapshots for the plain-language operations dashboard and Google Sheet mirror.
 * This is deliberately an export of D1, never a second source of truth. Missing optional tables
 * produce zeroes so reporting cannot interrupt the Finish Library or its hourly issue check.
 */

export interface SnapshotIssue {
  severity: "high" | "medium" | "low";
}

export interface OperationsSnapshot {
  hour: string;
  generatedAt: string;
  healthStatus: "healthy" | "attention" | "critical";
  issuesHigh: number;
  issuesMedium: number;
  issuesLow: number;
  workerRequests: number;
  workerErrors: number;
  averageWaitMs: number;
  profiles: number;
  materials: number;
  finishes: number;
  models: number;
  renderRequests: number;
  openRequests: number;
  deliveredRequests: number;
  learningStarted: number;
  learningCompleted: number;
}

const HOUR = 60 * 60 * 1000;

async function scalar(db: D1Database, sql: string, ...binds: unknown[]): Promise<number> {
  try {
    const row = await db.prepare(sql).bind(...binds).first<{ n: number }>();
    return Number(row?.n ?? 0);
  } catch (error) {
    if (String(error).includes("no such table")) return 0;
    throw error;
  }
}

/** Capture the completed UTC hour immediately before the cron invocation. */
export async function captureOperationsSnapshot(
  db: D1Database,
  issues: SnapshotIssue[],
  now = Date.now(),
): Promise<OperationsSnapshot> {
  const previousHour = new Date(Math.floor((now - HOUR) / HOUR) * HOUR).toISOString().slice(0, 13) + ":00";
  const generatedAt = new Date(now).toISOString();
  const severity = { high: 0, medium: 0, low: 0 };
  for (const issue of issues) severity[issue.severity] += 1;

  const [usage, profiles, materials, finishes, models, renderRequests, openRequests, deliveredRequests, learningStarted, learningCompleted] =
    await Promise.all([
      db
        .prepare("SELECT COALESCE(SUM(requests), 0) AS requests, COALESCE(SUM(errors), 0) AS errors, COALESCE(SUM(ms_total), 0) AS ms FROM usage_hourly WHERE hour = ?")
        .bind(previousHour)
        .first<{ requests: number; errors: number; ms: number }>()
        .catch((error) => (String(error).includes("no such table") ? null : Promise.reject(error))),
      scalar(db, "SELECT COUNT(*) AS n FROM profiles"),
      scalar(db, "SELECT COUNT(*) AS n FROM material_types WHERE enabled = 1"),
      scalar(db, "SELECT COUNT(*) AS n FROM finishes"),
      scalar(db, "SELECT COUNT(*) AS n FROM studio_models"),
      scalar(db, "SELECT COUNT(*) AS n FROM render_requests WHERE archived_at IS NULL"),
      scalar(db, "SELECT COUNT(*) AS n FROM render_requests WHERE archived_at IS NULL AND status <> 'Delivered'"),
      scalar(db, "SELECT COUNT(*) AS n FROM render_requests WHERE archived_at IS NULL AND status = 'Delivered'"),
      scalar(db, "SELECT COUNT(*) AS n FROM learning_progress WHERE status IN ('in_progress', 'completed')"),
      scalar(db, "SELECT COUNT(*) AS n FROM learning_progress WHERE status = 'completed'"),
    ]);

  const workerRequests = Number(usage?.requests ?? 0);
  const snapshot: OperationsSnapshot = {
    hour: previousHour,
    generatedAt,
    healthStatus: severity.high ? "critical" : severity.medium ? "attention" : "healthy",
    issuesHigh: severity.high,
    issuesMedium: severity.medium,
    issuesLow: severity.low,
    workerRequests,
    workerErrors: Number(usage?.errors ?? 0),
    averageWaitMs: workerRequests ? Math.round(Number(usage?.ms ?? 0) / workerRequests) : 0,
    profiles,
    materials,
    finishes,
    models,
    renderRequests,
    openRequests,
    deliveredRequests,
    learningStarted,
    learningCompleted,
  };

  await db
    .prepare(
      `INSERT INTO operations_snapshots
       (hour, generated_at, health_status, issues_high, issues_medium, issues_low, worker_requests,
        worker_errors, average_wait_ms, profiles, materials, finishes, models, render_requests,
        open_requests, delivered_requests, learning_started, learning_completed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(hour) DO UPDATE SET generated_at=excluded.generated_at, health_status=excluded.health_status,
        issues_high=excluded.issues_high, issues_medium=excluded.issues_medium, issues_low=excluded.issues_low,
        worker_requests=excluded.worker_requests, worker_errors=excluded.worker_errors,
        average_wait_ms=excluded.average_wait_ms, profiles=excluded.profiles, materials=excluded.materials,
        finishes=excluded.finishes, models=excluded.models, render_requests=excluded.render_requests,
        open_requests=excluded.open_requests, delivered_requests=excluded.delivered_requests,
        learning_started=excluded.learning_started, learning_completed=excluded.learning_completed`,
    )
    .bind(
      snapshot.hour,
      snapshot.generatedAt,
      snapshot.healthStatus,
      snapshot.issuesHigh,
      snapshot.issuesMedium,
      snapshot.issuesLow,
      snapshot.workerRequests,
      snapshot.workerErrors,
      snapshot.averageWaitMs,
      snapshot.profiles,
      snapshot.materials,
      snapshot.finishes,
      snapshot.models,
      snapshot.renderRequests,
      snapshot.openRequests,
      snapshot.deliveredRequests,
      snapshot.learningStarted,
      snapshot.learningCompleted,
    )
    .run();
  return snapshot;
}

export async function listOperationsSnapshots(db: D1Database, days = 30): Promise<OperationsSnapshot[]> {
  const safeDays = Math.min(Math.max(Math.floor(days), 1), 365);
  const since = new Date(Date.now() - safeDays * 24 * HOUR).toISOString().slice(0, 13) + ":00";
  const { results } = await db
    .prepare(
      `SELECT hour, generated_at AS generatedAt, health_status AS healthStatus,
       issues_high AS issuesHigh, issues_medium AS issuesMedium, issues_low AS issuesLow,
       worker_requests AS workerRequests, worker_errors AS workerErrors, average_wait_ms AS averageWaitMs,
       profiles, materials, finishes, models, render_requests AS renderRequests, open_requests AS openRequests,
       delivered_requests AS deliveredRequests, learning_started AS learningStarted,
       learning_completed AS learningCompleted
       FROM operations_snapshots WHERE hour >= ? ORDER BY hour`,
    )
    .bind(since)
    .all<OperationsSnapshot>();
  return results;
}

const CSV_COLUMNS: [keyof OperationsSnapshot, string][] = [
  ["hour", "Hour (UTC)"],
  ["healthStatus", "Health"],
  ["issuesHigh", "High issues"],
  ["issuesMedium", "Medium issues"],
  ["issuesLow", "Low issues"],
  ["workerRequests", "Worker requests"],
  ["workerErrors", "Worker errors"],
  ["averageWaitMs", "Average wait ms"],
  ["profiles", "People"],
  ["materials", "Materials"],
  ["finishes", "Finishes"],
  ["models", "Models"],
  ["renderRequests", "Render requests"],
  ["openRequests", "Open requests"],
  ["deliveredRequests", "Delivered requests"],
  ["learningStarted", "Learning modules started"],
  ["learningCompleted", "Learning modules completed"],
  ["generatedAt", "Generated at"],
];

const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

export function operationsCsv(rows: OperationsSnapshot[]): string {
  return [CSV_COLUMNS.map(([, label]) => csvCell(label)).join(","), ...rows.map((row) => CSV_COLUMNS.map(([key]) => csvCell(row[key])).join(","))].join("\n");
}

/** Optional push target: normally a small Apps Script attached to the reporting spreadsheet. */
export async function pushReportingWebhook(url: string, token: string, snapshot: OperationsSnapshot): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "core-finish-library", version: 1, token, snapshot }),
  });
  if (!response.ok) throw new Error(`Reporting webhook failed (${response.status})`);
}

