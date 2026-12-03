/**
 * Measures what each request costs: bytes served and received, D1 queries and rows (from D1's own
 * result meta) and R2 operations. Totals go to D1 (migration 013) after the response is sent, so the
 * developer analytics window (/dev/) can show them. Metering never fails or delays a request: if the
 * tables are missing or a write fails, the numbers are dropped. Spec: docs/17-developer-analytics.md.
 */

/** Requests that arrive within this window are written together, to keep the meter's own writes low. */
const FLUSH_DELAY_MS = 2000;
/** Transfers at least this large are listed in the live log even when they are not API calls. */
const LARGE_BYTES = 1024 * 1024;
/** The route the meter's own database writes are counted under. */
export const METER_ROUTE = "(analytics meter)";

interface Counters {
  d1Queries: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  r2ClassA: number;
  r2ClassB: number;
  r2BytesWritten: number;
}

interface Sample extends Counters {
  at: number;
  method: string;
  path: string;
  route: string;
  userId: string;
  status: number;
  bytesIn: number;
  bytesOut: number;
  ms: number;
}

/** Filled in by the request handler once it knows who is asking. */
export interface Visitor {
  userId?: string;
  signedOut?: boolean;
}

function newCounters(): Counters {
  return { d1Queries: 0, d1RowsRead: 0, d1RowsWritten: 0, r2ClassA: 0, r2ClassB: 0, r2BytesWritten: 0 };
}

type Meta = { rows_read?: number; rows_written?: number } | undefined;

function countQuery(c: Counters, meta?: Meta) {
  c.d1Queries += 1;
  c.d1RowsRead += meta?.rows_read ?? 0;
  c.d1RowsWritten += meta?.rows_written ?? 0;
}

class MeteredStatement {
  inner: D1PreparedStatement;
  counters: Counters;
  constructor(inner: D1PreparedStatement, counters: Counters) {
    this.inner = inner;
    this.counters = counters;
  }
  bind(...values: unknown[]) {
    return new MeteredStatement(this.inner.bind(...values), this.counters);
  }
  async all() {
    const result = await this.inner.all();
    countQuery(this.counters, result.meta);
    return result;
  }
  async run() {
    const result = await this.inner.run();
    countQuery(this.counters, result.meta);
    return result;
  }
  /** D1's first() returns no meta, so run all() (the same query) and take the first row. */
  async first(column?: string) {
    const row = ((await this.all()).results?.[0] ?? null) as Record<string, unknown> | null;
    if (column === undefined) return row;
    return row?.[column] ?? null;
  }
  async raw(options?: { columnNames?: boolean }) {
    const rows = await (this.inner.raw as (o?: unknown) => Promise<unknown>)(options);
    countQuery(this.counters);
    return rows;
  }
}

function meterD1(db: D1Database, counters: Counters): D1Database {
  return {
    prepare: (sql: string) => new MeteredStatement(db.prepare(sql), counters),
    async batch(statements: unknown[]) {
      const results = await db.batch(statements.map((s) => (s instanceof MeteredStatement ? s.inner : (s as D1PreparedStatement))));
      for (const r of results) countQuery(counters, r.meta);
      return results;
    },
    async exec(sql: string) {
      const result = await db.exec(sql);
      countQuery(counters);
      return result;
    },
  } as unknown as D1Database;
}

/** Class A: writes and lists. Class B: reads. Deletes are free on R2, so they are not counted. */
function meterR2(bucket: R2Bucket, counters: Counters): R2Bucket {
  return {
    async put(...args: Parameters<R2Bucket["put"]>) {
      const object = await bucket.put(...args);
      counters.r2ClassA += 1;
      counters.r2BytesWritten += object?.size ?? 0;
      return object;
    },
    get(...args: Parameters<R2Bucket["get"]>) {
      counters.r2ClassB += 1;
      return bucket.get(...args);
    },
    head(key: string) {
      counters.r2ClassB += 1;
      return bucket.head(key);
    },
    list(options?: R2ListOptions) {
      counters.r2ClassA += 1;
      return bucket.list(options);
    },
    delete: (keys: string | string[]) => bucket.delete(keys),
  } as unknown as R2Bucket;
}

