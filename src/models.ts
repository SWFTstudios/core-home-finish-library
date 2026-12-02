/**
 * /api/models — the Studio's shared model library (spec: docs/16-studio.md).
 *
 *   GET    /api/models                     every saved model, newest first
 *   POST   /api/models                     save a model (multipart: name, entry, paths, file × n, scene?, thumb?)
 *   GET    /api/models/:id                 one model with its saved Studio scene
 *   PATCH  /api/models/:id                 rename it or save its scene (creator or Admin)
 *   DELETE /api/models/:id                 delete it and its files (creator or Admin)
 *   GET    /api/models/:id/files/<path>    a file of the model (the loader fetches these)
 *   GET    /api/models/:id/thumb           its thumbnail (PNG / JPEG / WebP)
 *   PUT    /api/models/:id/thumb           replace the thumbnail (creator or Admin; raw image body)
 *
 * Everyone signed in can open and save models: it is a team library of products under review.
 * Files live in the RENDERS bucket under studio-models/<id>/.
 */
import type { SessionProfile } from "./auth";
import {
  MAX_MODEL_BYTES,
  MAX_MODEL_FILES,
  MAX_THUMB_BYTES,
  cleanModelName,
  cleanScene,
  detectModelFile,
  extensionOf,
  modelKeys,
  modelServeHeaders,
  pickEntry,
  safeModelPath,
  type ModelFileType,
} from "./model-files.ts";

interface ModelsEnv {
  DB: D1Database;
  RENDERS?: R2Bucket;
}

interface ModelRow {
  id: string;
  name: string;
  format: string;
  entry_file: string;
  files: string;
  total_bytes: number;
  scene: string | null;
  has_thumb: number;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: JSON_HEADERS });

const SELECT = `SELECT m.id, m.name, m.format, m.entry_file, m.files, m.total_bytes, m.scene, m.has_thumb,
       m.created_by, p.full_name AS created_by_name, m.created_at, m.updated_at
  FROM studio_models m LEFT JOIN profiles p ON p.id = m.created_by`;

const canEdit = (row: { created_by: string | null }, profile: SessionProfile) =>
  profile.team === "Admin" || (row.created_by !== null && row.created_by === profile.id);

/** What the browser sees: no storage keys; the scene parsed; links to the files. */
function present(row: ModelRow, profile: SessionProfile, withScene: boolean) {
  const base = `/api/models/${row.id}`;
  let files: { path: string; bytes: number }[];
  try {
    files = JSON.parse(row.files);
  } catch {
    files = [];
  }
  let scene: unknown = null;
  if (withScene && row.scene) {
    try {
      scene = JSON.parse(row.scene);
    } catch {
      scene = null;
    }
  }
  return {
    id: row.id,
    name: row.name,
    format: row.format,
    entry: row.entry_file,
    entry_url: `${base}/files/${row.entry_file.split("/").map(encodeURIComponent).join("/")}`,
    files_base: `${base}/files/`,
    files,
    total_bytes: row.total_bytes,
    thumb_url: row.has_thumb ? `${base}/thumb?v=${encodeURIComponent(row.updated_at)}` : null,
    created_by: row.created_by,
    created_by_name: row.created_by_name,
    created_at: row.created_at,
    updated_at: row.updated_at,
    can_edit: canEdit(row, profile),
    ...(withScene ? { scene } : {}),
  };
}

const IMAGE_SIGS: [string, number[]][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
];

function thumbType(bytes: Uint8Array): string | null {
  for (const [mime, sig] of IMAGE_SIGS) if (sig.every((b, i) => bytes[i] === b)) return mime;
  const ascii = (at: number, s: string) => [...s].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  return ascii(0, "RIFF") && ascii(8, "WEBP") ? "image/webp" : null;
}

async function loadRow(db: D1Database, id: string): Promise<ModelRow | null> {
  return db.prepare(`${SELECT} WHERE m.id = ?`).bind(id).first<ModelRow>();
}

