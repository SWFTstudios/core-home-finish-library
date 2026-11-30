import type { SessionProfile } from "./auth";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export const MAX_FOLDER_NAME = 80;
export const MAX_FOLDERS = 50;
export const MAX_ITEMS_PER_FOLDER = 200;
const MAX_NOTES = 1000;

export interface FolderItemInput {
  material_slug: string;
  finish_id: string;
  logo_finish_id: string | null;
  graphic_id: string | null;
  notes: string | null;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: JSON_HEADERS });
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

/** A folder name: trimmed, collapsed whitespace, 1–80 characters. */
export function cleanFolderName(input: unknown): { value: string; error?: string } {
  const value = typeof input === "string" ? input.replace(/\s+/g, " ").trim() : "";
  if (!value) return { value, error: "Give the folder a name" };
  if (value.length > MAX_FOLDER_NAME) {
    return { value, error: `Folder names are limited to ${MAX_FOLDER_NAME} characters` };
  }
  return { value };
}

function optionalId(v: unknown): string | null | undefined {
  if (v === undefined || v === null || v === "") return null;
  return typeof v === "string" ? v : undefined;
}

/** Validate a saved look from the configurator. Unknown finish / graphic ids are caught by the database. */
export function cleanFolderItem(input: unknown): { value?: FolderItemInput; error?: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Send a JSON body" };
  const body = input as Record<string, unknown>;
  const material = typeof body.material_slug === "string" ? body.material_slug.trim() : "";
  const finish = typeof body.finish_id === "string" ? body.finish_id.trim() : "";
  if (!material || !finish) return { error: "material_slug and finish_id are required" };
  const logo = optionalId(body.logo_finish_id);
  const graphic = optionalId(body.graphic_id);
  if (logo === undefined || graphic === undefined) {
    return { error: "logo_finish_id and graphic_id must be ids or empty" };
  }
  let notes: string | null = null;
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") return { error: "notes must be text" };
    notes = body.notes.trim() || null;
    if (notes && notes.length > MAX_NOTES) return { error: `Notes are limited to ${MAX_NOTES} characters` };
  }
  return {
    value: {
      material_slug: material,
      finish_id: finish,
      // The logo following the body is not a separate choice.
      logo_finish_id: logo === finish ? null : logo,
      graphic_id: graphic,
      notes,
    },
  };
}

interface FolderRow {
  id: string;
  profile_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

const ITEM_SELECT = `
  SELECT i.id, i.material_slug, i.finish_id, i.logo_finish_id, i.graphic_id, i.notes, i.created_at,
         f.name AS finish_name, f.slug AS finish_slug, f.image_url AS finish_image_url,
         f.hex_color AS finish_hex_color, f.durability_score, f.cost_tier,
         lf.name AS logo_finish_name, lf.image_url AS logo_finish_image_url,
         lf.hex_color AS logo_finish_hex_color,
         g.ui_label AS graphic_label,
         m.label AS material_label
  FROM folder_items i
  LEFT JOIN finishes f ON f.id = i.finish_id
  LEFT JOIN finishes lf ON lf.id = i.logo_finish_id
  LEFT JOIN graphic_application_types g ON g.id = i.graphic_id
  LEFT JOIN material_types m ON m.slug = i.material_slug`;

/**
 * Folder routes (/api/folders…). Returns null for paths it does not own.
 * Folders are private: someone else's folder answers 404, so its existence is not revealed.
 */
export async function handleFoldersApi(
  request: Request,
  env: { DB: D1Database },
  url: URL,
  profile: SessionProfile,
): Promise<Response | null> {
  const db = env.DB;
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/folders") {
    if (method === "GET") {
      const { results } = await db
        .prepare(
          `SELECT fo.id, fo.name, fo.created_at, fo.updated_at,
                  (SELECT COUNT(*) FROM folder_items i WHERE i.folder_id = fo.id) AS item_count,
                  (SELECT f.image_url FROM folder_items i JOIN finishes f ON f.id = i.finish_id
                     WHERE i.folder_id = fo.id ORDER BY i.created_at DESC LIMIT 1) AS cover_image_url,
                  (SELECT f.hex_color FROM folder_items i JOIN finishes f ON f.id = i.finish_id
                     WHERE i.folder_id = fo.id ORDER BY i.created_at DESC LIMIT 1) AS cover_hex_color
           FROM folders fo WHERE fo.profile_id = ? ORDER BY fo.updated_at DESC`,
        )
        .bind(profile.id)
        .all();
      return json({ folders: results ?? [] });
    }
    if (method === "POST") {
      const body = await readBody(request);
      const { value, error } = cleanFolderName(body?.name);
      if (error) return json({ error }, 400);
      const count = await db
        .prepare("SELECT COUNT(*) AS n FROM folders WHERE profile_id = ?")
        .bind(profile.id)
        .first<{ n: number }>();
      if ((count?.n ?? 0) >= MAX_FOLDERS) {
        return json({ error: `You can keep up to ${MAX_FOLDERS} folders. Delete one to make room.` }, 400);
      }
      const id = crypto.randomUUID();
      await db.prepare("INSERT INTO folders (id, profile_id, name) VALUES (?, ?, ?)").bind(id, profile.id, value).run();
      return json({ folder: { id, name: value, item_count: 0 } }, 201);
    }
    return json({ error: "Method not allowed" }, 405);
  }

