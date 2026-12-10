import { currentProfile, handleAdminApi, handleAuthApi, handleMeApi, type AuthEnv, type SessionProfile } from "./auth";
import { isDeveloper, isPublicPath, safeNextPath } from "./auth-policy";
import { handleDevApi } from "./dev-analytics";
import { checkIssues } from "./dev-issues";
import { handleFoldersApi } from "./folders";
import { handleModelsApi } from "./models";
import { captureOperationsSnapshot, pushReportingWebhook } from "./operations-report";
import { captureOperationsSnapshot, pushReportingWebhook } from "./operations-report";
import { handleRequestsApi } from "./requests";
import { meterRequest, type Visitor } from "./usage-meter";

interface Env extends AuthEnv {
  /** Optional at runtime: branch preview builds run without the D1 binding. */
  DB?: D1Database;
  RENDERS?: R2Bucket;
  STATIC_ASSETS: Fetcher;
  /** Who may open the developer analytics window (comma separated emails). */
  DEVELOPER_EMAILS?: string;
  /** "off" stops usage metering. */
  USAGE_METER?: string;
  /** Who gets the hourly issue check's emails (comma separated); empty turns them off. */
  ISSUE_ALERT_EMAILS?: string;
  /** The app's address, for links in those emails. */
  APP_ORIGIN?: string;
  /** Optional Apps Script webhook that mirrors hourly snapshots into the reporting Sheet. */
  REPORT_WEBHOOK_URL?: string;
  /** Secret shared with the reporting webhook; set with `wrangler secret put`. */
  REPORT_WEBHOOK_TOKEN?: string;
  /** Optional Apps Script webhook that mirrors hourly snapshots into the reporting Sheet. */
  REPORT_WEBHOOK_URL?: string;
  /** Secret shared with the reporting webhook; set with `wrangler secret put`. */
  REPORT_WEBHOOK_TOKEN?: string;
}

type Profile = SessionProfile;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

async function enableForeignKeys(db: D1Database): Promise<void> {
  await db.prepare("PRAGMA foreign_keys = ON").run();
}

/**
 * The catalog bundled with the static assets (public/api/catalog.json, same data as D1, all
 * materials; the client filters by material). Used when D1 is not bound — Workers Builds branch
 * previews — or a D1 query fails, so the configurator still loads instead of showing nothing.
 */
async function staticCatalog(request: Request, env: Env, url: URL, reason: string): Promise<Response> {
  const assetUrl = new URL("/api/catalog.json", url.origin);
  const res = await env.STATIC_ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET", headers: request.headers }));
  if (!res.ok) {
    return Response.json({ error: `Catalog unavailable (${reason})` }, { status: 503, headers: JSON_HEADERS });
  }
  const data = (await res.json()) as Record<string, unknown>;
  const material = url.searchParams.get("material") ?? (data.material as string) ?? "stainless_steel";
  return Response.json(
    { ...data, material },
    { headers: { ...JSON_HEADERS, "X-Catalog-Source": `static (${reason})` } },
  );
}

/** Trailing-slash paths → index.html (Pages does this automatically; Worker assets do not). */
function assetRequestForPath(request: Request, pathname: string): Request {
  if (!pathname.endsWith("/")) {
    return request;
  }
  const url = new URL(request.url);
  url.pathname = `${pathname}index.html`;
  return new Request(url.toString(), request);
}

function redirect(url: URL, path: string): Response {
  return new Response(null, { status: 302, headers: { Location: `${url.origin}${path}`, "Cache-Control": "no-store" } });
}

function wantsPage(request: Request, pathname: string): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (pathname.endsWith("/") || pathname.endsWith(".html")) return true;
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