async function createModel(request: Request, env: ModelsEnv & { RENDERS: R2Bucket }, profile: SessionProfile): Promise<Response> {
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > MAX_MODEL_BYTES + 2 * 1024 * 1024) {
    return json({ error: `Models can be up to ${Math.round(MAX_MODEL_BYTES / 1024 / 1024)} MB in total` }, 413);
  }
  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: "Send the model as multipart form data" }, 400);

  const uploads = (form.getAll("file") as unknown[]).filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in (f as object));
  if (!uploads.length) return json({ error: "Add at least one model file" }, 400);
  if (uploads.length > MAX_MODEL_FILES) return json({ error: `A model can have up to ${MAX_MODEL_FILES} files` }, 400);

  let paths: unknown[];
  try {
    const raw = form.get("paths");
    paths = typeof raw === "string" ? (JSON.parse(raw) as unknown[]) : [];
  } catch {
    return json({ error: "paths must be a JSON list of file paths" }, 400);
  }

  const files: { name: string; type: ModelFileType; bytes: Uint8Array }[] = [];
  let total = 0;
  for (let i = 0; i < uploads.length; i++) {
    const upload = uploads[i];
    const name = safeModelPath(Array.isArray(paths) && typeof paths[i] === "string" ? paths[i] : upload.name);
    if (!name) return json({ error: `“${upload.name}” is not a usable file name` }, 400);
    if (files.some((f) => f.name.toLowerCase() === name.toLowerCase())) return json({ error: `“${name}” is listed twice` }, 400);
    total += upload.size;
    if (total > MAX_MODEL_BYTES) {
      return json({ error: `Models can be up to ${Math.round(MAX_MODEL_BYTES / 1024 / 1024)} MB in total` }, 413);
    }
    const bytes = new Uint8Array(await upload.arrayBuffer());
    const type = detectModelFile(extensionOf(name) === "gltf" ? bytes : bytes.subarray(0, 4096), name);
    if (!type) {
      return json(
        { error: `“${name}” is not a supported model file (GLB, glTF, USDZ, FBX, OBJ, STL or PLY, with their .bin, .mtl and textures)` },
        415,
      );
    }
    files.push({ name, type, bytes });
  }

  const wanted = form.get("entry");
  const entry = pickEntry(files, typeof wanted === "string" ? safeModelPath(wanted) : null);
  if (!entry) return json({ error: "None of these files is a model (GLB, glTF, USDZ, FBX, OBJ, STL or PLY)" }, 415);
  const entryType = files.find((f) => f.name === entry)!.type;

  let scene: string | null = null;
  const sceneRaw = form.get("scene");
  if (typeof sceneRaw === "string" && sceneRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(sceneRaw);
    } catch {
      return json({ error: "scene must be JSON" }, 400);
    }
    const cleaned = cleanScene(parsed);
    if (cleaned === undefined) return json({ error: "scene must be a JSON object under 256 KB" }, 400);
    scene = cleaned;
  }

  const thumbFile = form.get("thumb") as unknown;
  let thumb: { bytes: Uint8Array; mime: string } | null = null;
  if (thumbFile && typeof thumbFile === "object" && "arrayBuffer" in (thumbFile as object)) {
    const bytes = new Uint8Array(await (thumbFile as File).arrayBuffer());
    const mime = thumbType(bytes);
    if (!mime || bytes.byteLength > MAX_THUMB_BYTES) return json({ error: "The thumbnail must be a PNG, JPEG or WebP under 1 MB" }, 400);
    thumb = { bytes, mime };
  }

  const id = crypto.randomUUID();
  const keys = modelKeys(id);
  const written: string[] = [];
  try {
    for (const f of files) {
      await env.RENDERS.put(keys.file(f.name), f.bytes, { httpMetadata: { contentType: f.type.mime } });
      written.push(keys.file(f.name));
    }
    if (thumb) {
      await env.RENDERS.put(keys.thumb, thumb.bytes, { httpMetadata: { contentType: thumb.mime } });
      written.push(keys.thumb);
    }
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO studio_models (id, name, format, entry_file, files, total_bytes, scene, has_thumb, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        cleanModelName(form.get("name"), entry.split("/").pop()!.replace(/\.[^.]+$/, "")),
        entryType.model!,
        entry,
        JSON.stringify(files.map((f) => ({ path: f.name, bytes: f.bytes.byteLength }))),
        total,
        scene,
        thumb ? 1 : 0,
        profile.id,
        now,
        now,
      )
      .run();
  } catch (err) {
    if (written.length) await env.RENDERS.delete(written).catch(() => undefined);
    throw err;
  }
  const row = await loadRow(env.DB, id);
  return json({ model: present(row!, profile, true) }, 201);
}

