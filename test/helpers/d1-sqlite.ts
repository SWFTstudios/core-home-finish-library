/**
 * A small D1Database stand-in over Node's built-in SQLite, so route handlers can be tested against
 * the real schema and migrations without wrangler. It covers what the handlers use: prepare / bind /
 * first / all / run, and batch (one transaction, like D1).
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

type Value = string | number | null;

class Statement {
  db: DatabaseSync;
  sql: string;
  params: Value[];
  constructor(db: DatabaseSync, sql: string, params: Value[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params: unknown[]) {
    for (const p of params) {
      if (p === undefined) throw new Error(`D1_TYPE_ERROR: undefined bound in ${this.sql}`);
    }
    return new Statement(
      this.db,
      this.sql,
      params.map((p) => (typeof p === "boolean" ? Number(p) : (p as Value))),
    );
  }
  private args(): Value[] {
    return this.params;
  }
  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...this.args()) as T) ?? null;
  }
  async all<T>(): Promise<{ results: T[]; success: true; meta: object }> {
    return { results: this.db.prepare(this.sql).all(...this.args()) as T[], success: true, meta: {} };
  }
  async run(): Promise<{ success: true; meta: { changes: number } }> {
    return { success: true, meta: { changes: this.runSync() } };
  }
  runSync(): number {
    return Number(this.db.prepare(this.sql).run(...this.args()).changes);
  }
}

export interface TestDb {
  db: D1Database;
  raw: DatabaseSync;
}

/**
 * schema.sql plus every migration it doesn't already include. `beforeV2` runs SQL ahead of
 * migration 006, to test its backfill on requests made before it.
 */
export function createTestDb({ beforeV2 = "" }: { beforeV2?: string } = {}): TestDb {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  const root = new URL("../../", import.meta.url);
  for (const file of [
    "schema.sql",
    "migrations/004_request_access.sql",
    "migrations/005_folders.sql",
    "migrations/006_render_request_v2.sql",
    "migrations/007_request_files.sql",
    "migrations/008_request_status.sql",
    "migrations/009_request_people.sql",
    "migrations/010_request_snapshots.sql",
    "migrations/011_request_updates.sql",
    "migrations/012_studio_models.sql",
    "migrations/013_usage_analytics.sql",
    "migrations/014_dev_issues.sql",
    "migrations/016_feedback_notes.sql",
    "migrations/017_appearance.sql",
  ]) {
    if (file.startsWith("migrations/006") && beforeV2) raw.exec(beforeV2);
    raw.exec(readFileSync(new URL(file, root), "utf8"));
  }
  const db = {
    prepare: (sql: string) => new Statement(raw, sql),
    async batch(statements: Statement[]) {
      raw.exec("BEGIN");
      try {
        const out = statements.map((s) => ({ success: true, meta: { changes: s.runSync() } }));
        raw.exec("COMMIT");
        return out;
      } catch (err) {
        raw.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { db: db as unknown as D1Database, raw };
}
