/**
 * Render request v2 routes under /api/requests/:id/… for items, colorways, files and follow-ups,
 * plus the loaders the request detail and submit check use. handleRequestsApi resolves the request
 * and the viewer's access first, so every route here only checks the level it needs.
 * Spec: docs/15-render-request-v2.md.
 */
import { atLeast, resolveAccess, type AccessLevel, type AccessMap } from "./request-access.ts";
import { assigneeChange, itemStatusChange, rollUpStatus, type Role } from "./request-status.ts";
import type { Notifier } from "./notify.ts";
import {
  MAX_FILE_BYTES,
  MAX_THUMB_BYTES,
  cleanDimension,
  detectFileType,
  safeFilename,
  storageKeys,
  type FileType,
} from "./request-files.ts";
import {
  ASSET_KINDS,
  FOLLOWUP_FIELDS,
  ITEM_IMAGE_KINDS,
  LIMITS,
  PALETTE_FIELDS,
  assembleItems,
  cleanFields,
  cleanItem,
  cleanList,
  cleanReorder,
  cleanSnapshotMeta,
  cleanVariant,
  copyName,
  expandPaletteVariants,
  planOption,
  type PaletteEntry,
  type Row,
  type SubmitRequest,
} from "./render-request-schema.ts";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: JSON_HEADERS });
}

export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

const newId = () => crypto.randomUUID();

/** INSERT from a cleaned row; column names only ever come from the field specs. */
function insert(db: D1Database, table: string, row: Row): D1PreparedStatement {
  const cols = Object.keys(row);
  return db
    .prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
    .bind(...cols.map((c) => row[c]));
}