/** Routes under /api/models; null when the path is not one of them. */
export async function handleModelsApi(
  request: Request,
  env: ModelsEnv,
  url: URL,
  profile: SessionProfile,
): Promise<Response | null> {
  const m = /^\/api\/models(?:\/([A-Za-z0-9-]+)(?:\/(files|thumb)(?:\/(.+))?)?)?\/?$/.exec(url.pathname);
  if (!m) return null;
  const [, id, section, rest] = m;
  const method = request.method;
  const db = env.DB;

  if (!id) {
    if (method === "GET") {
      const rows = await db.prepare(`${SELECT} ORDER BY m.updated_at DESC LIMIT 200`).all<ModelRow>();
      return json({ models: (rows.results ?? []).map((r) => present(r, profile, false)) });
    }
    if (method === "POST") {
      if (!env.RENDERS) return json({ error: "File storage is not set up in this environment" }, 503);
      return createModel(request, env as ModelsEnv & { RENDERS: R2Bucket }, profile);
    }
    return json({ error: "Method not allowed" }, 405);
  }

  const row = await loadRow(db, id);
  if (!row) return json({ error: "Model not found" }, 404);
  const keys = modelKeys(id);

  if (section === "files") {
    if (method !== "GET" && method !== "HEAD") return json({ error: "Method not allowed" }, 405);
    let path: string | null = null;
    try {
      path = safeModelPath(decodeURIComponent(rest ?? ""));
    } catch {
      path = null;
    }
    // Only files recorded for this model; never an arbitrary key under the prefix.
    const listed = (JSON.parse(row.files) as { path: string }[]).some((f) => f.path === path);
    if (!path || !listed || !env.RENDERS) return json({ error: "File not found" }, 404);
    const object = await env.RENDERS.get(keys.file(path));
    if (!object) return json({ error: "File not found" }, 404);
    const headers = modelServeHeaders(path, object.httpEtag);
    if (request.headers.get("If-None-Match") === object.httpEtag) return new Response(null, { status: 304, headers });
    return new Response(method === "HEAD" ? null : object.body, { headers });
  }

  if (section === "thumb") {
    if (rest) return json({ error: "Not found" }, 404);
    if (method === "GET") {
      if (!row.has_thumb || !env.RENDERS) return json({ error: "No thumbnail" }, 404);
      const object = await env.RENDERS.get(keys.thumb);
      if (!object) return json({ error: "No thumbnail" }, 404);
      return new Response(object.body, {
        headers: {
          "Content-Type": object.httpMetadata?.contentType ?? "image/png",
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (method === "PUT") {
      if (!canEdit(row, profile)) return json({ error: "Only the person who saved this model or an Admin can change it" }, 403);
      if (!env.RENDERS) return json({ error: "File storage is not set up in this environment" }, 503);
      const bytes = new Uint8Array(await request.arrayBuffer());
      const mime = thumbType(bytes);
      if (!mime || bytes.byteLength > MAX_THUMB_BYTES) return json({ error: "The thumbnail must be a PNG, JPEG or WebP under 1 MB" }, 400);
      await env.RENDERS.put(keys.thumb, bytes, { httpMetadata: { contentType: mime } });
      await db.prepare("UPDATE studio_models SET has_thumb = 1, updated_at = ? WHERE id = ?").bind(new Date().toISOString(), id).run();
      return json({ model: present((await loadRow(db, id))!, profile, false) });
    }
    return json({ error: "Method not allowed" }, 405);
  }

  if (method === "GET") return json({ model: present(row, profile, true) });

  if (method === "PATCH") {
    if (!canEdit(row, profile)) return json({ error: "Only the person who saved this model or an Admin can change it" }, 403);
    const body = (await request.json().catch(() => null)) as { name?: unknown; scene?: unknown } | null;
    if (!body || typeof body !== "object") return json({ error: "Send JSON with name and / or scene" }, 400);
    const sets: string[] = [];
    const binds: (string | null)[] = [];
    if ("name" in body) {
      const name = cleanModelName(body.name, "");
      if (!name) return json({ error: "The name can't be empty" }, 400);
      sets.push("name = ?");
      binds.push(name);
    }
    if ("scene" in body) {
      const scene = cleanScene(body.scene);
      if (scene === undefined) return json({ error: "scene must be a JSON object under 256 KB" }, 400);
      sets.push("scene = ?");
      binds.push(scene);
    }
    if (!sets.length) return json({ error: "Nothing to change" }, 400);
    await db
      .prepare(`UPDATE studio_models SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`)
      .bind(...binds, new Date().toISOString(), id)
      .run();
    return json({ model: present((await loadRow(db, id))!, profile, true) });
  }

  if (method === "DELETE") {
    if (!canEdit(row, profile)) return json({ error: "Only the person who saved this model or an Admin can delete it" }, 403);
    const paths = (JSON.parse(row.files) as { path: string }[]).map((f) => keys.file(f.path));
    if (env.RENDERS) await env.RENDERS.delete([...paths, keys.thumb]);
    await db.prepare("DELETE FROM studio_models WHERE id = ?").bind(id).run();
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}
