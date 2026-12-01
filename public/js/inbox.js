/**
 * Inbox (/inbox/): what needs the signed-in person, a timeline of due and meeting dates,
 * notifications, and their render requests. One call (GET /api/inbox); logic in inbox-model.js.
 */
import { greetingFor, rowStatus } from "./dashboard-stats.js";
import { needsYou, notificationHref, notificationText, relativeDay, sortRequests, timeline } from "./inbox-model.js";
import { firstName, getMe } from "./session.js";

const root = document.getElementById("ib");

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const pill = (status) => h("span", { class: `status-pill ${String(status).toLowerCase().replace(/\s+/g, "-")}`, text: status });

function block(id, title, count, ...children) {
  return h(
    "section",
    { class: "ib-block", "aria-labelledby": `ib-${id}-h` },
    h("h2", { id: `ib-${id}-h` }, title, count ? h("span", { class: "ib-count", text: String(count) }) : null),
    ...children,
  );
}

const KIND_LABEL = { question: "Question", review: "To review", changes: "Changes", assigned: "Assigned to you" };

function renderNeeds(rows) {
  if (!rows.length) return block("needs", "Needs you", 0, h("p", { class: "ib-empty", text: "Nothing waiting on you. Nice." }));
  return block(
    "needs",
    "Needs you",
    rows.length,
    h(
      "ul",
      { class: "ib-list" },
      rows.map((r) =>
        h(
          "li",
          { class: `ib-task ib-task--${r.kind}` },
          h("a", { class: "ib-task__link", href: r.href }, h("span", { class: "ib-tag", text: KIND_LABEL[r.kind] }), h("strong", { text: r.label }), r.detail ? h("span", { class: "ib-muted", text: r.detail }) : null),
          r.quote ? h("p", { class: "ib-quote", text: `“${r.quote}”` }) : null,
          r.deadline ? h("p", { class: `ib-due${r.days !== null && r.days < 0 ? " is-late" : ""}`, text: `Due ${relativeDay(r.deadline)}` }) : null,
        ),
      ),
    ),
  );
}

function renderTimeline(groups) {
  if (!groups.length) return block("timeline", "Coming up", 0, h("p", { class: "ib-empty", text: "No due dates or meetings in the next 60 days." }));
  return block(
    "timeline",
    "Coming up",
    0,
    groups.map((g) =>
      h(
        "div",
        { class: `ib-group ib-group--${g.id}` },
        h("h3", { text: g.label }),
        h(
          "ul",
          { class: "ib-list" },
          g.events.map((e) =>
            h(
              "li",
              { class: "ib-event" },
              h("span", { class: "ib-event__when", text: relativeDay(e.date) }),
              h("a", { href: `/requests/${encodeURIComponent(e.request.id)}` }, h("span", { class: "ib-tag", text: e.kind === "due" ? "Due" : "Meeting" }), e.request.title),
            ),
          ),
        ),
      ),
    ),
  );
}

function renderNotifications(list, unread, onReadAll) {
  const markAll = unread
    ? h("button", { type: "button", class: "btn btn-secondary ib-markall", text: "Mark all read", onclick: onReadAll })
    : null;
  if (!list.length) return block("notes", "Notifications", 0, h("p", { class: "ib-empty", text: "No notifications yet." }));
  return block(
    "notes",
    "Notifications",
    unread,
    markAll,
    h(
      "ul",
      { class: "ib-list" },
      list.map((n) => {
        const text = notificationText(n);
        const when = new Date(`${String(n.created_at).replace(" ", "T")}Z`).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        const body = [h("span", { class: "ib-note__text", text }), h("span", { class: "ib-muted", text: when }), n.note ? h("span", { class: "ib-quote", text: `“${n.note}”` }) : null];
        return h(
          "li",
          { class: `ib-note${n.read_at ? "" : " is-unread"}` },
          n.can_open
            ? h(
                "a",
                {
                  href: notificationHref(n),
                  onclick: (e) => {
                    if (n.read_at) return;
                    // Mark it read on the way out, without holding up the link.
                    e.preventDefault();
                    api("/notifications/read", { method: "POST", body: JSON.stringify({ ids: [n.id] }) })
                      .catch(() => {})
                      .finally(() => (location.href = notificationHref(n)));
                  },
                },
                !n.read_at ? h("span", { class: "visually-hidden", text: "Unread: " }) : null,
                body,
              )
            : h("span", { class: "ib-note__gone" }, body, h("span", { class: "ib-muted", text: "You no longer have access to this request" })),
        );
      }),
    ),
  );
}

function renderRequests(requests) {
  if (!requests.length) {
    return block("requests", "Your requests", 0, h("p", { class: "ib-empty" }, "No render requests yet. ", h("a", { href: "/requests/new", text: "Start one" }), "."));
  }
  return block(
    "requests",
    "Your requests",
    0,
    h(
      "ul",
      { class: "ib-cards" },
      sortRequests(requests).map((r) => {
        const status = rowStatus(r);
        const href = r.status === "Draft" ? `/requests/${encodeURIComponent(r.id)}/edit` : `/requests/${encodeURIComponent(r.id)}`;
        return h(
          "li",
          { class: "ib-card" },
          h(
            "a",
            { href },
            h("strong", { class: "ib-card__title", text: r.title }),
            h(
              "span",
              { class: "ib-card__meta" },
              pill(status),
              r.mine ? h("span", { class: "ib-tag", text: "Yours" }) : r.sent_to_me ? h("span", { class: "ib-tag ib-tag--sent", text: "Sent to you" }) : null,
              r.needs_info_count ? h("span", { class: "ib-tag ib-tag--help", text: `${r.needs_info_count} need info` }) : null,
            ),
            h(
              "span",
              { class: "ib-muted" },
              [r.account, r.item_count ? `${r.approved_count ?? 0} of ${r.item_count} done` : "No items yet", r.deadline ? `due ${relativeDay(r.deadline)}` : null].filter(Boolean).join(" · "),
            ),
          ),
        );
      }),
    ),
  );
}

async function load() {
  const [data, me] = await Promise.all([api("/inbox"), getMe().catch(() => null)]);
  const needs = needsYou(data);
  const name = firstName(me);
  const summary = [
    needs.length ? `${needs.length} thing${needs.length === 1 ? "" : "s"} need${needs.length === 1 ? "s" : ""} you` : "Nothing needs you",
    data.unread ? `${data.unread} unread` : null,
  ].filter(Boolean).join(" · ");

  const readAll = async () => {
    await api("/notifications/read", { method: "POST", body: JSON.stringify({ all: true }) }).catch(() => {});
    document.dispatchEvent(new CustomEvent("core-home-notifications-read"));
    load();
  };

  root.replaceChildren(
    h(
      "header",
      { class: "ib-head" },
      h("p", { class: "lumina-eyebrow", text: "Inbox" }),
      h("h1", { text: name ? `${greetingFor()}, ${name}` : "Your inbox" }),
      h("p", { class: "ib-summary", role: "status", text: summary }),
    ),
    h(
      "div",
      { class: "ib-grid" },
      h("div", { class: "ib-col" }, renderNeeds(needs), renderTimeline(timeline(data.requests))),
      h("div", { class: "ib-col" }, renderNotifications(data.notifications, data.unread, readAll), renderRequests(data.requests)),
    ),
  );
}

load().catch((err) => {
  root.replaceChildren(h("h1", { text: "Couldn't load your inbox" }), h("p", { text: err.message }), h("p", {}, h("a", { href: "/dashboard.html", text: "Go to render requests" })));
});
