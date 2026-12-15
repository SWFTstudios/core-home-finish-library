/**
 * Feedback notes: the widget on every page posts here. A note is saved in D1 (tables made by
 * migration 016, and created on first use if it hasn't been run), its screenshots go to R2 under
 * reviews/feedback/<year-month>/<note id>/, and an email goes to FEEDBACK_EMAILS. Developers review
 * the saved notes at /dev/feedback/. Spec: docs/19-feedback-notes.md.
 *
 *   POST  /api/feedback                      send a note (multipart: title, details, kind, page_path, page_title, viewport, files)
 *   GET   /api/dev/feedback                  developers: notes with their files, newest first (?status=, ?page=)
 *   PATCH /api/dev/feedback/:id              developers: set status (new, reviewed, planned, done, wontfix) and a review note
 *   GET   /api/dev/feedback/files/:id        developers: one attached file
 */
import type { SessionProfile } from "./auth.ts";
import { detectFileType, safeFilename, serveHeaders, typeForMime } from "./request-files.ts";

interface FeedbackEnv {
  DB: D1Database;
  RENDERS?: R2Bucket;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  /** Who gets each note by email (comma separated); empty turns the emails off. */
  FEEDBACK_EMAILS?: string;
  APP_ORIGIN?: string;
}

const MAX_FILES = 6;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TITLE = 120;
const MAX_DETAILS = 5000;
const NOTES_PER_HOUR = 20;
const KINDS = ["bug", "idea", "confusing", "other"] as const;
const STATUSES = ["new", "reviewed", "planned", "done", "wontfix"] as const;
const FEEDBACK_FOLDER = "reviews/feedback";
const DEFAULT_ORIGIN = "https://core-home-finish-library.elombe.workers.dev";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: JSON_HEADERS });

const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
// eslint-disable-next-line no-control-regex
const multiLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) : "");

/** A path on this site, never a full address, so a note can't point the reviewer elsewhere. */
export function cleanPagePath(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  return s.startsWith("/") && !s.startsWith("//") && !/[\s\\]/.test(s) ? s.slice(0, 300) : "/";
}

interface CleanNote {
  title: string;
  details: string;
  kind: (typeof KINDS)[number];
  pagePath: string;
  pageTitle: string;
  viewport: string;
}

