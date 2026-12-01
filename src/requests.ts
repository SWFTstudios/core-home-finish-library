import { DEPARTMENTS } from "./auth-policy.ts";
import type { SessionProfile } from "./auth.ts";
import {
  BUILT_IN_ACCESS,
  atLeast,
  canManageAccess,
  cleanAccessMap,
  resolveRequestAccess,
  type AccessLevel,
  type AccessMap,
} from "./request-access.ts";
import {
  HEADER_FIELDS,
  cleanFields,
  cleanPackagingBrief,
  parsePackagingBrief,
  validateForSubmit,
  type Row,
} from "./render-request-schema.ts";
import { serveHeaders, typeForMime } from "./request-files.ts";
import { displayStatus, roleFor } from "./request-status.ts";
import { cleanPeople, diffPeople, type Person } from "./request-people.ts";
import { createNotifier, type NotifyEnv } from "./notify.ts";
import { isTrackedWrite, tracksChanges } from "./request-changes.ts";
import { MAX_UPDATE_NOTE, describeNow, loadChanges, recordChanges, sendUpdate } from "./request-updates.ts";
import { DEFAULT_ALLOWED_DOMAIN } from "./auth-policy.ts";
import {
  handleRequestChildren,
  loadRequestTree,
  syncRequestStatus,
  loadSubmitInput,
  paletteStatements,
  touchRequest,
} from "./request-items.ts";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const MAX_FINISHES = 20;
const MAX_COMMENT = 2000;

type Selection = { finish_id: string; zone: string; notes?: string };

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: JSON_HEADERS });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

function accessMapFromRows(rows: { department: string; level: AccessLevel }[]): AccessMap {
  const map: AccessMap = {};
  for (const row of rows) map[row.department] = row.level;
  return map;
}

async function loadAccess(db: D1Database, requestId: string): Promise<AccessMap> {
  const { results } = await db
    .prepare("SELECT department, level FROM request_access WHERE request_id = ?")
    .bind(requestId)
    .all<{ department: string; level: AccessLevel }>();
  return accessMapFromRows(results ?? []);
}

/**
 * Requests the person can see: ones they prepared, ones their department has access to, ones
 * sent to them by name, or (Admin) everything; other people's drafts are left out. `access` is the
 * higher of the department's level and their own; `mine` marks requests they prepared.
 */
async function listRequests(db: D1Database, profile: SessionProfile, status: string | null = null): Promise<Record<string, unknown>[]> {
  const isAdmin = profile.team === "Admin" ? 1 : 0;
  let query = `SELECT * FROM (
      SELECT r.id, r.title, r.product_type, r.status, r.deadline, r.created_at, r.updated_at,
             r.requested_by, r.account, r.meeting_date, r.round,
             r.archived_at,
             (SELECT COUNT(*) FROM request_items i WHERE i.request_id = r.id) AS item_count,
             (SELECT COUNT(*) FROM request_items i WHERE i.request_id = r.id AND i.status = 'Approved') AS approved_count,
             (SELECT COUNT(*) FROM request_items i WHERE i.request_id = r.id AND i.status = 'Ready for Review') AS ready_count,
             (SELECT COUNT(*) FROM request_items i WHERE i.request_id = r.id AND i.status = 'Needs Info')
               + (SELECT COUNT(*) FROM request_comments c
                  WHERE c.request_id = r.id AND c.needs_info = 1 AND c.resolved_at IS NULL) AS needs_info_count,
             CASE WHEN r.requested_by = ?1 OR ?2 = 1 THEN 'edit'
                  ELSE (SELECT a.level FROM request_access a
                        WHERE a.request_id = r.id AND a.department = ?3) END AS dept_access,
             (SELECT pp.level FROM request_people pp WHERE pp.request_id = r.id AND pp.email = ?4) AS person_access
      FROM render_requests r
    ) WHERE (dept_access IS NOT NULL OR person_access IS NOT NULL)
      AND (status <> 'Draft' OR requested_by = ?1 OR ?2 = 1)`;
  const binds: (string | number | null)[] = [profile.id, isAdmin, profile.department ?? null, profile.email];
  if (status) {
    query += " AND status = ?5";
    binds.push(status);
  }
  query += " ORDER BY updated_at DESC";
  const { results } = await db.prepare(query).bind(...binds).all<Record<string, unknown>>();
  const rank: Record<string, number> = { view: 1, comment: 2, edit: 3 };
  return (results ?? []).map(({ dept_access, person_access, ...r }) => {
    const a = dept_access as string | null;
    const b = person_access as string | null;
    return { ...r, access: !a ? b : !b ? a : rank[a] >= rank[b] ? a : b, sent_to_me: !!b, mine: r.requested_by === profile.id };
  });
}