/** Path words that are part of the app's addresses; any other segment under /api or /requests is an id. */
const ROUTE_WORDS = new Set(
  ("api admin assets auth catalog catalog.json check changes access comments dev duplicate edit expand-palette export files " +
    "finishes folders followups health inbox items live me models new notifications onboarding option parts people read " +
    "renders reorder request-access request-code requests sessions sign-out storage summary thumb updates upload variants " +
    "variants-reorder verify").split(" "),
);

/**
 * A stable name for a request, so counters group by route instead of by address: ids become :id,
 * static files group by folder, and addresses that don't exist share one bucket. Query strings are
 * never kept.
 */
export function routeName(pathname: string, status: number, signedOut = false): string {
  if (signedOut) return "(signed out)";
  if (status === 404) return "(not found)";
  const parts = pathname.split("/");
  if (parts[1] === "assets") return parts.length > 3 ? `/assets/${parts[2]}/*` : "/assets/*";
  if (["js", "css", "vendor", "data"].includes(parts[1]) && parts.length > 2) return `/${parts[1]}/*`;
  if (parts[1] !== "api" && parts[1] !== "requests") return pathname;
  const model = /^\/api\/models\/[^/]+\/files\//.exec(pathname);
  if (model) return "/api/models/:id/files/*";
  return parts.map((p, i) => (i < 2 || !p || ROUTE_WORDS.has(p) ? p : p.endsWith(".html") ? p : ":id")).join("/");
}

function declaredLength(headers: Headers): number | null {
  const raw = headers.get("Content-Length");
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

/**
 * The response's body size, before the network compresses it. Uses Content-Length when there is one;
 * otherwise counts the bytes as they stream past (resolving with what was sent if the viewer leaves).
 */
export function countBody(method: string, response: Response): { response: Response; bytes: Promise<number> } {
  if (method === "HEAD" || !response.body) return { response, bytes: Promise.resolve(0) };
  const declared = declaredLength(response.headers);
  if (declared !== null) return { response, bytes: Promise.resolve(declared) };

  const reader = response.body.getReader();
  let sent = 0;
  let done: (n: number) => void = () => {};
  const bytes = new Promise<number>((resolve) => (done = resolve));
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) {
          done(sent);
          controller.close();
          return;
        }
        sent += chunk.value.byteLength;
        controller.enqueue(chunk.value);
      } catch (err) {
        done(sent);
        controller.error(err);
      }
    },
    cancel(reason) {
      done(sent);
      return reader.cancel(reason);
    },
  });
  return { response: new Response(body, response), bytes };
}

interface Buffer {
  samples: Sample[];
  /** The meter's own writes from the last flush, added to the next one. */
  own: Counters;
}

const buffers = new WeakMap<D1Database, Buffer>();
let warned = false;

function bufferFor(db: D1Database): Buffer {
  let buffer = buffers.get(db);
  if (!buffer) buffers.set(db, (buffer = { samples: [], own: newCounters() }));
  return buffer;
}

const COUNTER_COLUMNS = [
  "requests",
  "errors",
  "bytes_in",
  "bytes_out",
  "d1_queries",
  "d1_rows_read",
  "d1_rows_written",
  "r2_class_a",
  "r2_class_b",
  "r2_bytes_written",
  "ms_total",
] as const;

const UPSERT = `INSERT INTO usage_hourly (hour, route, user_id, ${COUNTER_COLUMNS.join(", ")})
  VALUES (?, ?, ?, ${COUNTER_COLUMNS.map(() => "?").join(", ")})
  ON CONFLICT (hour, route, user_id) DO UPDATE SET ${COUNTER_COLUMNS.map((c) => `${c} = ${c} + excluded.${c}`).join(", ")}`;

export const hourOf = (at: number) => `${new Date(at).toISOString().slice(0, 13)}:00`;

/** The live log keeps API calls, server errors and large transfers; not the live view's own polling. */
function isNotable(s: Sample): boolean {
  if (s.path.startsWith("/api/dev/")) return false;
  return s.path.startsWith("/api/") || s.status >= 500 || s.bytesOut >= LARGE_BYTES || s.bytesIn >= LARGE_BYTES;
}