/** The text fields of a note, cleaned; errors say what's missing. */
export function cleanNote(form: FormData): { value: CleanNote; errors: string[] } {
  const details = multiLine(form.get("details"), MAX_DETAILS);
  let title = oneLine(form.get("title"), MAX_TITLE);
  const errors: string[] = [];
  if (!title && details) title = oneLine(details, 60);
  if (!title) errors.push("Add a title for your note.");
  const kind = KINDS.find((k) => k === form.get("kind")) ?? "other";
  const viewport = /^\d{2,5}x\d{2,5}$/.test(String(form.get("viewport"))) ? String(form.get("viewport")) : "";
  return { value: { title, details, kind, pagePath: cleanPagePath(form.get("page_path")), pageTitle: oneLine(form.get("page_title"), 120), viewport }, errors };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const KIND_LABEL: Record<string, string> = { bug: "Something's broken", idea: "Idea", confusing: "Confusing", other: "Other" };

interface NoteEmailInput {
  id: string;
  note: CleanNote;
  from: { name: string | null; email: string; team: string | null };
  origin: string;
  files: { id: string; filename: string; bytes: number }[];
  at: string;
}

/** The email: a clear title, where it's from, and what they wrote, with links to their files. */
export function noteEmail(i: NoteEmailInput): { subject: string; text: string; html: string } {
  const where = i.note.pageTitle ? `${i.note.pageTitle} (${i.note.pagePath})` : i.note.pagePath;
  const who = [i.from.name, i.from.team].filter(Boolean).join(", ");
  const from = who ? `${who} <${i.from.email}>` : i.from.email;
  const pageUrl = `${i.origin}${i.note.pagePath}`;
  const reviewUrl = `${i.origin}/dev/feedback/?note=${encodeURIComponent(i.id)}`;
  const fileUrl = (f: { id: string }) => `${i.origin}/api/dev/feedback/files/${f.id}`;
  const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const subject = `[Core Feedback] ${i.note.title} (${where.split(" (")[0]})`.slice(0, 200);

  const text = [
    `Title: ${i.note.title}`,
    `Type: ${KIND_LABEL[i.note.kind]}`,
    `From: ${from}`,
    `Page: ${where}`,
    `Page link: ${pageUrl}`,
    i.note.viewport ? `Screen: ${i.note.viewport}` : "",
    `Sent: ${i.at}`,
    "",
    "Details:",
    i.note.details || "(no details written)",
    "",
    i.files.length ? `Files (${i.files.length}):\n${i.files.map((f) => `- ${f.filename} (${kb(f.bytes)}): ${fileUrl(f)}`).join("\n")}` : "No files attached.",
    "",
    `Review it in the app (sign in as a developer): ${reviewUrl}`,
  ].filter((l, n, all) => l !== "" || all[n - 1] !== "").join("\n");

  const row = (k: string, v: string) => `<tr><td style="padding:2px 14px 2px 0;color:#6b665d">${k}</td><td style="padding:2px 0">${v}</td></tr>`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;color:#1d1b18;max-width:620px">
<h2 style="font-size:18px;margin:0 0 12px">${esc(i.note.title)}</h2>
<table style="border-collapse:collapse;margin:0 0 16px">${row("Type", esc(KIND_LABEL[i.note.kind]))}${row("From", esc(from))}${row("Page", `<a href="${esc(pageUrl)}">${esc(where)}</a>`)}${i.note.viewport ? row("Screen", esc(i.note.viewport)) : ""}${row("Sent", esc(i.at))}</table>
<p style="white-space:pre-wrap;margin:0 0 16px">${i.note.details ? esc(i.note.details) : "<em>No details written.</em>"}</p>
${i.files.length ? `<p style="margin:0 0 4px"><strong>Files (${i.files.length})</strong></p><ul style="margin:0 0 16px;padding-left:18px">${i.files.map((f) => `<li><a href="${esc(fileUrl(f))}">${esc(f.filename)}</a> (${kb(f.bytes)})</li>`).join("")}</ul>` : ""}
<p style="margin:0"><a href="${esc(reviewUrl)}">Open in the review list</a> (sign in as a developer)</p></div>`;
  return { subject, text, html };
}

function recipients(env: FeedbackEnv): string[] {
  return (env.FEEDBACK_EMAILS ?? "").split(",").map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
}

let tablesReady = false;
const TABLES = [
  `CREATE TABLE IF NOT EXISTS feedback_notes (id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), profile_id TEXT, email TEXT NOT NULL, full_name TEXT, team TEXT, kind TEXT NOT NULL DEFAULT 'other', title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', page_path TEXT NOT NULL DEFAULT '/', page_title TEXT, viewport TEXT, user_agent TEXT, status TEXT NOT NULL DEFAULT 'new', review_note TEXT, reviewed_at TEXT, email_status TEXT)`,
  `CREATE TABLE IF NOT EXISTS feedback_files (id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES feedback_notes(id), filename TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL, r2_key TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_feedback_notes_status ON feedback_notes (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_feedback_files_note ON feedback_files (note_id)`,
];

/** Same tables as migration 016, so a deploy that comes before the migration doesn't lose notes. */
async function ensureTables(db: D1Database): Promise<void> {
  if (tablesReady) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  tablesReady = true;
}

interface NoteRow {
  id: string; created_at: string; email: string; full_name: string | null; team: string | null; kind: string; title: string;
  details: string; page_path: string; page_title: string | null; viewport: string | null; status: string;
  review_note: string | null; reviewed_at: string | null; email_status: string | null;
}
interface FileRow { id: string; note_id: string; filename: string; mime: string; bytes: number }

async function sendNote(env: FeedbackEnv, profile: SessionProfile, form: FormData, request: Request): Promise<Response> {
  const { value: note, errors } = cleanNote(form);
  const files = (form.getAll("files") as unknown[]).filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in (f as object) && (f as File).size > 0);
  if (files.length > MAX_FILES) errors.push(`Attach up to ${MAX_FILES} files.`);
  if (errors.length) return json({ error: errors[0], errors }, 400);
  if (!env.RENDERS && files.length) return json({ error: "File storage isn't available here, so files can't be attached." }, 503);

  const checked: { file: File; bytes: Uint8Array; type: NonNullable<ReturnType<typeof detectFileType>> }[] = [];
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) return json({ error: `${safeFilename(file.name)} is over ${MAX_FILE_BYTES / 1048576} MB. Try a smaller screenshot.` }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = detectFileType(bytes, file.name);
    if (!type?.image) return json({ error: `${safeFilename(file.name)} isn't a PNG, JPG or WebP image.` }, 415);
    checked.push({ file, bytes, type });
  }

  await ensureTables(env.DB);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM feedback_notes WHERE email = ? AND created_at > datetime('now', '-1 hour')").bind(profile.email).first<{ n: number }>();
  if ((recent?.n ?? 0) >= NOTES_PER_HOUR) return json({ error: "That's a lot of notes in an hour. Please try again a little later." }, 429);

  const id = crypto.randomUUID();
  const month = new Date().toISOString().slice(0, 7);
  const stored: { id: string; filename: string; mime: string; bytes: number; key: string }[] = [];
  try {
    for (const { file, bytes, type } of checked) {
      const fileId = crypto.randomUUID();
      const key = `${FEEDBACK_FOLDER}/${month}/${id}/${fileId}.${type.ext}`;
      await env.RENDERS!.put(key, bytes, { httpMetadata: { contentType: type.mime }, customMetadata: { note: id, from: profile.email } });
      stored.push({ id: fileId, filename: safeFilename(file.name, type.ext), mime: type.mime, bytes: bytes.byteLength, key });
    }
  } catch (err) {
    console.error("[feedback] file upload failed", err);
    if (stored.length) await env.RENDERS!.delete(stored.map((s) => s.key)).catch(() => undefined);
    return json({ error: "The files couldn't be saved. Please try again." }, 502);
  }

  const userAgent = oneLine(request.headers.get("User-Agent"), 300);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO feedback_notes (id, profile_id, email, full_name, team, kind, title, details, page_path, page_title, viewport, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, profile.id, profile.email, profile.full_name, profile.team, note.kind, note.title, note.details, note.pagePath, note.pageTitle || null, note.viewport || null, userAgent || null),
    ...stored.map((s) => env.DB.prepare("INSERT INTO feedback_files (id, note_id, filename, mime, bytes, r2_key) VALUES (?, ?, ?, ?, ?, ?)").bind(s.id, id, s.filename, s.mime, s.bytes, s.key)),
  ]);

  // The note is saved; the email is best effort and its result is kept for the review list.
  let emailStatus = "skipped";
  const to = recipients(env);
  if (to.length && env.EMAIL && env.AUTH_EMAIL_FROM) {
    const message = noteEmail({
      id, note, files: stored, at: new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC",
      from: { name: profile.full_name, email: profile.email, team: profile.team },
      origin: env.APP_ORIGIN || DEFAULT_ORIGIN,
    });
    try {
      for (const address of to) await env.EMAIL.send({ from: env.AUTH_EMAIL_FROM, to: address, ...message });
      emailStatus = "sent";
    } catch (err) {
      console.error("[feedback] email failed", err);
      emailStatus = "failed";
    }
  }
  await env.DB.prepare("UPDATE feedback_notes SET email_status = ? WHERE id = ?").bind(emailStatus, id).run();
  return json({ ok: true, id, files: stored.length, emailed: emailStatus === "sent" }, 201);
}