/** The level someone was given by name (by their email), if any. */
async function loadPersonLevel(db: D1Database, requestId: string, email: string): Promise<AccessLevel | null> {
  const row = await db
    .prepare("SELECT level FROM request_people WHERE request_id = ? AND email = ?")
    .bind(requestId, email.toLowerCase())
    .first<{ level: AccessLevel }>();
  return row?.level ?? null;
}

/** Everyone the request was sent to by name, with their name when they have signed in. */
async function loadPeople(db: D1Database, requestId: string): Promise<(Person & { full_name: string | null; department: string | null; has_signed_in: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT pp.email, pp.level, p.full_name, p.department, (p.last_sign_in_at IS NOT NULL) AS has_signed_in
       FROM request_people pp LEFT JOIN profiles p ON p.email = pp.email
       WHERE pp.request_id = ? ORDER BY p.full_name IS NULL, p.full_name, pp.email`,
    )
    .bind(requestId)
    .all<Person & { full_name: string | null; department: string | null; has_signed_in: number }>();
  return results ?? [];
}

/** The preparer's saved defaults, or the built-in ones until they save their own. */
async function loadDefaults(
  db: D1Database,
  profileId: string,
): Promise<{ access: AccessMap; saved: boolean }> {
  const marker = await db
    .prepare("SELECT request_access_set_at AS at FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ at: string | null }>();
  if (!marker?.at) return { access: { ...BUILT_IN_ACCESS }, saved: false };
  const { results } = await db
    .prepare("SELECT department, level FROM profile_request_access_defaults WHERE profile_id = ?")
    .bind(profileId)
    .all<{ department: string; level: AccessLevel }>();
  return { access: accessMapFromRows(results ?? []), saved: true };
}

function accessInserts(db: D1Database, requestId: string, access: AccessMap): D1PreparedStatement[] {
  return Object.entries(access).map(([department, level]) =>
    db
      .prepare("INSERT INTO request_access (request_id, department, level) VALUES (?, ?, ?)")
      .bind(requestId, department, level),
  );
}

function cleanSelections(input: unknown): Selection[] | null {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_FINISHES) return null;
  const ok = input.every(
    (s) => s && typeof s.finish_id === "string" && s.finish_id && typeof s.zone === "string" && s.zone,
  );
  return ok ? (input as Selection[]) : null;
}

function selectionInserts(db: D1Database, requestId: string, selections: Selection[]): D1PreparedStatement[] {
  return selections.map((s) =>
    db
      .prepare("INSERT INTO request_finishes (id, request_id, finish_id, zone, notes) VALUES (?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), requestId, s.finish_id, s.zone, s.notes ?? null),
  );
}

/** Run a batch; an unknown finish id becomes a 400 and nothing is saved. */
async function runBatch(db: D1Database, statements: D1PreparedStatement[]): Promise<Response | null> {
  try {
    await db.batch(statements);
    return null;
  } catch (err) {
    if (String(err).includes("FOREIGN KEY")) {
      return json({ error: "One of the selected finishes does not exist" }, 400);
    }
    throw err;
  }
}

interface RequestRow {
  id: string;
  title: string;
  product_type: string | null;
  requested_by: string | null;
  status: string;
  notes: string | null;
  deadline: string | null;
  material_slug: string | null;
  graphic_id: string | null;
  packaging_brief: string | null;
  submitted_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Request, finish-selection, comment and access routes. Returns null for paths it does not own.
 * A request the viewer cannot see answers 404, so its existence is not revealed.
 */
export async function handleRequestsApi(
  request: Request,
  env: NotifyEnv & { RENDERS?: R2Bucket; ALLOWED_EMAIL_DOMAIN?: string },
  url: URL,
  profile: SessionProfile,
): Promise<Response | null> {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;
  const notify = createNotifier(env, url.origin, profile);

  // ---- The signed-in person's notifications ----
  if (path === "/api/notifications" && method === "GET") {
    if (url.searchParams.get("count") === "1") {
      const unread = await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND read_at IS NULL").bind(profile.email).first<{ n: number }>();
      return json({ unread: unread?.n ?? 0 });
    }
    const { results } = await db
      .prepare(
        `SELECT n.id, n.kind, n.request_id, n.item_id, n.note, n.read_at, n.created_at,
                r.title AS request_title, i.name AS item_name, p.full_name AS actor_name
         FROM notifications n
         LEFT JOIN render_requests r ON r.id = n.request_id
         LEFT JOIN request_items i ON i.id = n.item_id
         LEFT JOIN profiles p ON p.id = n.actor_id
         WHERE n.email = ? ORDER BY n.created_at DESC LIMIT 50`,
      )
      .bind(profile.email)
      .all();
    const unread = await db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND read_at IS NULL").bind(profile.email).first<{ n: number }>();
    return json({ notifications: results ?? [], unread: unread?.n ?? 0 });
  }
  if (path === "/api/notifications/read" && method === "POST") {
    const body = await readBody(request);
    const ids = Array.isArray(body?.ids) ? (body.ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 200) : null;
    const now = new Date().toISOString();
    if (ids?.length) {
      await db.batch(ids.map((id) => db.prepare("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND email = ?").bind(now, id, profile.email)));
    } else if (body?.all === true) {
      await db.prepare("UPDATE notifications SET read_at = ? WHERE email = ? AND read_at IS NULL").bind(now, profile.email).run();
    } else {
      return json({ error: "Send ids or all: true" }, 400);
    }
    return json({ ok: true });
  }

  // ---- People directory, for choosing who gets a request ----
  if (path === "/api/people" && method === "GET") {
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 80);
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const { results } = await db
      .prepare(
        `SELECT id, full_name, email, department, (last_sign_in_at IS NOT NULL) AS has_signed_in
         FROM profiles
         WHERE lower(email) LIKE ?1 OR lower(COALESCE(full_name, '')) LIKE ?1
         ORDER BY full_name IS NULL, full_name, email LIMIT 20`,
      )
      .bind(like)
      .all();
    return json({ people: results ?? [] });
  }

  // ---- The preparer's saved defaults (settings page) ----
  if (path === "/api/me/request-access") {
    if (method === "GET") {
      const { access, saved } = await loadDefaults(db, profile.id);
      return json({ access, saved, departments: DEPARTMENTS });
    }
    if (method === "PUT") {
      const body = await readBody(request);
      const { value, errors } = cleanAccessMap(body?.access, DEPARTMENTS);
      if (errors.length) return json({ error: errors.join(". ") }, 400);
      await db.batch([
        db.prepare("DELETE FROM profile_request_access_defaults WHERE profile_id = ?").bind(profile.id),
        ...Object.entries(value).map(([department, level]) =>
          db
            .prepare("INSERT INTO profile_request_access_defaults (profile_id, department, level) VALUES (?, ?, ?)")
            .bind(profile.id, department, level),
        ),
        db
          .prepare("UPDATE profiles SET request_access_set_at = ?, updated_at = ? WHERE id = ?")
          .bind(new Date().toISOString(), new Date().toISOString(), profile.id),
      ]);
      return json({ access: value, saved: true });
    }
    return json({ error: "Method not allowed" }, 405);
  }

  // ---- Collection ----
  if (path === "/api/requests" && method === "GET") {
    return json({ requests: await listRequests(db, profile, url.searchParams.get("status")) });
  }

  // ---- The signed-in person's inbox: what's theirs, what waits on them, and when ----
  if (path === "/api/inbox" && method === "GET") {
    const requests = (await listRequests(db, profile)).filter((r) => !r.archived_at);
    const visible = new Set(requests.map((r) => r.id as string));
    const [assigned, questions, waiting, notifications, unread] = await Promise.all([
      db
        .prepare(
          `SELECT i.id, i.name, i.option_label, i.status, i.request_id, i.updated_at,
                  r.title AS request_title, r.deadline
           FROM request_items i JOIN render_requests r ON r.id = i.request_id
           WHERE i.assignee_id = ? AND r.archived_at IS NULL AND i.status <> 'Approved'
           ORDER BY r.deadline IS NULL, r.deadline, i.sort`,
        )
        .bind(profile.id)
        .all<Record<string, unknown>>(),
      // Open questions on requests this person prepared.
      db
        .prepare(
          `SELECT c.id, c.body, c.item_id, c.request_id, c.created_at,
                  r.title AS request_title, r.deadline, i.name AS item_name, p.full_name AS author_name
           FROM request_comments c
           JOIN render_requests r ON r.id = c.request_id
           LEFT JOIN request_items i ON i.id = c.item_id
           LEFT JOIN profiles p ON p.id = c.author_id
           WHERE r.requested_by = ? AND r.archived_at IS NULL AND c.needs_info = 1 AND c.resolved_at IS NULL
           ORDER BY c.created_at`,
        )
        .bind(profile.id)
        .all<Record<string, unknown>>(),
      // Items on this person's requests marked Needs Info, or ready for them to review.
      db
        .prepare(
          `SELECT i.id, i.name, i.option_label, i.status, i.request_id, r.title AS request_title, r.deadline
           FROM request_items i JOIN render_requests r ON r.id = i.request_id
           WHERE r.requested_by = ? AND r.archived_at IS NULL AND i.status IN ('Needs Info', 'Ready for Review')
           ORDER BY r.deadline IS NULL, r.deadline, i.sort`,
        )
        .bind(profile.id)
        .all<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT n.id, n.kind, n.request_id, n.item_id, n.note, n.read_at, n.created_at,
                  r.title AS request_title, i.name AS item_name, p.full_name AS actor_name
           FROM notifications n
           LEFT JOIN render_requests r ON r.id = n.request_id
           LEFT JOIN request_items i ON i.id = n.item_id
           LEFT JOIN profiles p ON p.id = n.actor_id
           WHERE n.email = ? ORDER BY n.created_at DESC LIMIT 30`,
        )
        .bind(profile.email)
        .all<Record<string, unknown>>(),
      db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE email = ? AND read_at IS NULL").bind(profile.email).first<{ n: number }>(),
    ]);
    // Only what the person can open now (access can change after a notification was sent).
    const mine = <T extends Record<string, unknown>>(rows: T[] | undefined) => (rows ?? []).filter((r) => visible.has(r.request_id as string));
    return json({
      requests,
      assigned: mine(assigned.results),
      questions: mine(questions.results),
      waiting: mine(waiting.results),
      notifications: (notifications.results ?? []).map((n) => ({ ...n, can_open: visible.has(n.request_id as string) })),
      unread: unread?.n ?? 0,
    });
  }

  if (path === "/api/requests" && method === "POST") {
    const body = await readBody(request);
    if (!body) return json({ error: "Send a JSON body" }, 400);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return json({ error: "title is required" }, 400);

    // A request starts as a draft; submitting is a PATCH, which checks the request is complete.
    const status = (body.status as string | undefined) ?? "Draft";
    if (status !== "Draft") {
      return json({ error: "Create the request as a draft, then submit it" }, 400);
    }
    const header = cleanFields(
      Object.fromEntries(Object.entries(body).filter(([k]) => k in HEADER_FIELDS && k !== "status")),
      HEADER_FIELDS,
    );
    const brief = cleanPackagingBrief(body.packaging_brief);
    const errors = [...header.errors, ...brief.errors];
    if (errors.length) return json({ error: errors.join(". ") }, 400);
    const selections = cleanSelections(body.finishes);
    if (!selections) {
      return json({ error: `finishes need a finish_id and zone each (max ${MAX_FINISHES})` }, 400);
    }
    const material = typeof body.material_slug === "string" ? body.material_slug.trim() || null : null;
    const graphic = typeof body.graphic_id === "string" ? body.graphic_id.trim() || null : null;

    let access: AccessMap;
    if (body.access === undefined) {
      access = (await loadDefaults(db, profile.id)).access;
    } else {
      const cleaned = cleanAccessMap(body.access, DEPARTMENTS);
      if (cleaned.errors.length) return json({ error: cleaned.errors.join(". ") }, 400);
      access = cleaned.value;
    }

    const requestId = crypto.randomUUID();
    const row: Row = {
      ...header.value,
      id: requestId,
      title,
      requested_by: profile.id,
      status,
      material_slug: material,
      graphic_id: graphic,
      packaging_brief: brief.value,
    };
    const cols = Object.keys(row);
    // Finishes picked by zone (body, logo) become the first item, like the backfill.
    const zone = (z: string) => selections.find((s) => s.zone === z)?.finish_id ?? null;
    const legacyItem = selections.length
      ? [
          db
            .prepare(
              `INSERT INTO request_items (id, request_id, sort, name, category, material_slug, finish_id,
                 logo_finish_id, graphic_id, arrangement)
               VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, 'single')`,
            )
            .bind(
              crypto.randomUUID(),
              requestId,
              (header.value.product_type as string | null) ?? title,
              (header.value.product_type as string | null) ?? null,
              material,
              zone("body") ?? selections.find((s) => s.zone !== "logo")?.finish_id ?? null,
              zone("logo"),
              graphic,
            ),
        ]
      : [];
    const failed = await runBatch(db, [
      db
        .prepare(`INSERT INTO render_requests (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
        .bind(...cols.map((c) => row[c])),
      ...accessInserts(db, requestId, access),
      ...selectionInserts(db, requestId, selections),
      ...legacyItem,
    ]);
    if (failed) return failed;
    return json({ id: requestId, status, access }, 201);
  }

  // ---- A stored file, after the same access check as its request ----
  const asset = path.match(/^\/api\/assets\/([A-Za-z0-9-]+)$/);
  if (asset) {
    if (method !== "GET" && method !== "HEAD") return json({ error: "Method not allowed" }, 405);
    return serveAsset(request, env, url, profile, asset[1]);
  }

  // ---- One request ----
  const match = path.match(/^\/api\/requests\/([A-Za-z0-9-]+)(?:\/(.+))?$/);
  if (!match) return null;
  const [, requestId, sub] = match;

  const row = await db
    .prepare(
      `SELECT r.*, p.full_name AS requested_by_name, m.label AS material_label, g.ui_label AS graphic_label
       FROM render_requests r
       LEFT JOIN profiles p ON p.id = r.requested_by
       LEFT JOIN material_types m ON m.slug = r.material_slug
       LEFT JOIN graphic_application_types g ON g.id = r.graphic_id
       WHERE r.id = ?`,
    )
    .bind(requestId)
    .first<RequestRow>();
  const access = row ? await loadAccess(db, requestId) : {};
  const personLevel = row ? await loadPersonLevel(db, requestId, profile.email) : null;
  // Drafts are private to their preparer until submitted.
  const level = row ? resolveRequestAccess(profile, row.requested_by, row.status, access, personLevel) : null;
  if (!row || !level) return json({ error: "Request not found" }, 404);

  // Once sent, edits are recorded (before and after) so an update can tell everyone what changed.
  const tracked = tracksChanges(row.status) && atLeast(level, "edit") && isTrackedWrite(method, sub);
  const record = async (before: Awaited<ReturnType<typeof describeNow>>) => {
    const after = before ? await describeNow(db, requestId) : null;
    if (before && after) await recordChanges(db, requestId, profile.id, before, after);
  };

  if (!sub && method === "GET") {
    const [finishes, comments, tree] = await Promise.all([
      db
        .prepare(
          `SELECT rf.id, rf.finish_id, rf.zone, rf.notes, f.name AS finish_name, f.category,
                  f.slug AS finish_slug, f.image_url, f.hex_color, f.material_slug
           FROM request_finishes rf LEFT JOIN finishes f ON f.id = rf.finish_id
           WHERE rf.request_id = ? ORDER BY rf.zone`,
        )
        .bind(requestId)
        .all(),
      db
        .prepare(
          `SELECT c.id, c.body, c.created_at, c.item_id, c.needs_info, c.resolved_at, c.author_id,
                  p.full_name AS author_name, p.department AS author_department
           FROM request_comments c LEFT JOIN profiles p ON p.id = c.author_id
           WHERE c.request_id = ? ORDER BY c.created_at ASC`,
        )
        .bind(requestId)
        .all(),
      loadRequestTree(db, requestId),
    ]);
    const manage = canManageAccess(profile, row.requested_by);
    const itemStatuses = (tree.items as { status: string | null }[]).map((i) => i.status);
    return json({
      request: {
        ...row,
        packaging_brief: parsePackagingBrief(row.packaging_brief),
        display_status: displayStatus(row.status, itemStatuses, row.archived_at),
      },
      palette: tree.palette,
      items: tree.items,
      assets: tree.assets,
      followups: tree.followups,
      // The one-product selection from before v2; kept as history.
      finishes: finishes.results ?? [],
      comments: comments.results ?? [],
      my_access: level,
      my_role: roleFor(profile, row.requested_by, level),
      people: await loadPeople(db, requestId),
      can_manage_access: manage,
      // Who else can see it is the preparer's business; collaborators only see their own level.
      access: manage ? access : undefined,
    });
  }

  // What submitting would still need, without submitting (the form's review step).
  if (sub === "check" && method === "GET") {
    if (!atLeast(level, "edit")) return json({ error: "You can view this request but not edit it" }, 403);
    return json({ problems: validateForSubmit(await loadSubmitInput(db, row as unknown as Record<string, unknown>)) });
  }

  if (!sub && method === "PATCH") {
    if (!atLeast(level, "edit")) return json({ error: "You can view this request but not edit it" }, 403);
    const body = await readBody(request);
    if (!body) return json({ error: "Send a JSON body" }, 400);

    const header = cleanFields(body, HEADER_FIELDS, ["finishes", "packaging_brief", "palette", "archived"]);
    if (header.errors.length) return json({ error: header.errors.join(". ") }, 400);
    const sets: Row = { ...header.value };
    if ("title" in sets && !sets.title) return json({ error: "title cannot be empty" }, 400);
    if ("packaging_brief" in body) {
      const brief = cleanPackagingBrief(body.packaging_brief);
      if (brief.errors.length) return json({ error: brief.errors.join(". ") }, 400);
      sets.packaging_brief = brief.value;
    }
    let selections: Selection[] | undefined;
    if ("finishes" in body) {
      const cleaned = cleanSelections(body.finishes);
      if (!cleaned) return json({ error: `finishes need a finish_id and zone each (max ${MAX_FINISHES})` }, 400);
      selections = cleaned;
    }
    let palette: { statements: D1PreparedStatement[]; count: number } | undefined;
    if ("palette" in body) {
      const result = await paletteStatements(db, requestId, body.palette);
      if ("error" in result) return json({ error: result.error }, 400);
      palette = result;
    }
    if ("archived" in body) {
      if (typeof body.archived !== "boolean") return json({ error: "archived must be true or false" }, 400);
      if (!canManageAccess(profile, row.requested_by)) {
        return json({ error: "Only the person who prepared this request can archive it" }, 403);
      }
      sets.archived_at = body.archived ? row.archived_at ?? new Date().toISOString() : null;
    }
    if (!Object.keys(sets).length && !selections && !palette) return json({ error: "Nothing to update" }, 400);

    // Once submitted, the status follows the items; people only submit or take a request back.
    if ("status" in sets && sets.status !== row.status && sets.status !== "Draft" && sets.status !== "Submitted") {
      return json({ error: "The request's status follows its items; change the items instead" }, 400);
    }
    if (sets.status === "Submitted" && row.status !== "Draft" && row.status !== "Submitted") {
      return json({ error: "This request is already with the render team" }, 400);
    }
    const nextStatus = (sets.status as string | undefined) ?? row.status;
    if (nextStatus === "Draft" && row.status !== "Draft" && !canManageAccess(profile, row.requested_by)) {
      return json({ error: "Only the person who prepared this request can move it back to a draft" }, 403);
    }
    // A draft leaves Draft only by being submitted, which checks the request as it will be after
    // this change.
    if (row.status === "Draft" && nextStatus !== "Draft" && nextStatus !== "Submitted") {
      return json({ error: "Submit the draft first" }, 400);
    }
    if (nextStatus === "Submitted" && row.status === "Draft") {
      const merged = { ...row, ...sets } as unknown as Record<string, unknown>;
      const problems = validateForSubmit(await loadSubmitInput(db, merged, palette?.count));
      if (problems.length) {
        return json({ error: "This request isn't ready to submit yet", problems }, 422);
      }
      if (!row.submitted_at) sets.submitted_at = new Date().toISOString();
    }

    const before = tracked ? await describeNow(db, requestId) : null;
    const cols = Object.keys(sets);
    const failed = await runBatch(db, [
      ...(cols.length
        ? [
            db
              .prepare(`UPDATE render_requests SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`)
              .bind(...cols.map((c) => sets[c]), requestId),
          ]
        : []),
      ...(palette?.statements ?? []),
      ...(selections ? [db.prepare("DELETE FROM request_finishes WHERE request_id = ?").bind(requestId)] : []),
      ...(selections ? selectionInserts(db, requestId, selections) : []),
      touchRequest(db, requestId),
    ]);
    if (failed) return failed;
    await record(before);
    const status = nextStatus === "Submitted" ? await syncRequestStatus(db, requestId) : nextStatus;
    if (nextStatus === "Submitted" && row.status === "Draft") {
      const people = await loadPeople(db, requestId);
      await notify(people.map((p) => ({ kind: "sent", email: p.email, requestId })));
    }
    return json({ ok: true, status, palette: palette ? (await loadRequestTree(db, requestId)).palette : undefined });
  }

  if (sub === "comments" && method === "POST") {
    if (!atLeast(level, "comment")) return json({ error: "You can view this request but not comment on it" }, 403);
    const body = await readBody(request);
    const text = typeof body?.body === "string" ? body.body.trim() : "";
    if (!text) return json({ error: "Write a comment first" }, 400);
    if (text.length > MAX_COMMENT) return json({ error: `Comments are limited to ${MAX_COMMENT} characters` }, 400);
    const itemId = typeof body?.item_id === "string" && body.item_id ? body.item_id : null;
    if (itemId) {
      const owned = await db.prepare("SELECT id FROM request_items WHERE id = ? AND request_id = ?").bind(itemId, requestId).first();
      if (!owned) return json({ error: "item_id must be an item in this request" }, 400);
    }
    if (body?.needs_info !== undefined && typeof body.needs_info !== "boolean") {
      return json({ error: "needs_info must be true or false" }, 400);
    }
    const id = crypto.randomUUID();
    await db.batch([
      db
        .prepare("INSERT INTO request_comments (id, request_id, author_id, body, item_id, needs_info) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, requestId, profile.id, text, itemId, body?.needs_info ? 1 : 0),
      touchRequest(db, requestId),
    ]);
    if (body?.needs_info && row.requested_by) {
      const preparer = await db.prepare("SELECT email FROM profiles WHERE id = ?").bind(row.requested_by).first<{ email: string }>();
      if (preparer) await notify([{ kind: "needs_info", email: preparer.email, requestId, itemId, note: text.slice(0, 300) }]);
    }
    return json({ id }, 201);
  }

  // Mark a question answered (or open it again).
  const commentMatch = sub?.match(/^comments\/([A-Za-z0-9-]+)$/);
  if (commentMatch && method === "PATCH") {
    if (!atLeast(level, "comment")) return json({ error: "You can view this request but not comment on it" }, 403);
    const body = await readBody(request);
    if (typeof body?.resolved !== "boolean") return json({ error: "resolved must be true or false" }, 400);
    const res = await db
      .prepare("UPDATE request_comments SET resolved_at = ? WHERE id = ? AND request_id = ?")
      .bind(body.resolved ? new Date().toISOString() : null, commentMatch[1], requestId)
      .run();
    if (!res.meta.changes) return json({ error: "Comment not found" }, 404);
    await touchRequest(db, requestId).run();
    return json({ ok: true });
  }

  // ---- Who the request is sent to, by name ----
  if (sub === "people") {
    if (method === "GET") return json({ people: await loadPeople(db, requestId) });
    if (method !== "PUT") return json({ error: "Method not allowed" }, 405);
    if (!canManageAccess(profile, row.requested_by)) {
      return json({ error: "Only the person who prepared this request can choose who gets it" }, 403);
    }
    const body = await readBody(request);
    const domain = (env.ALLOWED_EMAIL_DOMAIN || DEFAULT_ALLOWED_DOMAIN).trim().toLowerCase();
    const { value, errors } = cleanPeople(body?.people, domain);
    if (errors.length) return json({ error: errors.join(". ") }, 400);
    const before = await loadPeople(db, requestId);
    const { added } = diffPeople(before, value);
    await db.batch([
      db.prepare("DELETE FROM request_people WHERE request_id = ?").bind(requestId),
      ...value.map((p) =>
        db
          .prepare("INSERT INTO request_people (request_id, email, level, added_by) VALUES (?, ?, ?, ?)")
          .bind(requestId, p.email, p.level, profile.id),
      ),
      touchRequest(db, requestId),
    ]);
    // A draft tells nobody yet; everyone hears when it's submitted.
    if (row.status !== "Draft") await notify(added.map((p) => ({ kind: "added", email: p.email, requestId })));
    return json({ people: await loadPeople(db, requestId) });
  }

  if (sub === "access" && method === "PUT") {
    if (!canManageAccess(profile, row.requested_by)) {
      return json({ error: "Only the person who prepared this request can change who has access" }, 403);
    }
    const body = await readBody(request);
    const { value, errors } = cleanAccessMap(body?.access, DEPARTMENTS);
    if (errors.length) return json({ error: errors.join(". ") }, 400);
    await db.batch([
      db.prepare("DELETE FROM request_access WHERE request_id = ?").bind(requestId),
      ...accessInserts(db, requestId, value),
    ]);
    return json({ access: value });
  }

  // ---- What changed since sending, and the updates that told everyone ----
  if (sub === "changes" && method === "GET") {
    return json(await loadChanges(db, requestId, { pending: atLeast(level, "edit"), email: profile.email }));
  }

  if (sub === "updates" && method === "POST") {
    if (!atLeast(level, "edit")) return json({ error: "You can view this request but not edit it" }, 403);
    if (!tracksChanges(row.status)) return json({ error: "Submit the draft first; everyone hears about it then" }, 400);
    const body = await readBody(request);
    const note = typeof body?.note === "string" ? body.note.trim() : "";
    if (note.length > MAX_UPDATE_NOTE) return json({ error: `Notes are limited to ${MAX_UPDATE_NOTE} characters` }, 400);
    const result = await sendUpdate(db, requestId, profile, note || null, notify);
    if ("error" in result) return json({ error: result.error }, result.status);
    await touchRequest(db, requestId).run();
    return json(result, 201);
  }

  if (sub && sub !== "comments" && sub !== "access" && sub !== "check" && sub !== "people" && sub !== "changes" && sub !== "updates" && !commentMatch) {
    const before = tracked ? await describeNow(db, requestId) : null;
    const child = await handleRequestChildren(request, db, {
      requestId,
      sub,
      level,
      profileId: profile.id,
      bucket: env.RENDERS,
      role: roleFor(profile, row.requested_by, level),
      isAdmin: profile.team === "Admin",
      requestedBy: row.requested_by,
      access,
      notify,
    });
    if (child?.ok) await record(before);
    if (child) return child;
    return json({ error: "Not found" }, 404);
  }

  return json({ error: "Method not allowed" }, 405);
}

/**
 * GET /api/assets/:id (?size=thumb for the thumbnail). Anyone who can view the request can open its
 * files; everyone else gets 404, as for the request itself.
 */
async function serveAsset(
  request: Request,
  env: { DB: D1Database; RENDERS?: R2Bucket },
  url: URL,
  profile: SessionProfile,
  assetId: string,
): Promise<Response> {
  const notFound = () => json({ error: "File not found" }, 404);
  const row = await env.DB
    .prepare(
      `SELECT a.r2_key, a.thumb_key, a.filename, a.mime, a.request_id, r.requested_by, r.status
       FROM request_assets a JOIN render_requests r ON r.id = a.request_id WHERE a.id = ?`,
    )
    .bind(assetId)
    .first<{
      r2_key: string | null;
      thumb_key: string | null;
      filename: string | null;
      mime: string | null;
      request_id: string;
      requested_by: string | null;
      status: string;
    }>();
  if (!row) return notFound();
  const level = resolveRequestAccess(
    profile,
    row.requested_by,
    row.status,
    await loadAccess(env.DB, row.request_id),
    await loadPersonLevel(env.DB, row.request_id, profile.email),
  );
  if (!level) return notFound();

  const thumb = url.searchParams.get("size") === "thumb";
  const key = thumb ? row.thumb_key : row.r2_key;
  if (!key || !env.RENDERS) return notFound();
  const object = await env.RENDERS.get(key);
  if (!object) return notFound();

  const filename = row.filename ?? "file";
  // Thumbnails are always images; the full file is served as the type recorded when it was checked.
  const type = thumb ? typeForMime(object.httpMetadata?.contentType ?? null, filename) : typeForMime(row.mime, filename);
  const headers = serveHeaders(type, filename, object.httpEtag);
  if (request.headers.get("If-None-Match") === object.httpEtag) {
    return new Response(null, { status: 304, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(request.method === "HEAD" ? null : object.body, { headers });
}
