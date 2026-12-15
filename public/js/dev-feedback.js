/** The feedback review list: notes people sent, filterable by status and page, with a status and a review note each. */
const STATUSES = [
  ["", "All"],
  ["new", "New"],
  ["reviewed", "Reviewed"],
  ["planned", "Planned"],
  ["done", "Done"],
  ["wontfix", "Won't do"],
];
const KIND = { bug: "Broken", idea: "Idea", confusing: "Confusing", other: "Other" };
const params = new URLSearchParams(location.search);
const picked = params.get("note");
let status = params.get("status") ?? "new";
let page = "";
const $ = (id) => document.getElementById(id);
const state = $("state");

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
}

function renderStatus(counts) {
  $("status").replaceChildren(
    ...STATUSES.map(([value, label]) => {
      const n = value ? counts[value] ?? 0 : Object.values(counts).reduce((a, b) => a + b, 0);
      const b = h("button", { type: "button", "aria-pressed": String(status === value) }, `${label} ${n}`);
      b.addEventListener("click", () => {
        status = value;
        load();
      });
      return b;
    }),
  );
}

function card(n) {
  const when = new Date(`${n.created_at.replace(" ", "T")}Z`).toLocaleString();
  const who = [n.full_name, n.team].filter(Boolean).join(", ");
  const sel = h("select", { "aria-label": "Status" }, ...STATUSES.slice(1).map(([v, l]) => h("option", { value: v, selected: v === n.status ? "" : null }, l)));
  const note = h("textarea", { "aria-label": "Review note", placeholder: "Review note: what you decided, or what to do about it" });
  note.value = n.review_note ?? "";
  const saved = h("span", { class: "dev-sub", role: "status" });
  const save = h("button", { type: "button", class: "dev-btn" }, "Save");
  save.addEventListener("click", async () => {
    save.disabled = true;
    const res = await fetch(`/api/dev/feedback/${encodeURIComponent(n.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: sel.value, review_note: note.value }),
    }).catch(() => null);
    save.disabled = false;
    saved.textContent = res?.ok ? "Saved" : "Couldn't save";
    if (res?.ok) n.status = sel.value;
  });
  return h(
    "article",
    { class: `dev-card fbr-note${n.id === picked ? " is-picked" : ""}`, id: `note-${n.id}` },
    h("div", { class: "fbr-head" }, h("h2", {}, n.title), h("p", { class: "fbr-meta" }, when)),
    h("p", { class: "fbr-meta" }, h("span", { class: "fbr-kind" }, KIND[n.kind] ?? n.kind), `${who ? `${who} · ` : ""}${n.email} · `, h("a", { href: n.page_path }, n.page_title || n.page_path), n.viewport ? ` · ${n.viewport}` : ""),
    n.details ? h("p", { class: "fbr-details" }, n.details) : h("p", { class: "dev-empty" }, "No details written."),
    n.files.length
      ? h("ul", { class: "fbr-files" }, ...n.files.map((f) => h("li", {}, h("a", { href: `/api/dev/feedback/files/${f.id}`, target: "_blank", rel: "noopener" }, h("img", { src: `/api/dev/feedback/files/${f.id}`, alt: f.filename, loading: "lazy" })))))
      : "",
    h("div", { class: "fbr-review" }, sel, note, save, saved),
  );
}

async function load() {
  state.textContent = "Loading…";
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (page) q.set("page", page);
  const res = await fetch(`/api/dev/feedback?${q}`, { credentials: "same-origin" }).catch(() => null);
  if (!res?.ok) {
    state.textContent = "Couldn't load the notes.";
    state.classList.add("is-error");
    return;
  }
  state.classList.remove("is-error");
  const { notes, counts } = await res.json();
  renderStatus(counts);
  const pages = new Set(notes.map((n) => n.page_path));
  if (page) pages.add(page);
  $("page").replaceChildren(h("option", { value: "" }, "All pages"), ...[...pages].sort().map((p) => h("option", { value: p, selected: p === page ? "" : null }, p)));
  $("notes").replaceChildren(...notes.map(card));
  state.textContent = notes.length ? `${notes.length} note${notes.length === 1 ? "" : "s"}` : "No notes here yet.";
  document.getElementById(`note-${picked}`)?.scrollIntoView({ block: "center" });
}

$("page").addEventListener("change", (e) => {
  page = e.target.value;
  load();
});
$("refresh").addEventListener("click", load);
load();