async function listNotes(env: FeedbackEnv, url: URL): Promise<Response> {
  await ensureTables(env.DB);
  const status = STATUSES.find((s) => s === url.searchParams.get("status"));
  const page = url.searchParams.get("page");
  const where: string[] = [];
  const binds: string[] = [];
  if (status) { where.push("status = ?"); binds.push(status); }
  if (page) { where.push("page_path = ?"); binds.push(cleanPagePath(page)); }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const { results: notes } = await env.DB.prepare(`SELECT * FROM feedback_notes ${clause} ORDER BY created_at DESC LIMIT 300`).bind(...binds).all<NoteRow>();
  const { results: files } = notes.length
    ? await env.DB.prepare(`SELECT id, note_id, filename, mime, bytes FROM feedback_files WHERE note_id IN (${notes.map(() => "?").join(",")})`).bind(...notes.map((n) => n.id)).all<FileRow>()
    : { results: [] as FileRow[] };
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM feedback_notes GROUP BY status").all<{ status: string; n: number }>();
  return json({
    notes: notes.map((n) => ({ ...n, files: files.filter((f) => f.note_id === n.id).map((f) => ({ id: f.id, filename: f.filename, mime: f.mime, bytes: f.bytes })) })),
    counts: Object.fromEntries(counts.results.map((c) => [c.status, c.n])),
  });
}

