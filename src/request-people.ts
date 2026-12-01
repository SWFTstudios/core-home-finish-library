/**
 * Sending a render request to named people, and the notification emails that go with it. No I/O,
 * so it is unit tested in Node and reused by the Worker. Spec: docs/15-render-request-v2.md (phase 11).
 *
 * People are kept by email, so someone who has never signed in can be invited: when they first sign
 * in with that address, the request is already theirs to open.
 */
import { isAllowedEmail, normalizeEmail } from "./auth-policy.ts";
import { ACCESS_LEVELS, isAccessLevel, type AccessLevel } from "./request-access.ts";

export const MAX_PEOPLE = 50;

export interface Person {
  email: string;
  level: AccessLevel;
}

/** The people list sent with PUT /people: valid company addresses, a level each (default edit), no repeats. */
export function cleanPeople(input: unknown, domain: string): { value: Person[]; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(input)) return { value: [], errors: ["people must be a list"] };
  if (input.length > MAX_PEOPLE) return { value: [], errors: [`A request can go to up to ${MAX_PEOPLE} people`] };
  const byEmail = new Map<string, Person>();
  for (const entry of input) {
    const raw = typeof entry === "string" ? entry : (entry as { email?: unknown })?.email;
    const email = normalizeEmail(raw);
    if (!email) {
      errors.push(`Not an email address: ${String(raw ?? "")}`);
      continue;
    }
    if (!isAllowedEmail(email, domain)) {
      errors.push(`Only @${domain} addresses can be added: ${email}`);
      continue;
    }
    const levelIn = typeof entry === "object" && entry ? (entry as { level?: unknown }).level : undefined;
    if (levelIn !== undefined && !isAccessLevel(levelIn)) {
      errors.push(`Unknown access level for ${email}: ${String(levelIn)}`);
      continue;
    }
    byEmail.set(email, { email, level: (levelIn as AccessLevel | undefined) ?? "edit" });
  }
  return { value: [...byEmail.values()], errors };
}

/** Who is new, who was removed, and whose level changed. */
export function diffPeople(before: readonly Person[], after: readonly Person[]) {
  const old = new Map(before.map((p) => [p.email, p.level]));
  const next = new Map(after.map((p) => [p.email, p.level]));
  return {
    added: after.filter((p) => !old.has(p.email)),
    removed: before.filter((p) => !next.has(p.email)),
    changed: after.filter((p) => old.has(p.email) && old.get(p.email) !== p.level),
  };
}

const RANK: Record<AccessLevel, number> = { view: 1, comment: 2, edit: 3 };

/** The higher of two access levels (either may be missing). */
export function maxLevel(a: AccessLevel | null | undefined, b: AccessLevel | null | undefined): AccessLevel | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return RANK[a] >= RANK[b] ? a : b;
}

export const NOTIFICATION_KINDS = ["sent", "added", "assigned", "needs_info", "changes", "updated"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * One notification per person per request for "sent" and "added", so a retried submit or a re-saved
 * people list never emails twice. Other kinds can repeat (each is a new event).
 */
export function dedupeKey(kind: NotificationKind, requestId: string, email: string): string | null {
  return kind === "sent" || kind === "added" ? `${kind === "added" ? "sent" : kind}:${requestId}:${email}` : null;
}

export interface EmailContext {
  kind: NotificationKind;
  requestTitle: string;
  requestUrl: string;
  signInUrl: string;
  actorName: string | null;
  itemName?: string | null;
  dueDate?: string | null;
  /** The person has never signed in, so the email invites them. */
  invited: boolean;
  note?: string | null;
  /** For "updated": what changed, a line each. */
  changes?: string[];
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** The words of each notification: a subject, a few lines, and where the button goes. */
export function notificationCopy(ctx: EmailContext): { subject: string; lines: string[]; button: string; url: string } {
  const who = ctx.actorName?.trim() || "Someone at Core Home";
  const title = `"${ctx.requestTitle}"`;
  const due = ctx.dueDate ? `It's due ${ctx.dueDate}.` : null;
  const item = ctx.itemName ? `"${ctx.itemName}"` : "an item";
  const url = ctx.invited ? ctx.signInUrl : ctx.requestUrl;
  const signIn = ctx.invited
    ? "You haven't used the Core Home Finish Library yet. Sign in with your Core Home email address and it'll be waiting in your requests."
    : null;
  switch (ctx.kind) {
    case "sent":
    case "added":
      return {
        subject: ctx.invited ? `${who} invited you to a render request: ${ctx.requestTitle}` : `${who} sent you a render request: ${ctx.requestTitle}`,
        lines: [`${who} ${ctx.kind === "sent" ? "sent you" : "added you to"} the render request ${title}.`, due, signIn].filter(Boolean) as string[],
        button: ctx.invited ? "Sign in to see it" : "Open the request",
        url,
      };
    case "assigned":
      return {
        subject: `${who} assigned you ${ctx.itemName ?? "an item"} in ${ctx.requestTitle}`,
        lines: [`${who} assigned you ${item} in ${title}.`, due, signIn].filter(Boolean) as string[],
        button: ctx.invited ? "Sign in to see it" : "Open the item",
        url,
      };
    case "needs_info":
      return {
        subject: `Question about ${ctx.itemName ?? ctx.requestTitle}`,
        lines: [`${who} asked a question about ${item} in ${title}:`, ctx.note ? `"${ctx.note}"` : null].filter(Boolean) as string[],
        button: "Answer it",
        url,
      };
    case "updated":
      return {
        subject: `${who} updated ${ctx.requestTitle}`,
        lines: [
          `${who} updated the render request ${title}${ctx.changes?.length ? ":" : "."}`,
          ...(ctx.changes ?? []).map((c) => `• ${c}`),
          ctx.note ? `${who.split(" ")[0]} added: "${ctx.note}"` : null,
          signIn,
        ].filter(Boolean) as string[],
        button: ctx.invited ? "Sign in to see it" : "See what changed",
        url,
      };
    case "changes":
      return {
        subject: `Changes requested: ${ctx.itemName ?? ctx.requestTitle}`,
        lines: [`${who} asked for changes to ${item} in ${title}:`, ctx.note ? `"${ctx.note}"` : null].filter(Boolean) as string[],
        button: "Open the item",
        url,
      };
  }
}

/** The email itself, in the same style as the sign-in code email. */
export function notificationEmail(ctx: EmailContext): { subject: string; text: string; html: string } {
  const c = notificationCopy(ctx);
  return {
    subject: c.subject,
    text: [...c.lines, "", `${c.button}: ${c.url}`].join("\n"),
    html: `<!doctype html><html><body style="margin:0;background:#f4f6fb;font-family:Inter,Segoe UI,Arial,sans-serif;color:#111c2d">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:12px;padding:32px">
<tr><td style="font-size:18px;font-weight:600;padding-bottom:24px">Core Home</td></tr>
${c.lines.map((l) => `<tr><td style="font-size:16px;line-height:24px;padding-bottom:12px">${esc(l)}</td></tr>`).join("\n")}
<tr><td style="padding:16px 0 8px"><a href="${esc(c.url)}" style="display:inline-block;background:#1d1b18;color:#fcfbf8;text-decoration:none;padding:12px 20px;border-radius:6px;font-size:15px">${esc(c.button)}</a></td></tr>
<tr><td style="font-size:13px;line-height:20px;color:#434655;padding-top:8px">Or paste this link into your browser: ${esc(c.url)}</td></tr>
</table></td></tr></table></body></html>`,
  };
}

export { ACCESS_LEVELS };
