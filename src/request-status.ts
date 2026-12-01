/**
 * Who may move a render request item along, and how the request's status follows its items.
 * No I/O, so it is unit tested in Node and reused by the Worker. Spec: docs/15-render-request-v2.md.
 *
 * Item flow: Not Started → In Progress → (Needs Info ↔ In Progress) → Ready for Review →
 * Approved, or Changes Requested → In Progress → … ID (the render team) moves items up to Ready for
 * Review; the person who prepared the request approves them or asks for changes.
 */
import { canManageAccess, type AccessLevel, type Viewer } from "./request-access.ts";

export const ITEM_FLOW = ["Not Started", "In Progress", "Needs Info", "Ready for Review", "Changes Requested", "Approved"] as const;
export type ItemStatus = (typeof ITEM_FLOW)[number];

/** What the viewer is to this request. Admins count as the preparer, with every right. */
export type Role = "preparer" | "renderer" | "commenter" | "viewer";

export function roleFor(viewer: Viewer, requestedBy: string | null, level: AccessLevel | null): Role {
  if (canManageAccess(viewer, requestedBy)) return "preparer";
  if (level === "edit") return "renderer";
  if (level === "comment") return "commenter";
  return "viewer";
}

const RENDER_TEAM_SETS: readonly string[] = ["Not Started", "In Progress", "Needs Info", "Ready for Review"];

/** Null when the change is allowed, otherwise why not (shown to the person). */
export function itemStatusChange(role: Role, isAdmin: boolean, from: string | null, to: string): string | null {
  const current = from ?? "Not Started";
  if (!(ITEM_FLOW as readonly string[]).includes(to)) return `status must be one of ${ITEM_FLOW.join(", ")}`;
  if (current === to || isAdmin) return null;
  if (role === "renderer") {
    if (current === "Approved") return "This item is approved; only the person who prepared the request can reopen it";
    if (!RENDER_TEAM_SETS.includes(to)) return "Only the person who prepared the request can approve items or ask for changes";
    return null;
  }
  if (role === "preparer") {
    if (to === "Approved") return current === "Ready for Review" ? null : "Approve an item once the render team marks it ready for review";
    if (to === "Changes Requested") {
      return current === "Ready for Review" || current === "Approved" ? null : "Ask for changes once the render team marks it ready for review";
    }
    return "The render team moves items along; you can approve them or ask for changes";
  }
  return "You can view this request but not change it";
}

/**
 * Null when the assignment is allowed. The render team can take an item or let it go; the preparer
 * can hand it to anyone who can edit the request (the server checks that part).
 */
export function assigneeChange(role: Role, isAdmin: boolean, viewerId: string, current: string | null, to: string | null): string | null {
  if (current === to || isAdmin || role === "preparer") return null;
  if (role !== "renderer") return "You can view this request but not change it";
  if (to !== null && to !== viewerId) return "You can assign items to yourself; the person who prepared the request can assign anyone";
  if (to === viewerId && current !== null) return "Someone else has this item; ask them or the person who prepared the request";
  if (to === null && current !== null && current !== viewerId) return "Only the person it's assigned to can unassign it";
  return null;
}

/** The request's stored status, following its items once submitted. */
export function rollUpStatus(current: string, itemStatuses: readonly (string | null)[]): string {
  if (current === "Draft" || !itemStatuses.length) return current;
  const statuses = itemStatuses.map((s) => s ?? "Not Started");
  if (statuses.every((s) => s === "Approved")) return "Delivered";
  if (statuses.includes("Changes Requested")) return "Revision Requested";
  if (statuses.some((s) => s !== "Not Started")) return "In Progress";
  return "Submitted";
}

/**
 * What to call the request on screen: "Archived" when archived, and "In Review" while everything
 * not yet approved is waiting on the preparer.
 */
export function displayStatus(status: string, itemStatuses: readonly (string | null)[], archivedAt: string | null = null): string {
  if (archivedAt) return "Archived";
  if (status !== "In Progress") return status;
  const open = itemStatuses.filter((s) => s !== "Approved");
  return open.length && open.every((s) => s === "Ready for Review") ? "In Review" : status;
}

/** Statuses a person sets on the request by hand; the rest follow the items. */
export const MANUAL_REQUEST_STATUSES = ["Draft", "Submitted"] as const;
