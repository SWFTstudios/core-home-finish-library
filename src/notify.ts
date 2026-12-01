/**
 * Notifications for render requests: a row per person (shown in the app) and an email through the
 * Cloudflare `EMAIL` binding the sign-in codes use. "Sent" and "added" are recorded once per person
 * per request (a unique key), so retries never email twice. From localhost nothing is emailed unless
 * NOTIFY_LOCAL is "1"; the rows are still written.
 */
import { dedupeKey, notificationEmail, type NotificationKind } from "./request-people.ts";

export interface NotifyEnv {
  DB: D1Database;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  /** "1": also send notification emails from localhost (they're skipped there by default). */
  NOTIFY_LOCAL?: string;
}

export interface NotifyEvent {
  kind: NotificationKind;
  email: string;
  requestId: string;
  itemId?: string | null;
  note?: string | null;
  /** For "updated": what changed, a line each (already shortened). */
  lines?: string[];
}

/** Bound to one request and the person acting; handed to the item routes. */
export type Notifier = (events: NotifyEvent[]) => Promise<void>;

function isLocal(origin: string): boolean {
  const host = new URL(origin).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

function shortDate(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function createNotifier(env: NotifyEnv, origin: string, actor: { id: string; full_name: string | null; email: string }): Notifier {
  return async (events) => {
    const db = env.DB;
    // Nobody is told about their own action.
    const list = events.filter((e) => e.email && e.email !== actor.email);
    if (!list.length) return;
    const canEmail = !!env.EMAIL && !!env.AUTH_EMAIL_FROM && (!isLocal(origin) || env.NOTIFY_LOCAL === "1");

    await Promise.all(
      list.map(async (e) => {
        const id = crypto.randomUUID();
        const res = await db
          .prepare(
            `INSERT OR IGNORE INTO notifications (id, email, kind, request_id, item_id, actor_id, note, dedupe_key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, e.email, e.kind, e.requestId, e.itemId ?? null, actor.id, e.note ?? null, dedupeKey(e.kind, e.requestId, e.email))
          .run();
        if (!res.meta.changes) return; // already told

        const ctx = await db
          .prepare(
            `SELECT r.title, r.deadline,
                    (SELECT i.name FROM request_items i WHERE i.id = ?2) AS item_name,
                    (SELECT p.last_sign_in_at FROM profiles p WHERE p.email = ?3) AS signed_in
             FROM render_requests r WHERE r.id = ?1`,
          )
          .bind(e.requestId, e.itemId ?? null, e.email)
          .first<{ title: string; deadline: string | null; item_name: string | null; signed_in: string | null }>();
        if (!ctx) return;
        const path = e.itemId ? `/requests/${e.requestId}/items/${e.itemId}` : `/requests/${e.requestId}`;
        const message = notificationEmail({
          kind: e.kind,
          requestTitle: ctx.title,
          requestUrl: `${origin}${path}`,
          signInUrl: `${origin}/login/?next=${encodeURIComponent(path)}`,
          actorName: actor.full_name,
          itemName: ctx.item_name,
          dueDate: shortDate(ctx.deadline),
          invited: !ctx.signed_in,
          note: e.note ?? null,
          changes: e.lines,
        });

        let status = "skipped";
        if (canEmail) {
          try {
            await env.EMAIL!.send({ from: env.AUTH_EMAIL_FROM!, to: e.email, ...message });
            status = "sent";
          } catch (err) {
            console.error("[notify] email failed", e.kind, err);
            status = "failed";
          }
        } else {
          // eslint-disable-next-line no-console -- local/preview runs have no email binding; this is the only trace
          console.log(`[notify] ${e.kind} → ${e.email} (not emailed here): ${message.subject}`);
        }
        // A failed email frees its key, so the next save or submit tries that person again.
        await db
          .prepare(
            `UPDATE notifications SET email_status = ?, emailed_at = ?,
               dedupe_key = CASE WHEN ? = 'failed' THEN NULL ELSE dedupe_key END WHERE id = ?`,
          )
          .bind(status, status === "sent" ? new Date().toISOString() : null, status, id)
          .run();
      }),
    );
  };
}