function update(db: D1Database, table: string, row: Row, where: string, binds: (string | number)[]): D1PreparedStatement {
  const cols = Object.keys(row);
  return db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE ${where}`).bind(...cols.map((c) => row[c]), ...binds);
}

/** Every change bumps the request's version and updated_at. */
export function touchRequest(db: D1Database, requestId: string): D1PreparedStatement {
  return db
    .prepare("UPDATE render_requests SET updated_at = datetime('now'), version = version + 1 WHERE id = ?")
    .bind(requestId);
}

/** Run a batch; a link to a finish, graphic or person that doesn't exist becomes a 400. */
export async function runBatch(db: D1Database, statements: D1PreparedStatement[]): Promise<Response | null> {
  try {
    await db.batch(statements);
    return null;
  } catch (err) {
    if (String(err).includes("FOREIGN KEY")) {
      return json({ error: "One of the linked finishes, graphics or people does not exist" }, 400);
    }
    throw err;
  }
}

function invalid(errors: string[]): Response {
  return json({ error: errors.join(". ") }, 400);
}

// ---------------------------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------------------------

type AnyRow = Record<string, unknown> & { id: string };

const ASSET_COLUMNS = `id, request_id, item_id, kind, sort, filename, mime, bytes, width, height, legacy_path,
  uploaded_by, created_at, meta, (r2_key IS NOT NULL) AS has_file, (thumb_key IS NOT NULL) AS has_thumb`;

/** Items (one, or all of a request) with their colorways, parts and images. */
export async function loadItems(db: D1Database, requestId: string, itemId?: string): Promise<Record<string, unknown>[]> {
  const one = itemId ? " AND i.id = ?" : "";
  const binds = itemId ? [requestId, itemId] : [requestId];
  const [items, variants, parts, assets] = await Promise.all([
    db
      .prepare(
        `SELECT i.*, f.name AS finish_name, f.hex_color AS finish_hex, f.image_url AS finish_image_url,
                lf.name AS logo_finish_name, lf.hex_color AS logo_finish_hex, lf.image_url AS logo_finish_image_url,
                g.ui_label AS graphic_label, m.label AS material_label, p.full_name AS assignee_name
         FROM request_items i
         LEFT JOIN finishes f ON f.id = i.finish_id
         LEFT JOIN finishes lf ON lf.id = i.logo_finish_id
         LEFT JOIN graphic_application_types g ON g.id = i.graphic_id
         LEFT JOIN material_types m ON m.slug = i.material_slug
         LEFT JOIN profiles p ON p.id = i.assignee_id
         WHERE i.request_id = ?${one}`,
      )
      .bind(...binds)
      .all<AnyRow & { sort: number }>(),
    db
      .prepare(
        `SELECT v.* FROM request_variants v JOIN request_items i ON i.id = v.item_id
         WHERE i.request_id = ?${one}`,
      )
      .bind(...binds)
      .all<AnyRow & { item_id: string; sort: number }>(),
    db
      .prepare(
        `SELECT pt.*, pal.name AS palette_name, f.name AS finish_name, f.hex_color AS finish_hex
         FROM request_variant_parts pt
         JOIN request_variants v ON v.id = pt.variant_id
         JOIN request_items i ON i.id = v.item_id
         LEFT JOIN request_palette pal ON pal.id = pt.palette_id
         LEFT JOIN finishes f ON f.id = pt.finish_id
         WHERE i.request_id = ?${one}`,
      )
      .bind(...binds)
      .all<AnyRow & { variant_id: string; sort: number }>(),
    db
      .prepare(
        `SELECT ${ASSET_COLUMNS} FROM request_assets i
         WHERE i.request_id = ? AND i.item_id IS NOT NULL${itemId ? " AND i.item_id = ?" : ""} ORDER BY sort, created_at`,
      )
      .bind(...binds)
      .all<AnyRow & { item_id: string | null }>(),
  ]);
  return assembleItems(items.results ?? [], variants.results ?? [], parts.results ?? [], assets.results ?? []);
}

async function loadItem(db: D1Database, requestId: string, itemId: string): Promise<Record<string, unknown> | null> {
  return (await loadItems(db, requestId, itemId))[0] ?? null;
}

export async function loadPalette(db: D1Database, requestId: string): Promise<AnyRow[]> {
  const { results } = await db
    .prepare(
      `SELECT pal.*, f.name AS finish_name FROM request_palette pal
       LEFT JOIN finishes f ON f.id = pal.finish_id
       WHERE pal.request_id = ? ORDER BY pal.sort`,
    )
    .bind(requestId)
    .all<AnyRow>();
  return results ?? [];
}

/** Everything under a request besides the header: palette, items, request-level files, follow-ups. */
export async function loadRequestTree(db: D1Database, requestId: string) {
  const [palette, items, assets, followups] = await Promise.all([
    loadPalette(db, requestId),
    loadItems(db, requestId),
    db
      .prepare(`SELECT ${ASSET_COLUMNS} FROM request_assets WHERE request_id = ? AND item_id IS NULL ORDER BY sort, created_at`)
      .bind(requestId)
      .all(),
    db
      .prepare(
        `SELECT fu.*, p.full_name AS owner_name FROM request_followups fu
         LEFT JOIN profiles p ON p.id = fu.owner_id
         WHERE fu.request_id = ? ORDER BY fu.done_at IS NOT NULL, fu.due_date IS NULL, fu.due_date, fu.created_at`,
      )
      .bind(requestId)
      .all(),
  ]);
  return { palette, items, assets: assets.results ?? [], followups: followups.results ?? [] };
}

/** The shape validateForSubmit checks, from the stored request plus pending header changes. */
export async function loadSubmitInput(
  db: D1Database,
  header: Record<string, unknown>,
  paletteCount?: number,
): Promise<SubmitRequest> {
  const requestId = header.id as string;
  const items = await loadItems(db, requestId);
  const count =
    paletteCount ??
    ((await db.prepare("SELECT COUNT(*) AS n FROM request_palette WHERE request_id = ?").bind(requestId).first<{ n: number }>())?.n ?? 0);
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    title: str(header.title),
    account: str(header.account),
    meeting_date: str(header.meeting_date),
    deadline: str(header.deadline),
    default_brand: str(header.default_brand),
    palette_count: count,
    items: items.map((i) => ({
      id: i.id as string,
      name: (i.name as string) ?? "",
      arrangement: str(i.arrangement),
      packaging_needed: str(i.packaging_needed),
      packaging_type: str(i.packaging_type),
      packaging_brand: str(i.packaging_brand),
      dieline_status: str(i.dieline_status),
      dieline_item_id: str(i.dieline_item_id),
      dieline_note: str(i.dieline_note),
      render_each_palette_color: !!i.render_each_palette_color,
      image_count: (i.assets as { kind: string; has_file: number; legacy_path: string | null }[]).filter(
        (a) => (ITEM_IMAGE_KINDS as readonly string[]).includes(a.kind) && (a.has_file || a.legacy_path),
      ).length,
      variants: (i.variants as { id: string; label: string; parts: never[] }[]).map((v) => ({
        id: v.id,
        label: v.label ?? "",
        parts: v.parts,
      })),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Palette (sent with PATCH /api/requests/:id)
// ---------------------------------------------------------------------------------------------

/**
 * Replace the palette with `input`, keeping the ids of entries that already exist so colorway parts
 * that point at them keep their link. Entries left out are deleted (their parts lose the link).
 */
export async function paletteStatements(
  db: D1Database,
  requestId: string,
  input: unknown,
): Promise<{ statements: D1PreparedStatement[]; count: number } | { error: string }> {
  const { value, errors } = cleanList(input, PALETTE_FIELDS, LIMITS.palette, "palette");
  if (errors.length) return { error: errors.join(". ") };
  const existing = new Set((await loadPalette(db, requestId)).map((p) => p.id));
  const keep = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  value.forEach((entry, sort) => {
    const { id, ...fields } = entry;
    if (id) {
      if (!existing.has(id)) return;
      keep.add(id);
      statements.push(update(db, "request_palette", { ...fields, sort }, "id = ? AND request_id = ?", [id, requestId]));
    } else {
      statements.push(insert(db, "request_palette", { id: newId(), request_id: requestId, sort, ...fields }));
    }
  });
  if (value.some((e) => e.id && !existing.has(e.id))) return { error: "palette: an entry's id isn't in this request" };
  for (const id of existing) {
    if (!keep.has(id)) statements.push(db.prepare("DELETE FROM request_palette WHERE id = ?").bind(id));
  }
  return { statements, count: value.length };
}

// ---------------------------------------------------------------------------------------------
// Building rows
// ---------------------------------------------------------------------------------------------

/** Parts that point at a palette color must point at this request's palette. */
async function checkPaletteIds(db: D1Database, requestId: string, parts: Row[]): Promise<string | null> {
  const ids = [...new Set(parts.map((p) => p.palette_id).filter((v): v is string => typeof v === "string"))];
  if (!ids.length) return null;
  const known = new Set((await loadPalette(db, requestId)).map((p) => p.id));
  return ids.every((id) => known.has(id)) ? null : "A colorway part points at a palette color that isn't in this request";
}

/** A dieline reused from another item must be another item of this request. */
async function checkDielineItem(db: D1Database, requestId: string, itemId: string | null, value: unknown): Promise<string | null> {
  if (typeof value !== "string") return null;
  if (value === itemId) return "An item can't reuse its own dieline";
  const row = await db.prepare("SELECT id FROM request_items WHERE id = ? AND request_id = ?").bind(value, requestId).first();
  return row ? null : "dieline_item_id must be another item in this request";
}

function variantStatements(
  db: D1Database,
  itemId: string,
  sort: number,
  variant: { fields: Row; parts?: Row[] },
  variantId = newId(),
): D1PreparedStatement[] {
  const { id: _ignored, ...fields } = variant.fields as Row & { id?: string };
  return [
    insert(db, "request_variants", { label: "", ...fields, id: variantId, item_id: itemId, sort }),
    ...(variant.parts ?? []).map((p, i) => {
      const { id: _pid, ...part } = p as Row & { id?: string };
      return insert(db, "request_variant_parts", { part: "", ...part, id: newId(), variant_id: variantId, sort: i });
    }),
  ];
}

function partsReplaceStatements(db: D1Database, variantId: string, parts: Row[]): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM request_variant_parts WHERE variant_id = ?").bind(variantId),
    ...parts.map((p, i) => {
      const { id: _pid, ...part } = p as Row & { id?: string };
      return insert(db, "request_variant_parts", { part: "", ...part, id: newId(), variant_id: variantId, sort: i });
    }),
  ];
}

const COPY_SKIP_ITEM = new Set(["id", "request_id", "sort", "created_at", "updated_at"]);

/** Copy an item with its colorways, parts and image links (the files themselves are shared). */
async function copyItemStatements(
  db: D1Database,
  requestId: string,
  source: Record<string, unknown>,
  overrides: Row,
): Promise<{ id: string; statements: D1PreparedStatement[] }> {
  const id = newId();
  const raw = await db.prepare("SELECT * FROM request_items WHERE id = ?").bind(source.id as string).first<Record<string, unknown>>();
  const fields: Row = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!COPY_SKIP_ITEM.has(k)) fields[k] = v as string | number | null;
  const sort = (raw?.sort as number) + 1;
  const statements: D1PreparedStatement[] = [
    db.prepare("UPDATE request_items SET sort = sort + 1 WHERE request_id = ? AND sort >= ?").bind(requestId, sort),
    insert(db, "request_items", {
      ...fields,
      status: "Not Started",
      assignee_id: null,
      ...overrides,
      id,
      request_id: requestId,
      sort,
    }),
  ];
  const variants = (source.variants ?? []) as { label: string; print_name: string | null; quantity: number | null; notes: string | null; sort: number; parts: Record<string, unknown>[] }[];
  for (const v of variants) {
    const parts = v.parts.map((p) => ({
      part: p.part as string,
      color_kind: (p.color_kind as string) ?? null,
      pantone: (p.pantone as string) ?? null,
      hex: (p.hex as string) ?? null,
      palette_id: (p.palette_id as string) ?? null,
      finish_id: (p.finish_id as string) ?? null,
      material_text: (p.material_text as string) ?? null,
      needs_help: p.needs_help ? 1 : 0,
    }));
    statements.push(
      ...variantStatements(db, id, v.sort, {
        fields: { label: v.label, print_name: v.print_name, quantity: v.quantity, notes: v.notes },
        parts,
      }),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO request_assets (id, request_id, item_id, kind, sort, r2_key, thumb_key, filename, mime, bytes,
           width, height, legacy_path, uploaded_by, created_at, meta)
         SELECT lower(hex(randomblob(16))), request_id, ?, kind, sort, r2_key, thumb_key, filename, mime, bytes,
           width, height, legacy_path, uploaded_by, created_at, meta
         FROM request_assets WHERE item_id = ?`,
      )
      .bind(id, source.id as string),
  );
  return { id, statements };
}

