/**
 * The update bar on a sent render request: edits save for everyone straight away, and this tells
 * the people on the request what changed. Editors see how many changes nobody has been told about
 * and send an update (with an optional note); everyone sees the latest update and what it changed.
 * Used by the form (request-form.js) and the read view (request-view.js). Spec: docs/15 (phase 14).
 */
import { changesToggle, pendingText, recipientsText, sentText, updateMeta } from "./request-updates-model.js";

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

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

const lineList = (lines) => h("ul", { class: "ru-lines" }, lines.map((l) => h("li", { text: l })));

function updateBlock(u) {
  const toggle = changesToggle(u);
  return h(
    "div",
    { class: "ru-update" },
    h("p", { class: "ru-update__meta", text: updateMeta(u) }),
    u.note ? h("p", { class: "ru-update__note", text: u.note }) : null,
    toggle ? h("details", { class: "ru-update__changes" }, h("summary", { text: toggle }), lineList(u.lines)) : null,
  );
}

/**
 * @param {{ requestId: string, canEdit: boolean, history?: boolean, beforeSend?: () => Promise<unknown>, onSent?: () => void }} opts
 */
export function createUpdateBar({ requestId, canEdit, history = true, beforeSend, onSent }) {
  const el = h("section", { class: "ru", "aria-label": "Updates to this request", hidden: true });
  const flash = h("p", { class: "ru-flash", role: "status", "aria-live": "polite" });
  let data = { pending: [], updates: [], recipients: 0 };
  let status = "Draft";
  let dialog = null;

  function draw() {
    if (status === "Draft") {
      el.hidden = true;
      return;
    }
    const pending = data.pending.length;
    const bar = canEdit
      ? h(
          "div",
          { class: `ru-bar${pending ? " is-pending" : ""}` },
          h(
            "p",
            { class: "ru-bar__text" },
            h("strong", { text: "This request has been sent. " }),
            "Edits save for everyone right away. ",
            h("span", { class: "ru-bar__pending", text: pendingText(pending) }),
          ),
          h("button", { type: "button", class: pending ? "btn" : "btn btn-secondary", text: pending ? "Send update…" : "Send a note…", onclick: openDialog }),
        )
      : null;
    const [latest, ...earlier] = history ? data.updates : [];
    el.replaceChildren(
      ...[
        bar,
        flash,
        latest ? updateBlock(latest) : null,
        earlier.length
          ? h("details", { class: "ru-earlier" }, h("summary", { text: `Earlier updates (${earlier.length})` }), earlier.map(updateBlock))
          : null,
      ].filter(Boolean),
    );
    el.hidden = !bar && !latest;
  }

  async function refresh(nextStatus = status) {
    status = nextStatus;
    if (status === "Draft") return draw();
    try {
      data = await api(`/requests/${encodeURIComponent(requestId)}/changes`);
    } catch {
      // Leave the last good copy; the next save tries again.
    }
    draw();
  }

  function openDialog() {
    flash.textContent = "";
    dialog?.remove();
    const pending = data.pending;
    const error = h("p", { class: "ru-dialog__error", role: "alert", hidden: true });
    const note = h("textarea", { id: "ru-note", rows: 3, maxlength: 1000, placeholder: pending.length ? "Anything they should know? (optional)" : "What should everyone know?" });
    const send = h("button", { type: "submit", class: "btn", text: "Send update" });
    const form = h(
      "form",
      { method: "dialog", class: "ru-dialog__body" },
      h("h2", { id: "ru-dialog-title", text: pending.length ? "Send an update" : "Send a note" }),
      h("p", { class: "ru-dialog__to", text: recipientsText(data.recipients ?? 0) }),
      pending.length
        ? [h("h3", { class: "ru-dialog__sub", text: `What changed (${pending.length})` }), lineList(pending.map((c) => c.line))]
        : h("p", { class: "ru-dialog__hint", text: "Nothing has changed since the last update, so this sends just your note." }),
      h("label", { for: "ru-note", class: "ru-dialog__label", text: pending.length ? "Note (optional)" : "Note" }),
      note,
      error,
      h(
        "div",
        { class: "ru-dialog__actions" },
        h("button", { type: "button", class: "btn btn-secondary", text: "Cancel", onclick: () => dialog.close() }),
        send,
      ),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!pending.length && !note.value.trim()) {
        error.textContent = "Write a note first.";
        error.hidden = false;
        note.focus();
        return;
      }
      send.disabled = true;
      send.textContent = "Sending…";
      error.hidden = true;
      try {
        await beforeSend?.();
        const res = await api(`/requests/${encodeURIComponent(requestId)}/updates`, { method: "POST", body: { note: note.value.trim() } });
        dialog.close();
        await refresh();
        flash.textContent = sentText(res.update.notified);
        el.querySelector(".ru-bar button")?.focus();
        onSent?.(res.update);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        send.disabled = false;
        send.textContent = "Send update";
      }
    });
    dialog = h("dialog", { class: "ru-dialog", "aria-labelledby": "ru-dialog-title" }, form);
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    note.focus();
  }

  // Coming back to the tab: someone else may have sent an update or made changes meanwhile.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && el.isConnected && status !== "Draft") refresh();
  });

  return { el, refresh };
}