async function updateNote(env: FeedbackEnv, id: string, request: Request): Promise<Response> {
  await ensureTables(env.DB);
  const body = (await request.json().catch(() => null)) as { status?: unknown; review_note?: unknown } | null;
  const status = STATUSES.find((s) => s === body?.status);
  if (!body || (!status && body.review_note === undefined)) return json({ error: "Send a status or a review note." }, 400);
  const sets: string[] = ["reviewed_at = datetime('now')"];
  const binds: (string | null)[] = [];
  if (status) { sets.push("status = ?"); binds.push(status); }
  if (body.review_note !== undefined) { sets.push("review_note = ?"); binds.push(multiLine(body.review_note, 2000) || null); }
  const res = await env.DB.prepare(`UPDATE feedback_notes SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id).run();
  return res.meta.changes ? json({ ok: true }) : json({ error: "Note not found" }, 404);
}

async function serveFile(env: FeedbackEnv, id: string): Promise<Response> {
  await ensureTables(env.DB);
  const row = await env.DB.prepare("SELECT filename, mime, r2_key FROM feedback_files WHERE id = ?").bind(id).first<{ filename: string; mime: string; r2_key: string }>();
  const object = row && env.RENDERS ? await env.RENDERS.get(row.r2_key) : null;
  if (!row || !object) return json({ error: "File not found" }, 404);
  return new Response(object.body, { headers: serveHeaders(typeForMime(row.mime, row.filename), row.filename, object.httpEtag) });
}

/** POST /api/feedback, for anyone signed in. null when the path isn't a feedback route. */
export async function handleFeedbackApi(request: Request, env: FeedbackEnv, url: URL, profile: SessionProfile): Promise<Response | null> {
  if (url.pathname !== "/api/feedback") return null;
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const form = await request.formData().catch(() => null);
  if (!form) return json({ error: "Send the note as a form." }, 400);
  return sendNote(env, profile, form, request);
}

/** /api/dev/feedback…, for developers (the caller has checked). null when the path isn't a feedback route. */
export async function handleFeedbackReviewApi(request: Request, env: FeedbackEnv, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (path === "/api/dev/feedback" && request.method === "GET") return listNotes(env, url);
  const file = /^\/api\/dev\/feedback\/files\/([A-Za-z0-9-]+)$/.exec(path);
  if (file && request.method === "GET") return serveFile(env, file[1]);
  const note = /^\/api\/dev\/feedback\/([A-Za-z0-9-]+)$/.exec(path);
  if (note && request.method === "PATCH") return updateNote(env, note[1], request);
  return null;
}

/** Adds the feedback widget to a page the app serves (HTML only), so every page has it. */
export function withFeedbackWidget(res: Response): Response {
  if (!(res.headers.get("Content-Type") ?? "").includes("text/html")) return res;
  return new HTMLRewriter()
    .on("head", { element: (el) => void el.append('<link rel="stylesheet" href="/css/feedback.css">', { html: true }) })
    .on("body", { element: (el) => void el.append('<script type="module" src="/js/feedback.js"></script>', { html: true }) })
    .transform(res);
}