async function flush(db: D1Database): Promise<void> {
  const buffer = bufferFor(db);
  if (!buffer.samples.length) return;
  const samples = buffer.samples.splice(0);
  const own = buffer.own;
  buffer.own = newCounters();

  const totals = new Map<string, { key: [string, string, string]; values: number[] }>();
  const add = (hour: string, route: string, userId: string, values: number[]) => {
    const id = `${hour}\n${route}\n${userId}`;
    const row = totals.get(id);
    if (row) row.values = row.values.map((v, i) => v + values[i]);
    else totals.set(id, { key: [hour, route, userId], values });
  };
  for (const s of samples) {
    add(hourOf(s.at), s.route, s.userId, [
      1,
      s.status >= 500 ? 1 : 0,
      s.bytesIn,
      s.bytesOut,
      s.d1Queries,
      s.d1RowsRead,
      s.d1RowsWritten,
      s.r2ClassA,
      s.r2ClassB,
      s.r2BytesWritten,
      s.ms,
    ]);
  }
  if (own.d1Queries) {
    add(hourOf(Date.now()), METER_ROUTE, "", [0, 0, 0, 0, own.d1Queries, own.d1RowsRead, own.d1RowsWritten, 0, 0, 0, 0]);
  }

  const statements = [...totals.values()].map((t) => db.prepare(UPSERT).bind(...t.key, ...t.values));
  for (const s of samples.filter(isNotable)) {
    statements.push(
      db
        .prepare(
          `INSERT INTO usage_events (at, method, path, status, user_id, bytes_in, bytes_out, ms, d1_rows_read, d1_rows_written, r2_ops)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(s.at, s.method, s.path.slice(0, 300), s.status, s.userId, s.bytesIn, s.bytesOut, s.ms, s.d1RowsRead, s.d1RowsWritten, s.r2ClassA + s.r2ClassB),
    );
  }
  try {
    const counted = newCounters();
    for (const r of await db.batch(statements)) countQuery(counted, r.meta);
    buffer.own = counted;
  } catch (err) {
    // Most often: the usage tables are missing (run `npm run db:migrate:usage`). Say so once.
    if (!warned) console.warn("[usage] could not save usage numbers", err);
    warned = true;
  }
}

interface MeterEnv {
  DB?: D1Database;
  RENDERS?: R2Bucket;
  /** "off" stops metering without removing anything. */
  USAGE_METER?: string;
}

/**
 * Run a request handler with metered D1 and R2 bindings, then record what it used. Without a database
 * or an execution context (unit tests that call the handler directly) it runs the handler unchanged.
 */
export async function meterRequest<E extends MeterEnv>(
  request: Request,
  env: E,
  ctx: Pick<ExecutionContext, "waitUntil"> | undefined,
  handler: (env: E, visitor: Visitor) => Promise<Response>,
  { flushDelayMs = FLUSH_DELAY_MS } = {},
): Promise<Response> {
  const db = env.DB;
  const visitor: Visitor = {};
  if (!db || !ctx || env.USAGE_METER === "off") return handler(env, visitor);

  const started = Date.now();
  const counters = newCounters();
  const metered: E = { ...env, DB: meterD1(db, counters), RENDERS: env.RENDERS && meterR2(env.RENDERS, counters) };
  const path = new URL(request.url).pathname;
  const save = async (status: number, bytes: Promise<number>, ms: number) => {
    const bytesOut = await bytes;
    bufferFor(db).samples.push({
      ...counters,
      at: started,
      method: request.method,
      path: status === 404 || visitor.signedOut ? routeName(path, status, visitor.signedOut) : path,
      route: routeName(path, status, visitor.signedOut),
      userId: visitor.userId ?? "",
      status,
      bytesIn: declaredLength(request.headers) ?? 0,
      bytesOut,
      ms,
    });
    if (flushDelayMs) await new Promise((resolve) => setTimeout(resolve, flushDelayMs));
    await flush(db);
  };

  let response: Response;
  try {
    response = await handler(metered, visitor);
  } catch (err) {
    ctx.waitUntil(save(500, Promise.resolve(0), Date.now() - started));
    throw err;
  }
  const counted = countBody(request.method, response);
  ctx.waitUntil(save(response.status, counted.bytes, Date.now() - started));
  return counted.response;
}