function unavailable(message: string): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Core Home</title><body style="font-family:system-ui;padding:48px;max-width:560px;margin:auto"><h1 style="font-size:22px">Sign-in unavailable</h1><p>${message}</p></body>`,  /** Hourly: check issues, save one compact snapshot, and optionally mirror it to Google Sheets. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) return;
    const db = env.DB;
    ctx.waitUntil((async () => {
      try {
        const result = await checkIssues({ ...env, DB: db });
        if (result.emailNote) console.warn(JSON.stringify({ event: "issue_check_note", note: result.emailNote }));
        const snapshot = await captureOperationsSnapshot(db, result.issues);
        if (env.REPORT_WEBHOOK_URL && env.REPORT_WEBHOOK_TOKEN) {
          await pushReportingWebhook(env.REPORT_WEBHOOK_URL, env.REPORT_WEBHOOK_TOKEN, snapshot);
        }
        console.log(JSON.stringify({ event: "operations_snapshot", hour: snapshot.hour, health: snapshot.healthStatus }));
      } catch (error) {
        console.error(JSON.stringify({ event: "hourly_reporting_failed", error: error instanceof Error ? error.message : String(error) }));
      }
    })());
  },t { currentProfile, handleAdminApi, handleAuthApi, handleMeApi, type AuthEnv, type SessionProfile } from "./auth";
import { isDeveloper, isPublicPath, safeNextPath } from "./auth-policy";
import { handleDevApi } from "./dev-analytics";
import { checkIssues } from "./dev-issues";
import { handleFoldersApi } from "./folders";
import { handleModelsApi } from "./models";
import { captureOperationsSnapshot, pushReportingWebhook } from "./operations-report";
import { handleRequestsApi } from "./requests";
import { meterRequest, type Visitor } from "./usage-meter";

interface Env extends AuthEnv {
  /** Optional at runtime: branch preview builds run without the D1 binding. */
  DB?: D1Database;
  RENDERS?: R2Bucket;
  STATIC_ASSETS: Fetcher;
  /** Who may open the developer analytics window (comma separated emails). */
  DEVELOPER_EMAILS?: string;
  /** "off" stops usage metering. */
  USAGE_METER?: string;
  /** Who gets the hourly issue check's emails (comma separated); empty turns them off. */
  ISSUE_ALERT_EMAILS?: string;
  /** The app's address, for links in those emails. */
  APP_ORIGIN?: string;
  /** Optional Apps Script webhook that mirrors hourly snapshots into the reporting Sheet. */
  REPORT_WEBHOOK_URL?: string;
  /** Secret shared with the reporting webhook; set with `wrangler secret put`. */
  REPORT_WEBHOOK_TOKEN?: string;
}

type Profile = SessionProfile;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

async function enableForeignKeys(db: D1Database): Promise<void> {
  await db.prepare("PRAGMA foreign_keys = ON").run();
}

/**
 * The catalog bundled with the static assets (public/api/catalog.json, same data as D1, all
 * materials; the client filters by material). Used when D1 is not bound — Workers Builds branch
 * previews — or a D1 query fails, so the configurator still loads instead of showing nothing.
 */
async function staticCatalog(request: Request, env: Env, url: URL, reason: string): Promise<Response> {
  const assetUrl = new URL("/api/catalog.json", url.origin);
  const res = await env.STATIC_ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET", headers: request.headers }));
  if (!res.ok) {
    return Response.json({ error: `Catalog unavailable (${reason})` }, { status: 503, headers: JSON_HEADERS });
  }
  const data = (await res.json()) as Record<string, unknown>;
  const material = url.searchParams.get("material") ?? (data.material as string) ?? "stainless_steel";
  return Response.json(
    { ...data, material },
    { headers: { ...JSON_HEADERS, "X-Catalog-Source": `static (${reason})` } },
  );
}

/** Trailing-slash paths → index.html (Pages does this automatically; Worker assets do not). */
function assetRequestForPath(request: Request, pathname: string): Request {
  if (!pathname.endsWith("/")) {
    return request;
  }
  const url = new URL(request.url);
  url.pathname = `${pathname}index.html`;
  return new Request(url.toString(), request);
}

function redirect(url: URL, path: string): Response {
  return new Response(null, { status: 302, headers: { Location: `${url.origin}${path}`, "Cache-Control": "no-store" } });
}

function wantsPage(request: Request, pathname: string): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (pathname.endsWith("/") || pathname.endsWith(".html")) return true;
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

function unavailable(message: string): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><title>Core Home</title><body style="font-family:system-ui;padding:48px;max-width:560px;margin:auto"><h1 style="font-size:22px">Sign-in unavailable</h1><p>${message}</p></body>`,
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    return meterRequest(request, env, ctx, (metered, visitor) => respond(request, metered, visitor));
  },

  /** The hourly cron (wrangler.jsonc triggers): check for issues and email the new ones. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) return;
    const db = env.DB;
    ctx.waitUntil(
      checkIssues({ ...env, DB: db }).then(
        (r) => r.emailNote && console.warn(`[issues] ${r.emailNote}`),
        (err) => console.error("[issues] check failed", err),
      ),
    );
  },
};

async function respond(request: Request, env: Env, visitor: Visitor): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "GET" && (path === "/login" || path === "/welcome" || path === "/settings" || path === "/inbox")) {
    return redirect(url, `${path}/${url.search}`);
  }

  // Public: the sign-in page, its scripts and styles, and the auth endpoints.
  if (isPublicPath(path)) {
    if (path.startsWith("/api/")) return handleApi(request, env, url, null);
    if (path.startsWith("/login") && env.DB) {
      // Already signed in? Skip the form.
      const me = await currentProfile(request, env.DB);
      if (me) return redirect(url, safeNextPath(url.searchParams.get("next")));
    }
    return env.STATIC_ASSETS.fetch(assetRequestForPath(request, path));
  }

  if (!env.DB) {
    return wantsPage(request, path)
      ? unavailable("This copy of the Finish Library has no database, so nobody can sign in. Use the production site.")
      : Response.json({ error: "Sign-in unavailable" }, { status: 503, headers: JSON_HEADERS });
  }

  const profile = await currentProfile(request, env.DB);
  visitor.userId = profile?.id;
  visitor.signedOut = !profile;
  if (!profile) {
    if (path.startsWith("/api/")) {
      return Response.json({ error: "Sign in required" }, { status: 401, headers: JSON_HEADERS });
    }
    if (wantsPage(request, path)) {
      const next = path === "/" ? "" : `?next=${encodeURIComponent(path + url.search)}`;
      return redirect(url, `/login/${next}`);
    }
    return new Response("Sign in required", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  profile.is_developer = isDeveloper(profile.email, env.DEVELOPER_EMAILS);

  if (path.startsWith("/api/")) return handleApi(request, env, url, profile);

  // The developer analytics window: to anyone else it doesn't exist.
  if (path === "/dev" || path.startsWith("/dev/")) {
    if (!profile.is_developer) return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
    if (path === "/dev") return redirect(url, `/dev/${url.search}`);
  }

  // First sign-in: set up the profile before anything else.
  if (!profile.full_name && wantsPage(request, path) && !path.startsWith("/welcome")) {
    return redirect(url, `/welcome/?next=${encodeURIComponent(path + url.search)}`);
  }

  // The Studio is home (3D / 2D, finish wheel, snapshots, requests); the Library is the catalog.
  if (request.method === "GET" && (path === "/" || path === "")) {
    return redirect(url, "/studio/");
  }
  // The configurator was folded into the Studio (Dec 2026); old links and bookmarks keep working,
  // with their ?material=&finish=&body=&logo=&graphic=&request=&item=&view= intact.
  if (request.method === "GET" && (path === "/configurator" || path.startsWith("/configurator/"))) {
    return redirect(url, `/studio/${url.search}`);
  }
  if (request.method === "GET" && (path === "/studio" || path === "/studio/index.html")) {
    return redirect(url, `/studio/${url.search}`);
  }
  if (request.method === "GET" && (path === "/library" || path === "/library/")) {
    return redirect(url, `/library.html${url.search}`);
  }

  // The one-product request form was replaced by the render request form.
  if (request.method === "GET" && path === "/request.html") {
    return redirect(url, `/requests/new${url.search}`);
  }

  // Render request pages: the form (new / edit) and the read view (a request, or one item in it).
  const requestPage = !wantsPage(request, path)
    ? null
    : /^\/requests\/(new|[A-Za-z0-9-]+\/edit)\/?$/.test(path)
      ? "/requests/edit.html"
      : /^\/requests\/[A-Za-z0-9-]+(\/items\/[A-Za-z0-9-]+)?\/?$/.test(path)
        ? "/requests/view.html"
        : /^\/requests\/[A-Za-z0-9-]+\/export\/?$/.test(path)
          ? "/requests/export.html"
          : null;
  if (requestPage) {
    const shell = await env.STATIC_ASSETS.fetch(new Request(new URL(requestPage, url.origin), request));
    const out = new Response(shell.body, shell);
    out.headers.set("Cache-Control", "private, no-store");
    return out;
  }

  const res = await env.STATIC_ASSETS.fetch(assetRequestForPath(request, path));
  // Signed-in pages must not be cached by shared caches.
  const out = new Response(res.body, res);
  out.headers.set("Cache-Control", "private, no-store");
  return out;
}

async function handleApi(
  request: Request,
  env: Env,
  url: URL,
  profile: Profile | null,
): Promise<Response> {
  if (url.pathname === "/api/health") {
    return Response.json({ ok: true, service: "render-portal", database: Boolean(env.DB) }, { headers: JSON_HEADERS });
  }
  if (!env.DB) {
    return Response.json(
      { error: "Database not available in this environment" },
      { status: 503, headers: JSON_HEADERS },
    );
  }
  const db = env.DB;
  if (url.pathname.startsWith("/api/auth/")) {
    try {
      return (await handleAuthApi(request, env as Env & { DB: D1Database }, url)) ??
        Response.json({ error: "Not found" }, { status: 404, headers: JSON_HEADERS });
    } catch (err) {
      // Most often: the sign-in tables are missing (run `npm run db:migrate:auth`).
      console.error("[auth] sign-in failed", err);
      return Response.json(
        { error: "Sign-in isn’t available right now. Please try again shortly or contact the Finish Library team." },
        { status: 503, headers: JSON_HEADERS },
      );
    }
  }
  if (!profile) {
    return Response.json({ error: "Sign in required" }, { status: 401, headers: JSON_HEADERS });
  }
  if (url.pathname.startsWith("/api/dev/")) {
    if (!profile.is_developer) return Response.json({ error: "Not found" }, { status: 404, headers: JSON_HEADERS });
    return handleDevApi(request, env as Env & { DB: D1Database }, url);
  }
  if (url.pathname === "/api/me/request-access") {
    return (await handleRequestsApi(request, env as Env & { DB: D1Database }, url, profile)) ??
      Response.json({ error: "Not found" }, { status: 404, headers: JSON_HEADERS });
  }
  if (url.pathname.startsWith("/api/admin/")) {
    return (await handleAdminApi(request, db, url, profile)) ??
      Response.json({ error: "Not found" }, { status: 404, headers: JSON_HEADERS });
  }
  if (url.pathname === "/api/me" || url.pathname.startsWith("/api/me/")) {
    return (await handleMeApi(request, db, url, profile)) ??
      Response.json({ error: "Not found" }, { status: 404, headers: JSON_HEADERS });
  }
  const isCatalog = request.method === "GET" && url.pathname === "/api/catalog";
  if (isCatalog) {
    try {
      return await handleDbApi(request, env as Env & { DB: D1Database }, url, profile);
    } catch (err) {
      console.error("D1 catalog failed, serving static catalog", err);
      return staticCatalog(request, env, url, "database error");
    }
  }
  if (url.pathname === "/api/catalog.json") {
    return env.STATIC_ASSETS.fetch(request);
  }
  return handleDbApi(request, env as Env & { DB: D1Database }, url, profile);
}

async function handleDbApi(
  request: Request,
  env: Env & { DB: D1Database },
  url: URL,
  profile: Profile,
): Promise<Response> {
  await enableForeignKeys(env.DB);

  if (request.method === "GET" && url.pathname === "/api/catalog") {
    const material = url.searchParams.get("material") ?? "stainless_steel";

    const materials = await env.DB.prepare(
      "SELECT id, slug, label, enabled, sort_order AS sortOrder FROM material_types ORDER BY sort_order ASC",
    ).all();

    const graphicApplicationTypes = await env.DB.prepare(
      `SELECT id, template_key AS templateKey, label, ui_label AS uiLabel,
              material_slug AS materialSlug, sort_order AS sortOrder
       FROM graphic_application_types
       WHERE material_slug = ?
       ORDER BY sort_order ASC`,
    )
      .bind(material)
      .all();

    const finishesResult = await env.DB.prepare(
      `SELECT id, slug, material_slug AS materialSlug, name, category,
              durability_score AS durabilityScore, durability_notes AS durabilityNotes,
              price_band AS priceBand, cost_tier AS costTier, finish_process AS finishProcess,
              process_steps AS processSteps, description, hex_color AS hexColor,
              image_url AS imageUrl, extensions
       FROM finishes
       WHERE template_id = 'finish_library_ak' AND material_slug = ?
       ORDER BY name ASC`,
    )
      .bind(material)
      .all();

    const compatResult = await env.DB.prepare(
      `SELECT finish_id, graphic_id FROM finish_graphic_compat WHERE compatible = 1`,
    ).all();

    const compatByFinish = new Map<string, string[]>();
    for (const row of compatResult.results ?? []) {
      const r = row as { finish_id: string; graphic_id: string };
      const list = compatByFinish.get(r.finish_id) ?? [];
      list.push(r.graphic_id);
      compatByFinish.set(r.finish_id, list);
    }

    const finishes = (finishesResult.results ?? []).map((row) => {
      const { extensions, ...f } = row as Record<string, unknown>;
      const id = String(f.id);
      let details: Record<string, unknown> = {};
      if (typeof extensions === "string" && extensions) {
        try {
          details = JSON.parse(extensions) as Record<string, unknown>;
        } catch {
          details = {};
        }
      }
      return {
        ...f,
        ...details,
        compatibleGraphics: compatByFinish.get(id) ?? [],
      };
    });

    return Response.json(
      {
        templateId: "finish_library_ak",
        material,
        materials: materials.results ?? [],
        graphicApplicationTypes: graphicApplicationTypes.results ?? [],
        finishes,
      },
      { headers: JSON_HEADERS },
    );
  }

  if (request.method === "GET" && url.pathname === "/api/finishes") {
    const category = url.searchParams.get("category");
    const q = url.searchParams.get("q");
    const material = url.searchParams.get("material");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 0, 0), 200);

    let query = "SELECT * FROM finishes";
    const binds: string[] = [];
    const clauses: string[] = [];

    if (category) {
      clauses.push("category = ?");
      binds.push(category);
    }
    if (q) {
      clauses.push("(name LIKE ? OR description LIKE ? OR category LIKE ?)");
      binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (material) {
      clauses.push("material_slug = ?");
      binds.push(material);
    }
    if (clauses.length) query += ` WHERE ${clauses.join(" AND ")}`;
    query += " ORDER BY name ASC";
    if (limit) query += ` LIMIT ${limit}`;

    const stmt = env.DB.prepare(query);
    const result = await (binds.length ? stmt.bind(...binds) : stmt).all();
    return Response.json({ finishes: result.results ?? [] }, { headers: JSON_HEADERS });
  }

  const requestsResponse = await handleRequestsApi(request, env, url, profile);
  if (requestsResponse) return requestsResponse;

  const foldersResponse = await handleFoldersApi(request, env, url, profile);
  if (foldersResponse) return foldersResponse;

  const modelsResponse = await handleModelsApi(request, env, url, profile);
  if (modelsResponse) return modelsResponse;

  // Retired: it didn't check the request or the uploader's access. Files, delivered renders
  // included, go through POST /api/requests/:id/assets.
  if (url.pathname === "/api/renders/upload") {
    return Response.json(
      { error: "This upload route has moved to POST /api/requests/:id/assets with kind=delivered_render" },
      { status: 410, headers: JSON_HEADERS },
    );
  }

  return new Response("Not Found", { status: 404 });
}