  const match = path.match(/^\/api\/folders\/([A-Za-z0-9-]+)(?:\/items(?:\/([A-Za-z0-9-]+))?)?$/);
  if (!match) return null;
  const [, folderId, itemId] = match;
  const isItems = path.includes("/items");

  const folder = await db
    .prepare("SELECT * FROM folders WHERE id = ? AND profile_id = ?")
    .bind(folderId, profile.id)
    .first<FolderRow>();
  if (!folder) return json({ error: "Folder not found" }, 404);

  const touch = db.prepare("UPDATE folders SET updated_at = datetime('now') WHERE id = ?").bind(folderId);

  if (!isItems) {
    if (method === "GET") {
      const { results } = await db
        .prepare(`${ITEM_SELECT} WHERE i.folder_id = ? ORDER BY i.created_at DESC`)
        .bind(folderId)
        .all();
      const { profile_id: _owner, ...rest } = folder;
      return json({ folder: rest, items: results ?? [] });
    }
    if (method === "PATCH") {
      const body = await readBody(request);
      const { value, error } = cleanFolderName(body?.name);
      if (error) return json({ error }, 400);
      await db
        .prepare("UPDATE folders SET name = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(value, folderId)
        .run();
      return json({ ok: true, name: value });
    }
    if (method === "DELETE") {
      await db.batch([
        db.prepare("DELETE FROM folder_items WHERE folder_id = ?").bind(folderId),
        db.prepare("DELETE FROM folders WHERE id = ?").bind(folderId),
      ]);
      return json({ ok: true });
    }
    return json({ error: "Method not allowed" }, 405);
  }

  if (!itemId && method === "POST") {
    const { value, error } = cleanFolderItem(await readBody(request));
    if (!value) return json({ error }, 400);

    // Saving the same look twice is a no-op, so a double click does not duplicate it.
    const existing = await db
      .prepare(
        `SELECT id FROM folder_items
         WHERE folder_id = ? AND material_slug = ? AND finish_id = ?
           AND COALESCE(logo_finish_id, '') = COALESCE(?, '') AND COALESCE(graphic_id, '') = COALESCE(?, '')`,
      )
      .bind(folderId, value.material_slug, value.finish_id, value.logo_finish_id, value.graphic_id)
      .first<{ id: string }>();
    if (existing) return json({ id: existing.id, duplicate: true, folder: { id: folder.id, name: folder.name } });

    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM folder_items WHERE folder_id = ?")
      .bind(folderId)
      .first<{ n: number }>();
    if ((count?.n ?? 0) >= MAX_ITEMS_PER_FOLDER) {
      return json({ error: `A folder holds up to ${MAX_ITEMS_PER_FOLDER} looks` }, 400);
    }

    const id = crypto.randomUUID();
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO folder_items (id, folder_id, material_slug, finish_id, logo_finish_id, graphic_id, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, folderId, value.material_slug, value.finish_id, value.logo_finish_id, value.graphic_id, value.notes),
        touch,
      ]);
    } catch (err) {
      if (String(err).includes("FOREIGN KEY")) return json({ error: "That finish or graphic no longer exists" }, 400);
      throw err;
    }
    return json({ id, folder: { id: folder.id, name: folder.name } }, 201);
  }

  if (itemId && method === "DELETE") {
    const res = await db
      .prepare("DELETE FROM folder_items WHERE id = ? AND folder_id = ?")
      .bind(itemId, folderId)
      .run();
    if (!res.meta.changes) return json({ error: "Item not found" }, 404);
    await touch.run();
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}