async function itemCount(db: D1Database, requestId: string): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM request_items WHERE request_id = ?").bind(requestId).first<{ n: number }>())?.n ?? 0;
}

async function nextSort(db: D1Database, sql: string, bind: string): Promise<number> {
  return ((await db.prepare(sql).bind(bind).first<{ s: number | null }>())?.s ?? -1) + 1;
}

// ---------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------

export interface ChildContext {
  requestId: string;
  /** The path after /api/requests/:id/ */
  sub: string;
  level: AccessLevel;
  profileId: string;
  /** R2 bucket for request files; absent where storage isn't set up. */
  bucket?: R2Bucket;
  /** Who the viewer is to this request, for status and assignment rules. */
  role?: Role;
  isAdmin?: boolean;
  requestedBy?: string | null;
  access?: AccessMap;
  /** Tells people about assignments and change requests. */
  notify?: Notifier;
}

/** Keep the request's stored status in step with its items (once submitted). */
export async function syncRequestStatus(db: D1Database, requestId: string): Promise<string | null> {
  const row = await db.prepare("SELECT status FROM render_requests WHERE id = ?").bind(requestId).first<{ status: string }>();
  if (!row) return null;
  const { results } = await db.prepare("SELECT status FROM request_items WHERE request_id = ?").bind(requestId).all<{ status: string | null }>();
  const next = rollUpStatus(row.status, (results ?? []).map((r) => r.status));
  if (next !== row.status) {
    await db.prepare("UPDATE render_requests SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(next, requestId).run();
  }
  return next;
}

/**
 * Check a change to an item's status or assignee against the request's rules. Returns an error
 * message, or extra columns to save with the change (who changed the status and when).
 */
async function checkItemChanges(
  db: D1Database,
  ctx: ChildContext,
  current: { status?: unknown; assignee_id?: unknown },
  fields: Row,
): Promise<{ error?: string; extra: Row }> {
  const role = ctx.role ?? "renderer";
  const isAdmin = !!ctx.isAdmin;
  const extra: Row = {};
  if ("status" in fields && fields.status !== null) {
    const from = (current.status as string | null) ?? "Not Started";
    const error = itemStatusChange(role, isAdmin, from, String(fields.status));
    if (error) return { error, extra };
    if (from !== fields.status) {
      extra.status_changed_at = new Date().toISOString();
      extra.status_changed_by = ctx.profileId;
    }
  } else if ("status" in fields) {
    fields.status = "Not Started";
  }
  if ("assignee_id" in fields) {
    const to = (fields.assignee_id as string | null) ?? null;
    const error = assigneeChange(role, isAdmin, ctx.profileId, (current.assignee_id as string | null) ?? null, to);
    if (error) return { error, extra };
    if (to && to !== ctx.profileId) {
      // Items go to people who can work on them: the preparer, or a department with edit access.
      const person = await db
        .prepare(
          `SELECT p.id, p.team, p.department, pp.level AS person_level
           FROM profiles p LEFT JOIN request_people pp ON pp.email = p.email AND pp.request_id = ?
           WHERE p.id = ?`,
        )
        .bind(ctx.requestId, to)
        .first<{ id: string; team: string | null; department: string | null; person_level: string | null }>();
      const canEdit = person && (resolveAccess(person, ctx.requestedBy ?? null, ctx.access ?? {}) === "edit" || person.person_level === "edit");
      if (!canEdit) return { error: "Assign items to someone who can edit this request", extra };
    }
  }
  return { extra };
}

// ---------------------------------------------------------------------------------------------
// Stored files
// ---------------------------------------------------------------------------------------------

type StoredKeys = { r2_key: string | null; thumb_key: string | null };

/**
 * After rows are deleted, delete the stored files no row points at any more. Duplicated items share
 * files, so a file stays while any copy still uses it.
 */
export async function releaseObjects(db: D1Database, bucket: R2Bucket | undefined, rows: StoredKeys[]): Promise<void> {
  if (!bucket) return;
  const keys = [...new Set(rows.flatMap((r) => [r.r2_key, r.thumb_key]).filter((k): k is string => !!k))];
  for (const key of keys) {
    const used = await db
      .prepare("SELECT 1 AS used FROM request_assets WHERE r2_key = ?1 OR thumb_key = ?1 LIMIT 1")
      .bind(key)
      .first();
    if (!used) await bucket.delete(key);
  }
}

type Upload = { file: File; type: FileType; thumb: File | null; thumbType: FileType | null; width: number | null; height: number | null };

function isFile(v: unknown): v is File {
  return !!v && typeof v === "object" && "arrayBuffer" in v && "name" in v && "size" in v;
}

async function sniff(file: File): Promise<FileType | null> {
  return detectFileType(new Uint8Array(await file.slice(0, 16).arrayBuffer()), file.name);
}

/** Read and check a multipart upload: `file`, optional `thumb` (an image), `width`, `height`. */
async function readUpload(form: FormData): Promise<{ upload?: Upload; error?: string; status?: number }> {
  const file = form.get("file");
  if (!isFile(file) || !file.size) return { error: "Choose a file to upload" };
  if (file.size > MAX_FILE_BYTES) return { error: "Files are limited to 20 MB", status: 413 };
  const type = await sniff(file);
  if (!type) return { error: "Upload a PNG, JPG, WebP, PDF, AI or EPS file", status: 415 };
  const thumbEntry = form.get("thumb");
  let thumb: File | null = null;
  let thumbType: FileType | null = null;
  if (isFile(thumbEntry) && thumbEntry.size) {
    if (thumbEntry.size > MAX_THUMB_BYTES) return { error: "Thumbnails are limited to 1 MB", status: 413 };
    thumbType = await sniff(thumbEntry);
    if (!thumbType?.image) return { error: "The thumbnail must be a PNG, JPG or WebP image", status: 415 };
    thumb = thumbEntry;
  }
  const width = cleanDimension(form.get("width"));
  const height = cleanDimension(form.get("height"));
  if (width === undefined || height === undefined) return { error: "width and height must be whole pixel counts" };
  return { upload: { file, type, thumb, thumbType, width: type.image ? width : null, height: type.image ? height : null } };
}

/**
 * /api/requests/:id/items…, /variants/…, /assets…, /followups…
 * Reads need view (already granted); every write needs edit. Returns null for paths it doesn't own.
 */
export async function handleRequestChildren(request: Request, db: D1Database, ctx: ChildContext): Promise<Response | null> {
  const { requestId, sub, level } = ctx;
  const method = request.method;
  const parts = sub.split("/");
  const [section, childId] = parts;
  // items/:id/variants/reorder is the only four-part path.
  const action = parts.length === 4 && parts[2] === "variants" && parts[3] === "reorder" ? "variants-reorder" : parts[2];
  if (parts.length > 4 || (parts.length === 4 && action !== "variants-reorder")) return null;
  if (!["items", "variants", "assets", "followups"].includes(section)) return null;

  if (method !== "GET" && !atLeast(level, "edit")) {
    return json({ error: "You can view this request but not edit it" }, 403);
  }
  const touch = touchRequest(db, requestId);

  // ---- Items ----
  if (section === "items" && !childId) {
    if (method === "GET") return json({ items: await loadItems(db, requestId) });
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    const { value, errors } = cleanItem(await readBody(request), { withVariants: true });
    if (errors.length) return invalid(errors);
    if ((await itemCount(db, requestId)) >= LIMITS.items) {
      return json({ error: `A request holds up to ${LIMITS.items} items` }, 400);
    }
    const rules = await checkItemChanges(db, ctx, {}, value.fields);
    if (rules.error) return json({ error: rules.error }, 403);
    Object.assign(value.fields, rules.extra);
    const problem =
      (await checkDielineItem(db, requestId, null, value.fields.dieline_item_id)) ??
      (await checkPaletteIds(db, requestId, value.variants.flatMap((v) => v.parts ?? [])));
    if (problem) return json({ error: problem }, 400);
    const id = newId();
    const sort = await nextSort(db, "SELECT MAX(sort) AS s FROM request_items WHERE request_id = ?", requestId);
    const failed = await runBatch(db, [
      insert(db, "request_items", { name: "", ...value.fields, id, request_id: requestId, sort }),
      ...value.variants.flatMap((v, i) => variantStatements(db, id, i, v)),
      touch,
    ]);
    if (failed) return failed;
    await syncRequestStatus(db, requestId);
    return json({ item: await loadItem(db, requestId, id) }, 201);
  }

  if (section === "items" && childId === "reorder") {
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    const { results } = await db.prepare("SELECT id FROM request_items WHERE request_id = ?").bind(requestId).all<{ id: string }>();
    const { value, errors } = cleanReorder((await readBody(request))?.ids, (results ?? []).map((r) => r.id));
    if (errors.length) return invalid(errors);
    await db.batch([
      ...value.map((id, sort) => db.prepare("UPDATE request_items SET sort = ? WHERE id = ?").bind(sort, id)),
      touch,
    ]);
    return json({ ids: value });
  }

  if (section === "items" && childId) {
    const source = await loadItem(db, requestId, childId);
    if (!source) return json({ error: "Item not found" }, 404);

    if (!action) {
      if (method === "GET") return json({ item: source });
      if (method === "DELETE") {
        const { results: keys } = await db
          .prepare("SELECT r2_key, thumb_key FROM request_assets WHERE item_id = ?")
          .bind(childId)
          .all<StoredKeys>();
        await db.batch([
          db.prepare("DELETE FROM request_items WHERE id = ?").bind(childId),
          touch,
        ]);
        await releaseObjects(db, ctx.bucket, keys ?? []);
        await syncRequestStatus(db, requestId);
        return json({ ok: true });
      }
      if (method !== "PATCH") return json({ error: "Method not allowed" }, 405);
      const { value, errors } = cleanItem(await readBody(request));
      if (errors.length) return invalid(errors);
      if (!Object.keys(value.fields).length) return json({ error: "Nothing to update" }, 400);
      const problem = await checkDielineItem(db, requestId, childId, value.fields.dieline_item_id);
      if (problem) return json({ error: problem }, 400);
      const rules = await checkItemChanges(db, ctx, source, value.fields);
      if (rules.error) return json({ error: rules.error }, 403);
      const failed = await runBatch(db, [
        update(db, "request_items", { ...value.fields, ...rules.extra }, "id = ?", [childId]),
        db.prepare("UPDATE request_items SET updated_at = datetime('now') WHERE id = ?").bind(childId),
        touch,
      ]);
      if (failed) return failed;
      const requestStatus = "status" in value.fields ? await syncRequestStatus(db, requestId) : undefined;
      const item = await loadItem(db, requestId, childId);
      if (ctx.notify && item) {
        const events = [];
        const assignee = item.assignee_id as string | null;
        const assigneeEmail = assignee
          ? (await db.prepare("SELECT email FROM profiles WHERE id = ?").bind(assignee).first<{ email: string }>())?.email
          : null;
        // Someone else handed this item to a person: tell them.
        if ("assignee_id" in value.fields && assignee && assignee !== source.assignee_id && assigneeEmail) {
          events.push({ kind: "assigned" as const, email: assigneeEmail, requestId, itemId: childId });
        }
        if (value.fields.status === "Changes Requested" && source.status !== "Changes Requested" && assigneeEmail) {
          events.push({ kind: "changes" as const, email: assigneeEmail, requestId, itemId: childId });
        }
        await ctx.notify(events);
      }
      return json({ item, request_status: requestStatus });
    }

    if (method !== "POST") return json({ error: "Method not allowed" }, 405);

    if (action === "duplicate" || action === "option") {
      if ((await itemCount(db, requestId)) >= LIMITS.items) {
        return json({ error: `A request holds up to ${LIMITS.items} items` }, 400);
      }
      const { results } = await db
        .prepare("SELECT id, name, option_label FROM request_items WHERE request_id = ?")
        .bind(requestId)
        .all<{ id: string; name: string; option_label: string | null }>();
      const others = results ?? [];
      const statements: D1PreparedStatement[] = [];
      let overrides: Row;
      if (action === "duplicate") {
        overrides = { name: copyName(source.name as string, others.map((o) => o.name)) };
      } else {
        const name = String(source.name ?? "").trim().toLowerCase();
        const siblings = others.filter((o) => o.id !== childId && o.name.trim().toLowerCase() === name);
        const plan = planOption((source.option_label as string) ?? null, siblings.map((s) => s.option_label));
        if (plan.sourceLabel) {
          statements.push(db.prepare("UPDATE request_items SET option_label = ? WHERE id = ?").bind(plan.sourceLabel, childId));
        }
        overrides = { option_label: plan.newLabel };
      }
      const copy = await copyItemStatements(db, requestId, source, overrides);
      await db.batch([...statements, ...copy.statements, touch]);
      await syncRequestStatus(db, requestId);
      return json(
        { item: await loadItem(db, requestId, copy.id), source: await loadItem(db, requestId, childId) },
        201,
      );
    }

    if (action === "expand-palette") {
      const body = (await readBody(request)) ?? {};
      if (body.part !== undefined && (typeof body.part !== "string" || body.part.length > 80)) {
        return json({ error: "part must be text" }, 400);
      }
      const palette = (await loadPalette(db, requestId)) as unknown as PaletteEntry[];
      if (!palette.length) return json({ error: "Add the program palette first" }, 400);
      const variants = source.variants as { label: string; sort: number; parts: { palette_id: string | null }[] }[];
      const plans = expandPaletteVariants(
        palette,
        variants.map((v) => ({ label: v.label ?? "", palette_ids: v.parts.map((p) => p.palette_id) })),
        (body.part as string | undefined) ?? "All",
      );
      if (variants.length + plans.length > LIMITS.variantsPerItem) {
        return json({ error: `An item holds up to ${LIMITS.variantsPerItem} colorways` }, 400);
      }
      const start = variants.reduce((m, v) => Math.max(m, v.sort + 1), 0);
      await db.batch([
        ...plans.flatMap((p, i) => variantStatements(db, childId, start + i, { fields: { label: p.label }, parts: p.parts })),
        touch,
      ]);
      return json({ added: plans.length, item: await loadItem(db, requestId, childId) });
    }

    if (action === "variants") {
      const c = cleanVariant(await readBody(request));
      if (c.errors.length) return invalid(c.errors);
      if ((source.variants as unknown[]).length >= LIMITS.variantsPerItem) {
        return json({ error: `An item holds up to ${LIMITS.variantsPerItem} colorways` }, 400);
      }
      const problem = await checkPaletteIds(db, requestId, c.value.parts ?? []);
      if (problem) return json({ error: problem }, 400);
      const sort = await nextSort(db, "SELECT MAX(sort) AS s FROM request_variants WHERE item_id = ?", childId);
      const variantId = newId();
      const failed = await runBatch(db, [...variantStatements(db, childId, sort, c.value, variantId), touch]);
      if (failed) return failed;
      return json({ variant_id: variantId, item: await loadItem(db, requestId, childId) }, 201);
    }

    if (action === "variants-reorder") {
      const ids = (source.variants as { id: string }[]).map((v) => v.id);
      const { value, errors } = cleanReorder((await readBody(request))?.ids, ids);
      if (errors.length) return invalid(errors);
      await db.batch([
        ...value.map((id, sort) => db.prepare("UPDATE request_variants SET sort = ? WHERE id = ?").bind(sort, id)),
        touch,
      ]);
      return json({ item: await loadItem(db, requestId, childId) });
    }

    return null;
  }

  // ---- One colorway ----
  if (section === "variants" && childId && !action) {
    const variant = await db
      .prepare(
        `SELECT v.id, v.item_id FROM request_variants v JOIN request_items i ON i.id = v.item_id
         WHERE v.id = ? AND i.request_id = ?`,
      )
      .bind(childId, requestId)
      .first<{ id: string; item_id: string }>();
    if (!variant) return json({ error: "Colorway not found" }, 404);
    if (method === "DELETE") {
      await db.batch([db.prepare("DELETE FROM request_variants WHERE id = ?").bind(childId), touch]);
      return json({ item: await loadItem(db, requestId, variant.item_id) });
    }
    if (method !== "PATCH") return json({ error: "Method not allowed" }, 405);
    const c = cleanVariant(await readBody(request));
    if (c.errors.length) return invalid(c.errors);
    const { id: _id, ...fields } = c.value.fields as Row & { id?: string };
    if (!Object.keys(fields).length && !c.value.parts) return json({ error: "Nothing to update" }, 400);
    const problem = await checkPaletteIds(db, requestId, c.value.parts ?? []);
    if (problem) return json({ error: problem }, 400);
    const failed = await runBatch(db, [
      ...(Object.keys(fields).length ? [update(db, "request_variants", fields, "id = ?", [childId])] : []),
      ...(c.value.parts ? partsReplaceStatements(db, childId, c.value.parts) : []),
      touch,
    ]);
    if (failed) return failed;
    return json({ item: await loadItem(db, requestId, variant.item_id) });
  }

  // ---- Files: uploads (multipart) or legacy server paths (JSON) ----
  if (section === "assets" && !action) {
    if (!childId) {
      if (method === "GET") return json({ assets: (await loadRequestTree(db, requestId)).assets });
      if (method !== "POST") return json({ error: "Method not allowed" }, 405);

      const isForm = (request.headers.get("Content-Type") ?? "").includes("multipart/form-data");
      let fields: Record<string, unknown> | null;
      let upload: Upload | undefined;
      let snapshotMeta: string | null = null;
      if (isForm) {
        if (!ctx.bucket) return json({ error: "File storage isn't set up on this copy of the app" }, 503);
        const form = await request.formData().catch(() => null);
        if (!form) return json({ error: "Send the file as multipart form data" }, 400);
        const read = await readUpload(form);
        if (read.error) return json({ error: read.error }, read.status ?? 400);
        upload = read.upload;
        const meta = cleanSnapshotMeta(form.get("meta"));
        if (meta.error) return json({ error: meta.error }, 400);
        snapshotMeta = meta.value;
        fields = { item_id: form.get("item_id") || null, kind: form.get("kind") || null };
      } else {
        fields = await readBody(request);
      }
      const r = cleanFields(fields, {
        item_id: { kind: "id" },
        kind: { kind: "enum", values: ASSET_KINDS },
        legacy_path: { kind: "text", max: 500 },
      });
      if (r.errors.length) return invalid(r.errors);
      if (!r.value.kind) return json({ error: "kind is required" }, 400);
      if (!upload && !r.value.legacy_path) return json({ error: "Upload a file or give its server path" }, 400);
      const itemId = (r.value.item_id as string | null) ?? null;
      if (itemId) {
        const owned = await db.prepare("SELECT id FROM request_items WHERE id = ? AND request_id = ?").bind(itemId, requestId).first();
        if (!owned) return json({ error: "item_id must be an item in this request" }, 400);
        const n = await db.prepare("SELECT COUNT(*) AS n FROM request_assets WHERE item_id = ?").bind(itemId).first<{ n: number }>();
        if ((n?.n ?? 0) >= LIMITS.assetsPerItem) return json({ error: `An item holds up to ${LIMITS.assetsPerItem} files` }, 400);
      }
      const id = newId();
      const sort = itemId
        ? await nextSort(db, "SELECT MAX(sort) AS s FROM request_assets WHERE item_id = ?", itemId)
        : await nextSort(db, "SELECT MAX(sort) AS s FROM request_assets WHERE request_id = ? AND item_id IS NULL", requestId);
      const row: Row = {
        id,
        request_id: requestId,
        item_id: itemId,
        kind: r.value.kind,
        legacy_path: (r.value.legacy_path as string | null) ?? null,
        uploaded_by: ctx.profileId,
        sort,
        meta: snapshotMeta,
      };

      let stored: StoredKeys = { r2_key: null, thumb_key: null };
      if (upload && ctx.bucket) {
        const { key, thumbKey } = storageKeys(requestId, id, upload.type.ext, upload.thumbType?.ext);
        const meta = { requestId, assetId: id };
        await ctx.bucket.put(key, upload.file.stream(), { httpMetadata: { contentType: upload.type.mime }, customMetadata: meta });
        if (upload.thumb && thumbKey && upload.thumbType) {
          await ctx.bucket.put(thumbKey, upload.thumb.stream(), {
            httpMetadata: { contentType: upload.thumbType.mime },
            customMetadata: meta,
          });
        }
        stored = { r2_key: key, thumb_key: thumbKey };
        Object.assign(row, {
          ...stored,
          filename: safeFilename(upload.file.name, upload.type.ext),
          mime: upload.type.mime,
          bytes: upload.file.size,
          width: upload.width,
          height: upload.height,
        });
      }
      try {
        await db.batch([insert(db, "request_assets", row), touch]);
      } catch (err) {
        // Don't leave files nobody can reach.
        if (ctx.bucket) await Promise.all([stored.r2_key, stored.thumb_key].filter((k): k is string => !!k).map((k) => ctx.bucket!.delete(k)));
        throw err;
      }
      const asset = await db.prepare(`SELECT ${ASSET_COLUMNS} FROM request_assets WHERE id = ?`).bind(id).first();
      return json({ id, asset }, 201);
    }
    if (method !== "DELETE") return json({ error: "Method not allowed" }, 405);
    const keys = await db
      .prepare("SELECT r2_key, thumb_key FROM request_assets WHERE id = ? AND request_id = ?")
      .bind(childId, requestId)
      .first<StoredKeys>();
    if (!keys) return json({ error: "File not found" }, 404);
    await db.batch([db.prepare("DELETE FROM request_assets WHERE id = ?").bind(childId), touch]);
    await releaseObjects(db, ctx.bucket, [keys]);
    return json({ ok: true });
  }

  // ---- Follow-ups ----
  if (section === "followups" && !action) {
    const cleanFollowup = async (body: unknown) => {
      const r = cleanFields(body, FOLLOWUP_FIELDS);
      if (r.errors.length) return { error: r.errors.join(". ") };
      const { done, ...row } = r.value;
      const out: Row = { ...row };
      if (done !== undefined) out.done_at = done ? new Date().toISOString() : null;
      if (typeof out.item_id === "string") {
        const owned = await db.prepare("SELECT id FROM request_items WHERE id = ? AND request_id = ?").bind(out.item_id, requestId).first();
        if (!owned) return { error: "item_id must be an item in this request" };
      }
      return { row: out };
    };
    if (!childId) {
      if (method === "GET") return json({ followups: (await loadRequestTree(db, requestId)).followups });
      if (method !== "POST") return json({ error: "Method not allowed" }, 405);
      const c = await cleanFollowup(await readBody(request));
      if (c.error) return json({ error: c.error }, 400);
      if (!c.row?.what) return json({ error: "Say what is promised" }, 400);
      const n = await db.prepare("SELECT COUNT(*) AS n FROM request_followups WHERE request_id = ?").bind(requestId).first<{ n: number }>();
      if ((n?.n ?? 0) >= LIMITS.followups) return json({ error: `A request holds up to ${LIMITS.followups} follow-ups` }, 400);
      const id = newId();
      const failed = await runBatch(db, [insert(db, "request_followups", { ...c.row, id, request_id: requestId }), touch]);
      if (failed) return failed;
      return json({ id }, 201);
    }
    const exists = await db.prepare("SELECT id FROM request_followups WHERE id = ? AND request_id = ?").bind(childId, requestId).first();
    if (!exists) return json({ error: "Follow-up not found" }, 404);
    if (method === "DELETE") {
      await db.batch([db.prepare("DELETE FROM request_followups WHERE id = ?").bind(childId), touch]);
      return json({ ok: true });
    }
    if (method !== "PATCH") return json({ error: "Method not allowed" }, 405);
    const c = await cleanFollowup(await readBody(request));
    if (c.error) return json({ error: c.error }, 400);
    if (!c.row || !Object.keys(c.row).length) return json({ error: "Nothing to update" }, 400);
    if ("what" in c.row && !c.row.what) return json({ error: "Say what is promised" }, 400);
    const failed = await runBatch(db, [update(db, "request_followups", c.row, "id = ?", [childId]), touch]);
    if (failed) return failed;
    return json({ ok: true });
  }

  return null;
}
