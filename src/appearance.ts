/**
 * Appearance: the theme preset (or custom colours) and spacing each person chose in Settings, kept so it
 * follows them to every browser. The table comes from migration 017 and is also created on first use.
 * Spec: docs/21-appearance.md.
 *
 *   GET    /api/me/appearance    the saved settings, or { appearance: null } when nothing is saved
 *   PUT    /api/me/appearance    save { preset, custom?, density }
 *   DELETE /api/me/appearance    forget the saved settings (back to the default look)
 */
import type { SessionProfile } from "./auth.ts";

const JSON_HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: JSON_HEADERS });

const HEX = /^#[0-9a-f]{6}$/i;
const PRESET = /^[a-z][a-z0-9-]{0,23}$/;
const DENSITIES = ["comfortable", "compact"] as const;

interface Appearance {
  /** A preset id from public/js/theme-prefs.js, "custom", or null for the default look. */
  preset: string | null;
  /** Used when preset is "custom": page background, text and accent colours. */
  custom: { bg: string; ink: string; accent: string } | null;
  density: (typeof DENSITIES)[number];
}

/** The settings to store from a request body, or an error message. Colours are lower-cased #rrggbb. */
export function cleanAppearance(body: unknown): { value?: Appearance; error?: string } {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const preset = b.preset == null || b.preset === "" ? null : b.preset;
  if (preset !== null && (typeof preset !== "string" || !PRESET.test(preset))) return { error: "Unknown theme." };
  const density = b.density == null ? "comfortable" : b.density;
  if (!DENSITIES.includes(density as (typeof DENSITIES)[number])) return { error: "Spacing must be comfortable or compact." };
  let custom: Appearance["custom"] = null;
  if (b.custom != null) {
    const c = b.custom as Record<string, unknown>;
    const colours = [c?.bg, c?.ink, c?.accent];
    if (!colours.every((v) => typeof v === "string" && HEX.test(v))) return { error: "Colours must look like #1a2b3c." };
    custom = { bg: (c.bg as string).toLowerCase(), ink: (c.ink as string).toLowerCase(), accent: (c.accent as string).toLowerCase() };
  }
  if (preset === "custom" && !custom) return { error: "Choose the colours for your custom theme." };
  return { value: { preset, custom, density: density as Appearance["density"] } };
}

async function ensureTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS profile_appearance (profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, settings TEXT NOT NULL, updated_at TEXT NOT NULL)",
    )
    .run();
}

export async function handleAppearanceApi(request: Request, db: D1Database, profile: SessionProfile): Promise<Response> {
  await ensureTable(db);
  if (request.method === "GET") {
    const row = await db.prepare("SELECT settings FROM profile_appearance WHERE profile_id = ?").bind(profile.id).first<{ settings: string }>();
    if (!row) return json({ appearance: null });
    try {
      const { value } = cleanAppearance(JSON.parse(row.settings));
      return json({ appearance: value ?? null });
    } catch {
      return json({ appearance: null });
    }
  }
  if (request.method === "PUT") {
    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      /* an empty body is rejected below */
    }
    const { value, error } = cleanAppearance(body);
    if (!value) return json({ error }, 400);
    await db
      .prepare(
        "INSERT INTO profile_appearance (profile_id, settings, updated_at) VALUES (?, ?, ?) ON CONFLICT (profile_id) DO UPDATE SET settings = excluded.settings, updated_at = excluded.updated_at",
      )
      .bind(profile.id, JSON.stringify(value), new Date().toISOString())
      .run();
    return json({ appearance: value });
  }
  if (request.method === "DELETE") {
    await db.prepare("DELETE FROM profile_appearance WHERE profile_id = ?").bind(profile.id).run();
    return json({ appearance: null });
  }
  return json({ error: "Method not allowed" }, 405);
}
