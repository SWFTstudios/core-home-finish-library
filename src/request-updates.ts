/**
 * The change log of a sent render request, and the updates that tell everyone on it. Edits save to the
 * one shared request straight away; each save after sending records what changed (merged with earlier
 * changes nobody has been told about yet). Sending an update stamps those changes and notifies
 * everyone linked: the preparer, the people it was sent to, and whoever is assigned an item.
 * Spec: docs/15-render-request-v2.md (phase 14).
 */
import type { Notifier } from "./notify.ts";
import {
  changeLine,
  describeRequest,
  diffDescriptions,
  mergePending,
  summarizeChanges,
  updateRecipients,
  type Change,
  type Description,
  type PendingChange,
} from "./request-changes.ts";
import { loadRequestTree } from "./request-items.ts";

export const MAX_UPDATE_NOTE = 1000;
/** Updates listed on a request; older ones are still stored. */
const UPDATE_HISTORY = 30;

/** The request as it is now, in labelled values. */
export async function describeNow(db: D1Database, requestId: string): Promise<Description | null> {
  const [row, tree] = await Promise.all([
    db.prepare("SELECT * FROM render_requests WHERE id = ?").bind(requestId).first<Record<string, unknown>>(),
    loadRequestTree(db, requestId),
  ]);
  return row ? describeRequest(row, tree) : null;
}

async function loadPending(db: D1Database, requestId: string): Promise<(PendingChange & { changed_at: string; changed_by_name: string | null })[]> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.change_key, c.item_id, c.item_name, c.label, c.old_value, c.new_value, c.changed_at,
              p.full_name AS changed_by_name
       FROM request_changes c LEFT JOIN profiles p ON p.id = c.changed_by
       WHERE c.request_id = ? AND c.update_id IS NULL ORDER BY c.changed_at, c.rowid`,
    )
    .bind(requestId)
    .all<PendingChange & { changed_at: string; changed_by_name: string | null }>();
  return results ?? [];
}

/** Record what a save changed, folded into the changes not yet sent. */
export async function recordChanges(
  db: D1Database,
  requestId: string,
  profileId: string,
  before: Description,
  after: Description,
): Promise<number> {
  const changes = diffDescriptions(before, after);
  if (!changes.length) return 0;
  const plan = mergePending(await loadPending(db, requestId), changes);
  const now = new Date().toISOString();
  await db.batch([
    ...plan.inserts.map((c) =>
      db
        .prepare(
          `INSERT INTO request_changes (id, request_id, change_key, item_id, item_name, label, old_value, new_value, changed_by, changed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(crypto.randomUUID(), requestId, c.change_key, c.item_id, c.item_name, c.label, c.old_value, c.new_value, profileId, now),
    ),
    ...plan.updates.map((u) =>
      db
        .prepare("UPDATE request_changes SET new_value = ?, item_name = ?, changed_by = ?, changed_at = ? WHERE id = ?")
        .bind(u.new_value, u.item_name, profileId, now, u.id),
    ),
    ...plan.deletes.map((id) => db.prepare("DELETE FROM request_changes WHERE id = ?").bind(id)),
  ]);
  return changes.length;
}

/** Everyone who hears about an update, besides the sender. */
async function recipients(db: D1Database, requestId: string, senderEmail: string): Promise<string[]> {
  const [people, preparer, assignees] = await Promise.all([
    db.prepare("SELECT email FROM request_people WHERE request_id = ?").bind(requestId).all<{ email: string }>(),
    db
      .prepare("SELECT p.email FROM render_requests r JOIN profiles p ON p.id = r.requested_by WHERE r.id = ?")
      .bind(requestId)
      .first<{ email: string }>(),
    db
      .prepare("SELECT DISTINCT p.email FROM request_items i JOIN profiles p ON p.id = i.assignee_id WHERE i.request_id = ?")
      .bind(requestId)
      .all<{ email: string }>(),
  ]);
  return updateRecipients(people.results ?? [], preparer?.email ?? null, (assignees.results ?? []).map((a) => a.email), senderEmail);
}

const withLine = <T extends Change>(c: T) => ({ ...c, line: changeLine(c) });

/** GET /changes: changes not sent yet (for editors) and the updates sent so far. */
export async function loadChanges(db: D1Database, requestId: string, opts: { pending: boolean; email: string }) {
  const [pending, updates, changes] = await Promise.all([
    opts.pending ? loadPending(db, requestId) : Promise.resolve([]),
    db
      .prepare(
        `SELECT u.id, u.note, u.change_count, u.notified, u.sent_at, u.sent_by, p.full_name AS sent_by_name
         FROM request_updates u LEFT JOIN profiles p ON p.id = u.sent_by
         WHERE u.request_id = ? ORDER BY u.sent_at DESC, u.rowid DESC LIMIT ${UPDATE_HISTORY}`,
      )
      .bind(requestId)
      .all<{ id: string; note: string | null; change_count: number; notified: number; sent_at: string; sent_by: string | null; sent_by_name: string | null }>(),
    db
      .prepare(
        `SELECT id, update_id, change_key, item_id, item_name, label, old_value, new_value
         FROM request_changes WHERE request_id = ? AND update_id IS NOT NULL ORDER BY changed_at, rowid`,
      )
      .bind(requestId)
      .all<Change & { id: string; update_id: string }>(),
  ]);
  const byUpdate = new Map<string, Change[]>();
  for (const c of changes.results ?? []) byUpdate.set(c.update_id, [...(byUpdate.get(c.update_id) ?? []), c]);
  return {
    pending: pending.map(withLine),
    recipients: opts.pending ? (await recipients(db, requestId, opts.email)).length : undefined,
    updates: (updates.results ?? []).map((u) => ({
      ...u,
      lines: (byUpdate.get(u.id) ?? []).map(changeLine),
    })),
  };
}

/**
 * POST /updates: stamp the changes not yet sent with a new update and tell everyone linked. A note
 * alone is fine too ("Renders can wait until Monday").
 */
export async function sendUpdate(
  db: D1Database,
  requestId: string,
  sender: { id: string; email: string },
  note: string | null,
  notify: Notifier,
): Promise<{ error: string; status: number } | { update: { id: string; change_count: number; notified: number; lines: string[] } }> {
  const pending = await loadPending(db, requestId);
  if (!pending.length && !note) return { error: "Nothing has changed since the last update. Add a note to send one anyway.", status: 400 };
  const id = crypto.randomUUID();
  const emails = await recipients(db, requestId, sender.email);
  await db.batch([
    db
      .prepare("INSERT INTO request_updates (id, request_id, sent_by, note, change_count, notified, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, requestId, sender.id, note, pending.length, emails.length, new Date().toISOString()),
    ...pending.map((c) => db.prepare("UPDATE request_changes SET update_id = ? WHERE id = ?").bind(id, c.id)),
  ]);
  const lines = summarizeChanges(pending);
  await notify(emails.map((email) => ({ kind: "updated" as const, email, requestId, note, lines })));
  return { update: { id, change_count: pending.length, notified: emails.length, lines: pending.map(changeLine) } };
}
