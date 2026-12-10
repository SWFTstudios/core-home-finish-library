/**
 * The render request form PD fills in (/requests/new, /requests/:id/edit): Program → Palette →
 * Packaging brief → Items → Review and submit. Every change autosaves; the URL hash keeps the step
 * and open item so a reload lands in the same place. Logic without the page lives in
 * request-form-model.js; the API is documented in docs/08-api-reference.md.
 */
import { loadAccessDefaults, readAccessEditor, renderAccessEditor } from "./request-access-ui.js";
import { mountFileDrop } from "./request-files.js";
import { mountPeoplePicker } from "./people-picker.js";
import { getMe } from "./session.js";
import { createUpdateBar } from "./request-updates.js";
import {
  ARRANGEMENTS,
  CATEGORIES,
  DIELINE_STATUSES,
  PACKAGING_NEEDED,
  PACKAGING_STATES,
  PACKAGING_TYPES,
  STEPS,
  createSaver,
  effectiveBrand,
  itemNameFromLook,
  itemProblems,
  itemSummary,
  palettePreview,
  parseQuickAdd,
  partColor,
  problemTarget,
  stepCounter,
  stepIndex,
  stepProgress,
  whatsLeft,
} from "./request-form-model.js";

const $ = (sel, root = document) => root.querySelector(sel);
const panel = $("#rf-panel");
const banner = $("#rf-banner");
const dialog = $("#rf-dialog");

const BRANDS = ["Core Kitchen", "Core Home", "Core Bamboo"];
const LANGUAGES = ["English", "French", "Spanish", "German", "Italian", "Portuguese", "Dutch", "Japanese", "Chinese"];
const MATERIAL_WORDS = ["Bamboo", "Wood", "Stainless steel", "Gold", "Copper", "Clear glass", "Frosted glass", "Clear PP", "White", "Black", "Wheat fiber", "Silicone"];

const state = {
  id: null,
  request: null,
  palette: [],
  items: [],
  assets: [],
  followups: [],
  access: null,
  canManage: false,
  departments: [],
  materials: [],
  catalogs: new Map(),
  // The submit check's problems (GET /requests/:id/check); null until it first runs.
  problems: null,
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "value") node.value = v;
    else if (k === "checked") node.checked = !!v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

async function api(path, { method = "GET", body, keepalive = false } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    keepalive,
    headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || res.statusText);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  if (method !== "GET") refreshUpdatesSoon();
  return data;
}

// ---- Updates: once a request is sent, edits save for everyone and the bar tells them what changed ----
let updates = null;
let updatesTimer = 0;

/** The update bar, made once the request exists (it hides itself while the request is a draft). */
function ensureUpdates() {
  if (updates || !state.id) return updates;
  updates = createUpdateBar({ requestId: state.id, canEdit: true, history: false, beforeSend: () => saver.flush() });
  $("#rf-updates").replaceChildren(updates.el);
  return updates;
}

/** Recount the changes nobody has been told about, shortly after a save. */
function refreshUpdatesSoon() {
  if (!updates || (state.request?.status ?? "Draft") === "Draft") return;
  clearTimeout(updatesTimer);
  updatesTimer = setTimeout(() => updates.refresh(state.request?.status), 800);
}

function setBanner(message, type = "") {
  banner.textContent = message ?? "";
  banner.className = `status-banner${type ? ` ${type}` : ""}`;
  banner.hidden = !message;
}

const showError = (err) => setBanner(err?.message || "Something went wrong.", "error");

let uid = 0;
const nextId = (prefix) => `${prefix}-${++uid}`;

/** A labelled field. `control` gets an id so the label points at it. */
function field(labelText, control, { hint, required, wide, name } = {}) {
  const id = control.id || nextId("f");
  control.id = id;
  if (name) control.dataset.field = name;
  const hintEl = hint ? h("p", { class: "rf-hint", id: `${id}-hint`, text: hint }) : null;
  if (hintEl) control.setAttribute("aria-describedby", hintEl.id);
  if (required) control.setAttribute("aria-required", "true");
  return h(
    "div",
    { class: `rf-field${wide ? " rf-field--wide" : ""}` },
    h("label", { for: id }, labelText, required ? h("span", { class: "rf-req", "aria-hidden": "true", text: " *" }) : null),
    control,
    hintEl,
  );
}

function textInput(value, onValue, attrs = {}) {
  const input = h("input", { type: "text", value: value ?? "", autocomplete: "off", ...attrs });
  input.addEventListener("input", () => onValue(input.value));
  return input;
}

function textArea(value, onValue, attrs = {}) {
  const area = h("textarea", { rows: 3, ...attrs });
  area.value = value ?? "";
  area.addEventListener("input", () => onValue(area.value));
  return area;
}

function datalist(values) {
  const id = nextId("dl");
  return { id, el: h("datalist", { id }, values.map((v) => h("option", { value: v }))) };
}

/** Radio buttons styled as a row of choices. */
function choiceGroup(legend, name, options, value, onValue, { required, fieldName } = {}) {
  const groupName = nextId(name);
  return h(
    "fieldset",
    { class: "rf-choices", "data-field": fieldName ?? name },
    h("legend", {}, legend, required ? h("span", { class: "rf-req", "aria-hidden": "true", text: " *" }) : null),
    h(
      "div",
      { class: "rf-choices__row" },
      options.map(([v, label]) => {
        const input = h("input", { type: "radio", name: groupName, value: v, checked: value === v });
        input.addEventListener("change", () => input.checked && onValue(v));
        return h("label", { class: "rf-choice" }, input, h("span", { text: label }));
      }),
    ),
  );
}

function checkbox(label, checked, onValue, attrs = {}) {
  const input = h("input", { type: "checkbox", checked, ...attrs });
  input.addEventListener("change", () => onValue(input.checked));
  return h("label", { class: "rf-check" }, input, h("span", { text: label }));
}

function swatch(hex, extraClass = "") {
  return h("span", {
    class: `rf-swatch${hex ? "" : " rf-swatch--empty"} ${extraClass}`.trim(),
    style: hex ? `background:${hex}` : null,
    "aria-hidden": "true",
  });
}

/** A finish's photo from the library, small; the name sits beside it, so alt is empty. */
function finishPhoto(url, extraClass = "") {
  return h("img", { class: `rf-finish-photo ${extraClass}`.trim(), src: url, alt: "", loading: "lazy", decoding: "async", width: 40, height: 40 });
}

function formatDate(value) {
  if (!value) return "—";
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// ---------------------------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------------------------

const savedEl = $("#rf-saved");
let savedAt = null;

function partsPayload(variant) {
  return variant.parts.map((p) => ({
    part: p.part ?? "",
    color_kind: p.color_kind ?? null,
    pantone: p.pantone ?? null,
    hex: p.hex ?? null,
    palette_id: p.palette_id ?? null,
    finish_id: p.finish_id ?? null,
    material_text: p.material_text ?? null,
    needs_help: !!p.needs_help,
  }));
}

function paletteRowPayload(rows) {
  return rows.map((r) => ({
    ...(r.id ? { id: r.id } : {}),
    name: r.name ?? "",
    pantone: r.pantone || null,
    hex: r.hex || null,
  }));
}

/** Where each autosave target goes. */
function requestFor(key, payload) {
  const [kind, id] = key.split(":");
  const base = `/requests/${encodeURIComponent(state.id)}`;
  switch (kind) {
    case "request":
      return { path: base, method: "PATCH", body: payload };
    case "palette":
      return { path: base, method: "PATCH", body: { palette: paletteRowPayload(payload) }, rows: payload };
    case "access":
      return { path: `${base}/access`, method: "PUT", body: { access: payload } };
    case "people":
      return { path: `${base}/people`, method: "PUT", body: { people: payload } };
    case "item":
      return { path: `${base}/items/${encodeURIComponent(id)}`, method: "PATCH", body: payload };
    case "variant": {
      const variant = findVariant(id);
      const body = { ...payload };
      if (body.parts === true) body.parts = variant ? partsPayload(variant) : [];
      return { path: `${base}/variants/${encodeURIComponent(id)}`, method: "PATCH", body };
    }
    case "followup":
      return { path: `${base}/followups/${encodeURIComponent(id)}`, method: "PATCH", body: payload };
    default:
      throw new Error(`Unknown save target ${key}`);
  }
}

const saver = createSaver({
  delay: 600,
  async send(key, payload) {
    // Palette rows are snapshotted now, so a row removed while this save is in flight can't
    // receive another row's id.
    const target = key === "palette" ? requestFor(key, [...payload]) : requestFor(key, payload);
    const res = await api(target.path, { method: target.method, body: target.body });
    if (key === "palette") {
      // Rows saved for the first time get their ids, so colorways can point at them.
      res.palette?.forEach((p, i) => {
        if (target.rows[i]) target.rows[i].id = p.id;
      });
    } else if (key.startsWith("item:") && res.item) {
      const item = findItem(res.item.id);
      // Scalars only: the editor holds the colorway objects and may have newer edits.
      if (item) for (const [k, v] of Object.entries(res.item)) if (!["variants", "assets"].includes(k)) item[k] = v;
    }
    return res;
  },
  onStatus(status, err) {
    if (status === "saving") savedEl.textContent = "Saving…";
    else if (status === "error") savedEl.textContent = `Not saved: ${err?.message ?? "trying again"}`;
    else {
      refreshUpdatesSoon();
      savedAt = new Date();
      savedEl.textContent = `Saved ${savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
      scheduleCheck();
    }
    savedEl.classList.toggle("is-error", status === "error");
  },
});

// Last chance: send what's waiting as the page goes away (keepalive survives the unload).
addEventListener("pagehide", () => {
  if (!state.id) return;
  for (const { key, payload } of saver.drain()) {
    try {
      const { path, method, body } = requestFor(key, payload);
      fetch(`/api${path}`, { method, keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      /* nothing more to do while unloading */
    }
  }
});

const findItem = (id) => state.items.find((i) => i.id === id);
function findVariant(id) {
  for (const item of state.items) {
    const v = (item.variants ?? []).find((x) => x.id === id);
    if (v) return v;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Routing: #step=items&item=<id>&section=packaging
// ---------------------------------------------------------------------------------------------

function readRoute() {
  const p = new URLSearchParams(location.hash.slice(1));
  const step = STEPS.some((s) => s.id === p.get("step")) ? p.get("step") : "program";
  return { step, itemId: p.get("item"), section: p.get("section"), field: p.get("field") };
}

function go(route, { replace = false } = {}) {
  const p = new URLSearchParams();
  p.set("step", route.step);
  if (route.itemId) p.set("item", route.itemId);
  if (route.section) p.set("section", route.section);
  if (route.field) p.set("field", route.field);
  const hash = `#${p}`;
  if (location.hash === hash) render();
  else if (replace) {
    history.replaceState(null, "", hash);
    render();
  } else location.hash = hash;
}

addEventListener("hashchange", () => render());

// ---------------------------------------------------------------------------------------------
// Header, stepper and pager
// ---------------------------------------------------------------------------------------------

function renderHeader() {
  const r = state.request;
  $("#rf-title").textContent = r?.title || "New render request";
  document.title = `${r?.title || "New render request"} — Core Home`;
  const status = r?.status ?? "Draft";
  const pill = $("#rf-status");
  pill.textContent = status;
  pill.className = `status-pill ${status.toLowerCase().replace(/\s+/g, "-")}`;
  if (ensureUpdates() && updates.status !== status) {
    updates.status = status;
    updates.refresh(status);
  }
}

function paletteCount() {
  return state.palette.filter((p) => p.id || p.name || p.hex || p.pantone).length;
}

function renderStepper(current) {
  const list = $("#rf-stepper");
  const progress = stepProgress(state.id ? state.problems : null, { paletteCount: paletteCount(), itemCount: state.items.length });
  list.replaceChildren(
    ...STEPS.map((s, i) => {
      const p = progress[s.id];
      // Counts on the steps where things are filled in; Review shows a tick once it's ready.
      const count = s.id !== "review" && p.count ? p.count : 0;
      return h(
        "li",
        {},
        h(
          "button",
          {
            type: "button",
            class: `rf-step${p.done ? " is-done" : ""}`,
            "aria-current": s.id === current ? "step" : null,
            disabled: !state.id && s.id !== "program",
            onclick: () => go({ step: s.id }),
          },
          h("span", { class: "rf-step__n", text: p.done ? "✓" : String(i + 1), "aria-hidden": "true" }),
          h("span", { class: "rf-step__label", text: s.label }),
          count ? h("span", { class: "rf-step__badge", text: String(count), "aria-hidden": "true" }) : null,
          h("span", { class: "visually-hidden", text: [s.optional ? " (optional)" : "", p.done ? " (done)" : "", count ? ` (${count} to fill in)` : ""].join("") }),
        ),
      );
    }),
  );
  const left = progress.review.count;
  $("#rf-step-count").textContent = `${stepCounter(current)}: ${STEPS[stepIndex(current)].label}${state.id && state.problems ? (left ? ` · ${left} left to fill in` : " · ready to submit") : ""}`;
}

function renderPager(current) {
  const pager = $("#rf-pager");
  const i = stepIndex(current);
  const prev = STEPS[i - 1];
  const next = STEPS[i + 1];
  // Phones show "Back" / "Next" plus the step name when there's room; screen readers get it all.
  const label = (verb, step) => [h("span", { text: verb }), h("span", { class: "rf-pager__where", text: `: ${step.label}` })];
  pager.replaceChildren(
    prev
      ? h("button", { type: "button", class: "btn btn-secondary", "aria-label": `Back: ${prev.label}`, onclick: () => go({ step: prev.id }) }, label("Back", prev))
      : h("span"),
    next
      ? h(
          "button",
          {
            type: "button",
            class: "btn",
            "aria-label": STEPS[i].optional ? `Skip to ${next.label}` : `Next: ${next.label}`,
            disabled: !state.id,
            onclick: () => go({ step: next.id }),
          },
          label(STEPS[i].optional ? "Skip" : "Next", next),
        )
      : null,
  );
}

// ---------------------------------------------------------------------------------------------
// Progress: the submit check, re-run after saves, drives the stepper ticks, the "What's left"
// list and the item cards' badges.
// ---------------------------------------------------------------------------------------------

let checkTimer = null;
let checkSeq = 0;

function scheduleCheck(delay = 900) {
  if (!state.id) return;
  clearTimeout(checkTimer);
  checkTimer = setTimeout(runCheck, delay);
}

async function runCheck() {
  if (!state.id) return;
  const seq = ++checkSeq;
  try {
    const { problems } = await api(`/requests/${state.id}/check`);
    if (seq === checkSeq) setProblems(problems);
  } catch {
    // The list keeps what it last showed; the Review step reports errors itself.
  }
}

function setProblems(problems) {
  state.problems = problems;
  renderProgress();
}

function renderProgress() {
  renderStepper(readRoute().step);
  renderLeft();
  for (const badge of panel.querySelectorAll("[data-badge-for]")) drawBadge(badge, badge.dataset.badgeFor);
}

function drawBadge(el, itemId) {
  const n = itemProblems(state.problems, itemId);
  el.hidden = n === null;
  el.className = `rf-badge ${n ? "rf-badge--todo" : "rf-badge--ok"}`;
  el.textContent = n ? `${n} to fix` : "Ready";
}

const leftBox = $("#rf-left");
const leftSummary = h("summary", { class: "rf-left__summary" });
const leftBody = h("div", { class: "rf-left__body" });
const leftDetails = h("details", { class: "rf-left__box" }, leftSummary, leftBody);
leftBox.append(leftDetails);
// Wide screens: always open in the side column. Phones: a closed row above the panel.
const wide = matchMedia("(min-width: 1100px)");
leftDetails.open = wide.matches;
wide.addEventListener("change", () => (leftDetails.open = wide.matches));
leftSummary.addEventListener("click", (e) => {
  if (wide.matches) e.preventDefault();
});

function renderLeft() {
  leftBox.hidden = !state.id;
  if (!state.id) return;
  const problems = state.problems;
  const submitted = state.request?.status && state.request.status !== "Draft";
  if (!problems) {
    leftSummary.replaceChildren(h("span", { class: "rf-left__title", text: "What's left" }));
    leftBody.replaceChildren(h("p", { class: "rf-hint", text: "Checking…" }));
    return;
  }
  if (!problems.length) {
    leftSummary.replaceChildren(h("span", { class: "rf-left__title", text: submitted ? "Everything's filled in" : "Ready to submit" }), h("span", { class: "rf-badge rf-badge--ok", text: "✓" }));
    const onReview = readRoute().step === "review";
    leftBody.replaceChildren(
      h("p", { class: "rf-ok", text: "Everything ID needs is filled in." }),
      submitted || onReview ? null : h("a", { class: "rf-left__go", href: "#step=review", text: "Go to Review and submit" }),
    );
    return;
  }
  leftSummary.replaceChildren(
    h("span", { class: "rf-left__title", text: "What's left" }),
    h("span", { class: "rf-badge rf-badge--todo", text: `${problems.length} to fill in` }),
  );
  const jump = (p) => (e) => {
    e.preventDefault();
    if (!wide.matches) leftDetails.open = false;
    go(problemTarget(p));
  };
  leftBody.replaceChildren(
    h("p", { class: "rf-hint", text: submitted ? "ID needs these before the renders can start." : "Fill these in, then submit. Tap one to go to it." }),
    ...whatsLeft(problems, state.items).map((g) =>
      h(
        "section",
        { class: "rf-left__group" },
        h("h3", { text: g.title }),
        h("ul", {}, g.problems.map((p) => h("li", {}, h("a", { href: "#", onclick: jump(p), text: p.text })))),
      ),
    ),
  );
}

function stepHeading(text, intro) {
  return [h("h2", { class: "rf-panel__title", tabindex: "-1", text }), intro ? h("p", { class: "rf-intro", text: intro }) : null];
}

// ---------------------------------------------------------------------------------------------
// Step 1: Program
// ---------------------------------------------------------------------------------------------

let creating = null;

/** The first save creates the draft (it needs a program name); later edits autosave. */
function headerChanged(form, patch) {
  Object.assign(state.request ?? (state.request = {}), patch);
  if (state.id) {
    saver.queue("request", patch);
    if ("title" in patch) renderHeader();
    return;
  }
  clearTimeout(headerChanged.timer);
  headerChanged.timer = setTimeout(() => createDraft(form), 700);
}

function readHeader(form) {
  const v = (name) => form.querySelector(`[data-field="${name}"]`)?.value.trim() || null;
  return {
    title: v("title"),
    account: v("account"),
    meeting_date: v("meeting_date"),
    deadline: v("deadline"),
    round: v("round") ? Number(v("round")) : null,
    default_brand: v("default_brand"),
  };
}

async function createDraft(form) {
  const header = readHeader(form);
  if (!header.title || creating) return;
  creating = (async () => {
    savedEl.textContent = "Saving…";
    try {
      const prefill = new URLSearchParams(location.search);
      const body = Object.fromEntries(Object.entries(header).filter(([, v]) => v !== null));
      if (prefill.get("training") === "1" && typeof body.title === "string" && !body.title.startsWith("[Training]")) {
        body.title = `[Training] ${body.title}`;
      }
      const access = $("#rf-access") ? readAccessEditor($("#rf-access")) : undefined;
      const { id } = await api("/requests", { method: "POST", body: { ...body, ...(access ? { access } : {}) } });
      const pendingPeople = state.people ?? [];
      state.id = id;
      history.replaceState(null, "", `/requests/${encodeURIComponent(id)}/edit${location.hash || "#step=program"}`);
      await load(id);
      if (pendingPeople.length) state.people = pendingPeople;
      // Anything typed while the draft was being created.
      const now = readHeader(form);
      if (prefill.get("training") === "1") now.title = body.title;
      const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== (state.request[k] ?? null)));
      if (Object.keys(changed).length) saver.queue("request", changed);
      if (pendingPeople.length) saver.queue("people", pendingPeople.map(({ email, level }) => ({ email, level })), "replace");
      await applyPrefill(prefill);
      savedEl.textContent = "Saved";
      renderStepper("program");
      renderPager("program");
      renderHeader();
    } catch (err) {
      showError(err);
      savedEl.textContent = "";
    } finally {
      creating = null;
    }
  })();
}

function renderProgram() {
  const r = state.request ?? {};
  const form = h("div", { class: "rf-grid" });
  const brands = datalist(BRANDS);
  const on = (name, transform = (x) => x) => (value) => headerChanged(form, { [name]: transform(value.trim() || null) });
  const date = (name, value) => {
    const input = h("input", { type: "date", value: value ?? "" });
    input.addEventListener("change", () => on(name)(input.value));
    return input;
  };
  const round = h("input", { type: "number", min: 1, max: 99, inputmode: "numeric", value: r.round ?? "" });
  round.addEventListener("input", () => on("round", (v) => (v ? Number(v) : null))(round.value));
  form.append(
    field("Program or meeting name", textInput(r.title, on("title"), { maxlength: 200 }), {
      required: true,
      wide: true,
      name: "title",
      hint: state.id ? null : "Your draft is saved as soon as it has a name. Only you can see it until you submit.",
    }),
    field("Account", textInput(r.account, on("account"), { maxlength: 120 }), { required: true, name: "account", hint: "The retailer or customer the program is for" }),
    field("Round", round, { name: "round", hint: "Leave blank for the first round" }),
    field("Meeting date", date("meeting_date", r.meeting_date), { required: true, name: "meeting_date", hint: "When the renders are presented" }),
    field("Due date", date("deadline", r.deadline), { required: true, name: "deadline", hint: "When ID should deliver" }),
    field("Default brand", textInput(r.default_brand, on("default_brand"), { list: brands.id, maxlength: 80 }), {
      name: "default_brand",
      hint: "Fills each item's logo and packaging brand until you change it there",
    }),
    brands.el,
  );
  const nodes = [...stepHeading("Program", "Who it's for and when it's due."), form];

  if (!state.id || state.canManage) {
    // Named people: they can open it at their level and are emailed when it's submitted.
    const peopleBox = h("div");
    nodes.push(
      h(
        "section",
        { class: "rf-subsection", "aria-labelledby": "rf-people-title" },
        h("h3", { id: "rf-people-title", text: "Send to" }),
        h("p", {
          class: "rf-hint",
          text:
            state.request?.status && state.request.status !== "Draft"
              ? "People you add now are emailed straight away."
              : "Everyone here is emailed when you submit. Anyone who hasn't used the Finish Library yet gets an invite to sign in.",
        }),
        peopleBox,
      ),
    );
    getMe()
      .catch(() => null)
      .then((me) => {
        mountPeoplePicker(peopleBox, {
          people: state.people ?? [],
          domain: me?.email?.split("@")[1] ?? "corehome.com",
          onChange: (list) => {
            state.people = list;
            if (state.id) saver.queue("people", list, "replace");
          },
        });
      });

    const accessBox = h("div", { id: "rf-access" });
    const section = h(
      "section",
      { class: "rf-subsection", "aria-labelledby": "rf-access-title" },
      h("h3", { id: "rf-access-title", text: "Which departments can see it" }),
      h("p", { class: "rf-hint", text: "Starts from your saved defaults in Settings." }),
      accessBox,
    );
    nodes.push(section);
    const fill = (departments, access) => {
      renderAccessEditor(accessBox, departments, access);
      accessBox.addEventListener("change", () => state.id && saver.queue("access", readAccessEditor(accessBox), "replace"));
    };
    if (state.id && state.access) fill(state.departments, state.access);
    else loadAccessDefaults().then((d) => fill(d.departments, d.access)).catch(showError);
  }

  if (!state.id && prefillNote()) nodes.push(h("p", { class: "rf-note", text: prefillNote() }));
  return nodes;
}

// ---------------------------------------------------------------------------------------------
// Step 2: Palette
// ---------------------------------------------------------------------------------------------

function renderPalette() {
  const list = h("ol", { class: "rf-palette", "aria-label": "Program palette" });
  const queueSave = () => saver.queue("palette", state.palette, "replace");

  const draw = () => {
    list.replaceChildren(
      ...state.palette.map((row, i) => {
        const sw = swatch(row.hex, "rf-swatch--lg");
        const hexText = textInput(row.hex, (v) => {
          const clean = /^#?[0-9a-f]{6}$/i.test(v.trim()) ? `#${v.trim().replace("#", "").toLowerCase()}` : null;
          row.hex = clean ?? (v.trim() ? row.hex : null);
          if (clean || !v.trim()) {
            picker.value = clean ?? "#ffffff";
            sw.style.background = clean ?? "";
            sw.classList.toggle("rf-swatch--empty", !clean);
            queueSave();
          }
        }, { maxlength: 7, placeholder: "#a1b2c3", class: "rf-hex", spellcheck: "false" });
        const picker = h("input", { type: "color", value: row.hex ?? "#ffffff", class: "rf-colorinput", "aria-label": `Pick a color for ${row.name || `color ${i + 1}`}` });
        picker.addEventListener("input", () => {
          row.hex = picker.value;
          hexText.value = picker.value;
          sw.style.background = picker.value;
          sw.classList.remove("rf-swatch--empty");
          queueSave();
        });
        const move = (d) => () => {
          const j = i + d;
          if (j < 0 || j >= state.palette.length) return;
          [state.palette[i], state.palette[j]] = [state.palette[j], state.palette[i]];
          queueSave();
          draw();
          list.children[j]?.querySelector(d < 0 ? ".rf-up" : ".rf-down")?.focus();
        };
        return h(
          "li",
          { class: "rf-palette__row" },
          sw,
          field("Name", textInput(row.name, (v) => ((row.name = v), queueSave()), { maxlength: 80, placeholder: "Crepe" })),
          field("Pantone", textInput(row.pantone, (v) => ((row.pantone = v), queueSave()), { maxlength: 40, placeholder: "5035 C" })),
          field("Hex", hexText),
          h("div", { class: "rf-row-actions" },
            picker,
            h("button", { type: "button", class: "rf-icon-btn rf-up", "aria-label": `Move ${row.name || "color"} up`, text: "↑", disabled: i === 0, onclick: move(-1) }),
            h("button", { type: "button", class: "rf-icon-btn rf-down", "aria-label": `Move ${row.name || "color"} down`, text: "↓", disabled: i === state.palette.length - 1, onclick: move(1) }),
            h("button", {
              type: "button",
              class: "rf-icon-btn",
              "aria-label": `Remove ${row.name || "color"}`,
              text: "✕",
              onclick: () => {
                state.palette.splice(i, 1);
                queueSave();
                draw();
              },
            }),
          ),
        );
      }),
    );
    if (!state.palette.length) list.append(h("li", { class: "empty-state", text: "No colors yet." }));
  };
  draw();

  return [
    ...stepHeading(
      "Palette",
      "The program's named colors. Colorways can pick from these, and \"render in every palette color\" makes one colorway per color. Pantone codes are kept as text; add a hex to show a swatch.",
    ),
    list,
    h("button", {
      type: "button",
      class: "btn btn-secondary",
      text: "Add a color",
      onclick: () => {
        state.palette.push({ name: "", pantone: null, hex: null });
        draw();
        list.lastElementChild?.querySelector("input")?.focus();
      },
    }),
  ];
}

// ---------------------------------------------------------------------------------------------
// Step 3: Packaging brief and follow-ups
// ---------------------------------------------------------------------------------------------

function renderPackaging() {
  const brief = { style: null, languages: [], brand: null, ...(state.request.packaging_brief ?? {}) };
  const save = () => saver.queue("request", { packaging_brief: { ...brief } });
  const defaultBrand = state.request.default_brand;
  const known = LANGUAGES.filter((l) => brief.languages.includes(l));
  const others = brief.languages.filter((l) => !LANGUAGES.includes(l));
  const otherInput = textInput(others.join(", "), (v) => {
    brief.languages = [...LANGUAGES.filter((l) => langBoxes.querySelector(`[value="${l}"]`)?.checked), ...v.split(",").map((x) => x.trim()).filter(Boolean)];
    save();
  }, { placeholder: "Other languages, separated by commas" });
  const langBoxes = h(
    "div",
    { class: "rf-checks" },
    LANGUAGES.map((l) => {
      const input = h("input", { type: "checkbox", value: l, checked: known.includes(l) });
      input.addEventListener("change", () => {
        brief.languages = [...LANGUAGES.filter((x) => langBoxes.querySelector(`[value="${x}"]`)?.checked), ...otherInput.value.split(",").map((x) => x.trim()).filter(Boolean)];
        save();
      });
      return h("label", { class: "rf-check" }, input, h("span", { text: l }));
    }),
  );
  const brands = datalist(BRANDS);

  const stockBox = h("div");
  const storyBox = h("div");
  const requestAssets = (kind) => state.assets.filter((a) => a.kind === kind);
  queueMicrotask(() => {
    mountFileDrop(stockBox, {
      requestId: state.id,
      kind: "stock_example",
      label: "Stock example",
      assets: requestAssets("stock_example"),
      onChange: (list) => (state.assets = [...state.assets.filter((a) => a.kind !== "stock_example"), ...list]),
    });
    mountFileDrop(storyBox, {
      requestId: state.id,
      kind: "color_story",
      label: "Color story",
      assets: requestAssets("color_story"),
      onChange: (list) => (state.assets = [...state.assets.filter((a) => a.kind !== "color_story"), ...list]),
    });
  });

  return [
    ...stepHeading("Packaging brief", "Optional. Fill it in when the program has a packaging direction; skip it otherwise."),
    h(
      "div",
      { class: "rf-grid" },
      field("Packaging style or concept", textArea(brief.style, (v) => ((brief.style = v.trim() || null), save()), { rows: 4 }), { wide: true }),
      field("Packaging brand", textInput(brief.brand, (v) => ((brief.brand = v.trim() || null), save()), {
        list: brands.id,
        placeholder: defaultBrand ? `${defaultBrand} (program default)` : "",
      })),
      brands.el,
    ),
    h("fieldset", { class: "rf-choices" }, h("legend", { text: "Packaging languages" }), langBoxes, field("Other languages", otherInput)),
    h("section", { class: "rf-subsection" }, h("h3", { text: "Stock example" }), h("p", { class: "rf-hint", text: "A photo of an existing pack in the style you want." }), stockBox),
    h("section", { class: "rf-subsection" }, h("h3", { text: "Color story" }), storyBox),
    renderFollowups(),
  ];
}

function renderFollowups() {
  const list = h("ul", { class: "rf-followups" });
  const draw = () => {
    list.replaceChildren(
      ...state.followups.map((f) => {
        const done = checkbox("Done", !!f.done_at, (v) => {
          f.done_at = v ? new Date().toISOString() : null;
          saver.queue(`followup:${f.id}`, { done: v });
        });
        const due = h("input", { type: "date", value: f.due_date ?? "", "aria-label": `Due date for ${f.what}` });
        due.addEventListener("change", () => saver.queue(`followup:${f.id}`, { due_date: due.value || null }));
        return h(
          "li",
          { class: "rf-followup" },
          textInput(f.what, (v) => v.trim() && saver.queue(`followup:${f.id}`, { what: v }), { "aria-label": "What's promised", maxlength: 400 }),
          due,
          done,
          h("button", {
            type: "button",
            class: "rf-icon-btn",
            "aria-label": `Remove ${f.what}`,
            text: "✕",
            onclick: async () => {
              await saver.flush();
              await api(`/requests/${state.id}/followups/${f.id}`, { method: "DELETE" }).catch(showError);
              state.followups = state.followups.filter((x) => x.id !== f.id);
              draw();
            },
          }),
        );
      }),
    );
  };
  draw();
  const what = h("input", { type: "text", placeholder: "Translation and dielines to follow", maxlength: 400 });
  const due = h("input", { type: "date" });
  const add = async () => {
    if (!what.value.trim()) return what.focus();
    try {
      const { id } = await api(`/requests/${state.id}/followups`, { method: "POST", body: { what: what.value.trim(), due_date: due.value || null } });
      state.followups.push({ id, what: what.value.trim(), due_date: due.value || null, done_at: null });
      what.value = "";
      due.value = "";
      draw();
      what.focus();
    } catch (err) {
      showError(err);
    }
  };
  what.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), add()));
  return h(
    "section",
    { class: "rf-subsection" },
    h("h3", { text: "Promised follow-ups" }),
    h("p", { class: "rf-hint", text: "Things you'll send ID later, like dielines or translations." }),
    list,
    h("div", { class: "rf-inline-add" }, field("What", what), field("By", due), h("button", { type: "button", class: "btn btn-secondary", text: "Add follow-up", onclick: add })),
  );
}

// ---------------------------------------------------------------------------------------------
// Step 4: Items
// ---------------------------------------------------------------------------------------------

async function structural(fn) {
  try {
    await saver.flush();
    const out = await fn();
    scheduleCheck(0);
    return out;
  } catch (err) {
    showError(err);
    return null;
  }
}

function replaceItem(item) {
  const i = state.items.findIndex((x) => x.id === item.id);
  if (i >= 0) state.items[i] = item;
  else state.items.push(item);
}

async function reloadItems() {
  state.items = (await api(`/requests/${state.id}/items`)).items;
}

async function addItems(names) {
  for (const name of names) {
    const { item } = await api(`/requests/${state.id}/items`, { method: "POST", body: { name } });
    state.items.push(item);
  }
}

function renderItemList() {
  const list = h("ol", { class: "rf-items", "aria-label": "Items" });
  let dragId = null;

  const move = async (id, toIndex) => {
    const ids = state.items.map((i) => i.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(toIndex, ids.length)), 0, id);
    await structural(() => api(`/requests/${state.id}/items/reorder`, { method: "POST", body: { ids } }));
    state.items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    draw();
    list.querySelector(`[data-id="${id}"] .rf-card__open`)?.focus();
  };

  const draw = () => {
    list.replaceChildren(
      ...state.items.map((item, i) => {
        const s = itemSummary(item);
        const href = `#step=items&item=${encodeURIComponent(item.id)}`;
        const li = h(
          "li",
          { class: "rf-card", "data-id": item.id },
          h("span", { class: "rf-card__handle", "aria-hidden": "true", title: "Drag to reorder", text: "⠿" }),
          s.thumbAssetId
            ? h("img", { class: "rf-card__thumb", src: `/api/assets/${encodeURIComponent(s.thumbAssetId)}?size=thumb`, alt: "", loading: "lazy", width: 72, height: 72 })
            : h("span", { class: "rf-card__thumb rf-card__thumb--empty", "aria-hidden": "true", text: String(i + 1) }),
          h(
            "div",
            { class: "rf-card__body" },
            h(
              "div",
              { class: "rf-card__title-row" },
              h("a", { class: "rf-card__open", href }, h("span", { class: "visually-hidden", text: `Item ${i + 1}: ` }), s.title),
              (() => {
                const badge = h("span", { "data-badge-for": item.id });
                drawBadge(badge, item.id);
                return badge;
              })(),
            ),
            h("p", { class: "rf-card__meta", text: [s.arrangement, s.packaging, s.colorways, s.imageCount ? `${s.imageCount} image${s.imageCount === 1 ? "" : "s"}` : "No images"].join(" · ") }),
          ),
          h(
            "div",
            { class: "rf-card__actions" },
            h("button", { type: "button", class: "rf-icon-btn", "aria-label": `Move ${s.title} up`, text: "↑", disabled: i === 0, onclick: () => move(item.id, i - 1) }),
            h("button", { type: "button", class: "rf-icon-btn", "aria-label": `Move ${s.title} down`, text: "↓", disabled: i === state.items.length - 1, onclick: () => move(item.id, i + 1) }),
            h("button", {
              type: "button",
              class: "rf-text-btn",
              text: "Duplicate",
              "aria-label": `Duplicate ${s.title}`,
              onclick: () =>
                structural(async () => {
                  await api(`/requests/${state.id}/items/${item.id}/duplicate`, { method: "POST" });
                  await reloadItems();
                  draw();
                }),
            }),
            h("button", {
              type: "button",
              class: "rf-text-btn",
              text: "Add option",
              "aria-label": `Add an option of ${s.title}`,
              onclick: () =>
                structural(async () => {
                  await api(`/requests/${state.id}/items/${item.id}/option`, { method: "POST" });
                  await reloadItems();
                  draw();
                }),
            }),
            h("button", {
              type: "button",
              class: "rf-text-btn rf-text-btn--danger",
              text: "Delete",
              "aria-label": `Delete ${s.title}`,
              onclick: () => {
                if (!confirm(`Delete "${s.title}" and its colorways and images?`)) return;
                structural(async () => {
                  await api(`/requests/${state.id}/items/${item.id}`, { method: "DELETE" });
                  state.items = state.items.filter((x) => x.id !== item.id);
                  draw();
                });
              },
            }),
          ),
        );
        // Drag by the handle (mouse); the arrow buttons do the same from the keyboard or a phone.
        const handle = li.querySelector(".rf-card__handle");
        handle.addEventListener("pointerdown", () => (li.draggable = true));
        li.addEventListener("dragstart", (e) => {
          dragId = item.id;
          e.dataTransfer.effectAllowed = "move";
          li.classList.add("is-dragging");
        });
        li.addEventListener("dragend", () => {
          li.draggable = false;
          li.classList.remove("is-dragging");
          list.querySelectorAll(".is-drop").forEach((x) => x.classList.remove("is-drop"));
        });
        li.addEventListener("dragover", (e) => {
          if (!dragId || dragId === item.id) return;
          e.preventDefault();
          li.classList.add("is-drop");
        });
        li.addEventListener("dragleave", () => li.classList.remove("is-drop"));
        li.addEventListener("drop", (e) => {
          e.preventDefault();
          if (dragId && dragId !== item.id) move(dragId, state.items.findIndex((x) => x.id === item.id));
          dragId = null;
        });
        return li;
      }),
    );
    if (!state.items.length) list.append(h("li", { class: "empty-state", text: "No items yet. Add one, paste a list of names, or bring in a folder of saved looks." }));
    count.textContent = `${state.items.length} item${state.items.length === 1 ? "" : "s"}`;
  };

  const count = h("p", { class: "rf-count", "aria-live": "polite" });

  // Quick add
  const quick = h("textarea", { rows: 5, placeholder: "4-pack mini push lights\nScalloped bowl\nSkimmer set" });
  const quickBtn = h("button", { type: "button", class: "btn", text: "Add items" });
  const updateQuick = () => {
    const n = parseQuickAdd(quick.value).length;
    quickBtn.textContent = n ? `Add ${n} item${n === 1 ? "" : "s"}` : "Add items";
    quickBtn.disabled = !n;
  };
  quick.addEventListener("input", updateQuick);
  quickBtn.addEventListener("click", () =>
    structural(async () => {
      quickBtn.disabled = true;
      await addItems(parseQuickAdd(quick.value));
      quick.value = "";
      updateQuick();
      draw();
    }),
  );
  updateQuick();

  // From a folder
  const folderSelect = h("select", {}, h("option", { value: "", text: "Loading your folders…" }));
  const folderBtn = h("button", { type: "button", class: "btn btn-secondary", text: "Add its looks" });
  api("/folders")
    .then(({ folders }) => {
      folderSelect.replaceChildren(
        h("option", { value: "", text: folders.length ? "Choose a folder" : "You have no folders yet" }),
        ...folders.map((f) => h("option", { value: f.id, text: `${f.name} (${f.item_count})` })),
      );
    })
    .catch(() => folderSelect.replaceChildren(h("option", { value: "", text: "Couldn't load folders" })));
  folderBtn.addEventListener("click", () =>
    structural(async () => {
      if (!folderSelect.value) return folderSelect.focus();
      await importFolder(folderSelect.value);
      draw();
    }),
  );

  draw();
  return [
    ...stepHeading("Items", "One card per item. Open an item to add its images, colorways and packaging."),
    h(
      "div",
      { class: "rf-toolbar" },
      h("button", {
        type: "button",
        class: "btn",
        text: "Add an item",
        onclick: () =>
          structural(async () => {
            const { item } = await api(`/requests/${state.id}/items`, { method: "POST", body: { name: "" } });
            state.items.push(item);
            go({ step: "items", itemId: item.id });
          }),
      }),
      count,
    ),
    list,
    h(
      "details",
      { class: "rf-more" },
      h("summary", { text: "Quick add: paste a list of item names" }),
      field("Item names, one per line", quick, { hint: "Bullets and numbering are removed." }),
      quickBtn,
    ),
    h("details", { class: "rf-more" }, h("summary", { text: "Add the looks saved in a folder" }), field("Folder", folderSelect), folderBtn),
  ];
}

async function importFolder(folderId) {
  const { items: looks } = await api(`/folders/${encodeURIComponent(folderId)}`);
  for (const look of looks) {
    const { item } = await api(`/requests/${state.id}/items`, {
      method: "POST",
      body: {
        name: itemNameFromLook(look),
        material_slug: look.material_slug,
        finish_id: look.finish_id,
        logo_finish_id: look.logo_finish_id,
        graphic_id: look.graphic_id,
        notes: look.notes,
      },
    });
    state.items.push(item);
  }
  return looks.length;
}

// ---------------------------------------------------------------------------------------------
// Item editor
// ---------------------------------------------------------------------------------------------

const SECTIONS = [
  ["basics", "Basics"],
  ["finish", "Finish and layout"],
  ["images", "Images"],
  ["colorways", "Colorways"],
  ["packaging", "Packaging"],
  ["notes", "Notes"],
];

async function catalogFor(material) {
  if (!state.catalogs.has(material)) {
    state.catalogs.set(material, api(`/catalog?material=${encodeURIComponent(material)}`).catch(() => null));
  }
  return state.catalogs.get(material);
}

function renderItemEditor(item) {
  const save = (patch) => saver.queue(`item:${item.id}`, patch);
  const set = (name) => (value) => {
    item[name] = typeof value === "string" ? value.trim() || null : value;
    save({ [name]: item[name] });
    if (name === "name" || name === "option_label") titleEl.textContent = itemSummary(item).title;
  };
  const titleEl = h("span", { text: itemSummary(item).title });
  const index = state.items.indexOf(item);
  const defaultBrand = state.request.default_brand;

  const sectionNav = h(
    "nav",
    { class: "rf-sections", "aria-label": "Item sections" },
    SECTIONS.map(([id, label]) => h("a", { href: `#sec-${id}`, onclick: (e) => (e.preventDefault(), document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), document.getElementById(`sec-${id}`)?.querySelector("h3")?.focus()) }, label)),
  );
  const section = (id, label, ...children) =>
    h("section", { class: "rf-section", id: `sec-${id}`, "aria-labelledby": `sec-${id}-h` }, h("h3", { id: `sec-${id}-h`, tabindex: "-1", text: label }), ...children);

  // Basics
  const cats = datalist(CATEGORIES);
  const basics = section(
    "basics",
    "Basics",
    h(
      "div",
      { class: "rf-grid" },
      field("Item name", textInput(item.name, set("name"), { maxlength: 200, placeholder: "4-pack mini push LED lights" }), { required: true, wide: true, name: "name" }),
      field("Option label", textInput(item.option_label, set("option_label"), { maxlength: 60, placeholder: "Option 1" }), { name: "option_label" }),
      field("Item number", textInput(item.item_number, set("item_number"), { maxlength: 40, inputmode: "numeric" }), { name: "item_number" }),
      field("Stock image ID", textInput(item.stock_image_id, set("stock_image_id"), { maxlength: 40 }), { name: "stock_image_id", hint: "The number on pattern artwork, if any" }),
      field("Category", textInput(item.category, set("category"), { list: cats.id, maxlength: 80 }), { name: "category" }),
      cats.el,
      field("Vendor or factory", textInput(item.vendor, set("vendor"), { maxlength: 200 }), { name: "vendor" }),
      field("Dimensions", textInput(item.dimensions, set("dimensions"), { maxlength: 400, placeholder: "6 × 3.4 × 1.8 in" }), { name: "dimensions", hint: "Several parts? List each." }),
      h("div", { class: "rf-field" }, checkbox("New item", !!item.is_new, set("is_new"))),
    ),
  );

  // Finish and layout
  const materialSelect = h("select", {}, h("option", { value: "", text: "Not set" }));
  const graphicSelect = h("select", {}, h("option", { value: "", text: "None" }));
  const fillGraphics = async () => {
    const material = item.material_slug;
    graphicSelect.replaceChildren(h("option", { value: "", text: material ? "None" : "Choose a material first" }));
    if (!material) return;
    const cat = await catalogFor(material);
    for (const g of cat?.graphicApplicationTypes ?? []) graphicSelect.add(new Option(g.uiLabel ?? g.label, g.id));
    graphicSelect.value = item.graphic_id ?? "";
  };
  catalogFor(item.material_slug || "stainless_steel").then((cat) => {
    for (const m of cat?.materials ?? []) materialSelect.add(new Option(m.label, m.slug));
    materialSelect.value = item.material_slug ?? "";
    fillGraphics();
  });
  materialSelect.addEventListener("change", () => {
    set("material_slug")(materialSelect.value);
    fillGraphics();
  });
  graphicSelect.addEventListener("change", () => set("graphic_id")(graphicSelect.value));

  const finishButton = (fieldName, nameKey, hexKey, imageKey, label) => {
    const btn = h("button", { type: "button", class: "rf-color-btn", "data-field": fieldName });
    const draw = () =>
      btn.replaceChildren(
        item[imageKey] ? finishPhoto(item[imageKey], "rf-finish-photo--btn") : swatch(item[hexKey]),
        h("span", { text: item[nameKey] || `Choose ${label.toLowerCase()}` }),
      );
    draw();
    btn.addEventListener("click", () =>
      openPicker({
        title: label,
        tabs: ["finish"],
        material: item.material_slug,
        onPick: (pick) => {
          item[fieldName] = pick.finish_id ?? null;
          item[nameKey] = pick.finish_name ?? null;
          item[hexKey] = pick.finish_hex ?? null;
          item[imageKey] = pick.finish_image ?? null;
          save({ [fieldName]: item[fieldName] });
          draw();
          btn.focus();
        },
      }),
    );
    return btn;
  };
  const logo = effectiveBrand(item.product_logo, defaultBrand);
  const finish = section(
    "finish",
    "Finish and layout",
    choiceGroup("Layout", "arr", ARRANGEMENTS, item.arrangement, set("arrangement"), { required: true, fieldName: "arrangement" }),
    choiceGroup("Packed or unpacked", "pkst", PACKAGING_STATES, item.packaging_state, set("packaging_state"), { fieldName: "packaging_state" }),
    h(
      "div",
      { class: "rf-grid" },
      field("Finish for all renders", textInput(item.finish_text, set("finish_text"), { maxlength: 400, placeholder: "Clear glass with a colored PP top" }), { wide: true, name: "finish_text" }),
      field("Material", materialSelect, { name: "material_slug" }),
      field("Graphic application", graphicSelect, { name: "graphic_id" }),
      h("div", { class: "rf-field" }, h("span", { class: "rf-label", text: "Body finish" }), finishButton("finish_id", "finish_name", "finish_hex", "finish_image_url", "Body finish")),
      h("div", { class: "rf-field" }, h("span", { class: "rf-label", text: "Logo finish" }), finishButton("logo_finish_id", "logo_finish_name", "logo_finish_hex", "logo_finish_image_url", "Logo finish")),
      field("Logo on product", textInput(item.product_logo, set("product_logo"), { maxlength: 80, placeholder: logo.isDefault ? `${logo.value} (program default)` : "Brand name, or n/a" }), { name: "product_logo" }),
      h("div", { class: "rf-field" }, checkbox("Render at 1:1 scale", !!item.render_1to1, set("render_1to1"))),
    ),
  );

  // Images
  const imagesBox = h("div");
  const refsBox = h("div");
  const pathInput = h("input", { type: "text", placeholder: "\\\\server\\renders\\…\\front.jpg", spellcheck: "false" });
  const byKind = (kinds) => (item.assets ?? []).filter((a) => kinds.includes(a.kind));
  const refsZone = { current: null };
  queueMicrotask(() => {
    mountFileDrop(imagesBox, {
      requestId: state.id,
      itemId: item.id,
      kind: "item_image",
      label: "Item images",
      assets: byKind(["item_image"]),
      onChange: (list) => (item.assets = [...byKind(["reference_render", "reference_graphic"]), ...list]),
    });
    refsZone.current = mountFileDrop(refsBox, {
      requestId: state.id,
      itemId: item.id,
      kind: "reference_render",
      label: "Reference renders and graphics",
      assets: byKind(["reference_render", "reference_graphic"]),
      onChange: (list) => (item.assets = [...byKind(["item_image"]), ...list]),
    });
  });
  const addPath = async () => {
    const path = pathInput.value.trim();
    if (!path) return pathInput.focus();
    try {
      const { asset } = await api(`/requests/${state.id}/assets`, { method: "POST", body: { item_id: item.id, kind: "reference_render", legacy_path: path } });
      item.assets = [...(item.assets ?? []), asset];
      refsZone.current?.setAssets(byKind(["reference_render", "reference_graphic"]));
      pathInput.value = "";
    } catch (err) {
      showError(err);
    }
  };
  pathInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), addPath()));
  // A labelled 3D snapshot: the Studio opens on this item's look and sends the view back here.
  const snapshotsBox = h("div");
  const snapshotHref = () => {
    const q = new URLSearchParams({ request: state.id, item: item.id, item_name: itemSummary(item).title });
    if (item.material_slug) q.set("material", item.material_slug);
    if (item.finish_id) q.set("body", item.finish_id);
    if (item.logo_finish_id) q.set("logo", item.logo_finish_id);
    if (item.graphic_id) q.set("graphic", item.graphic_id);
    return `/studio/?${q}`;
  };
  queueMicrotask(() =>
    mountFileDrop(snapshotsBox, {
      requestId: state.id,
      itemId: item.id,
      kind: "snapshot",
      label: "3D snapshots",
      assets: byKind(["snapshot"]),
      allowUpload: false,
      onChange: (list) => (item.assets = [...(item.assets ?? []).filter((a) => a.kind !== "snapshot"), ...list]),
    }),
  );
  const images = section(
    "images",
    "Images",
    h("h4", { text: "3D snapshots" }),
    h("p", { class: "rf-hint", text: "Show ID exactly which parts, colors and angle you mean: frame the view in the Studio and snap it. Each snapshot is labelled with its angle and finishes." }),
    h("a", { class: "btn btn-secondary rf-snapshot-link", href: snapshotHref(), onclick: () => saver.flush().catch(() => {}) }, "Take a 3D snapshot"),
    snapshotsBox,
    h("p", { class: "rf-hint", "data-field": "images", text: "Paste, drop or choose images; on a phone you can take a photo. Each item needs at least one image or reference." }),
    h("h4", { text: "Item images" }),
    imagesBox,
    h("h4", { text: "Reference renders and graphics" }),
    refsBox,
    h("div", { class: "rf-inline-add" }, field("Or add an office server path", pathInput, { hint: "Opens on the office network only; ID can copy it." }), h("button", { type: "button", class: "btn btn-secondary", text: "Add path", onclick: addPath })),
  );

  // Colorways
  const colorways = section("colorways", "Colorways", renderColorways(item));

  // Packaging
  const packagingBody = h("div", { class: "rf-packaging" });
  const drawPackaging = () => {
    const brand = effectiveBrand(item.packaging_brand, defaultBrand);
    const types = datalist(PACKAGING_TYPES);
    const others = state.items.filter((x) => x.id !== item.id);
    const reuseSelect = h("select", {}, h("option", { value: "", text: others.length ? "Choose an item" : "No other items yet" }), others.map((o) => h("option", { value: o.id, text: itemSummary(o).title })));
    reuseSelect.value = item.dieline_item_id ?? "";
    reuseSelect.addEventListener("change", () => set("dieline_item_id")(reuseSelect.value));
    packagingBody.replaceChildren(
      ...(item.packaging_needed === "yes"
        ? [
            h(
              "div",
              { class: "rf-grid" },
              field("Packaging type", textInput(item.packaging_type, set("packaging_type"), { list: types.id, maxlength: 80 }), { required: true, name: "packaging_type", hint: "Pick from the list or type another" }),
              types.el,
              field("Packaging brand", textInput(item.packaging_brand, set("packaging_brand"), { maxlength: 80, placeholder: brand.isDefault ? `${brand.value} (program default)` : "" }), { name: "packaging_brand", required: !defaultBrand }),
              h("div", { class: "rf-field" }, checkbox("Peggable", !!item.peggable, set("peggable"))),
            ),
            choiceGroup("Dieline", "dl", DIELINE_STATUSES, item.dieline_status, (v) => (set("dieline_status")(v), drawPackaging()), { required: true, fieldName: "dieline_status" }),
            item.dieline_status === "reuse_item" ? field("Reuse the dieline from", reuseSelect, { name: "dieline_item_id", required: true }) : null,
            item.dieline_status === "reuse_other" ? field("Which program's dieline", textInput(item.dieline_note, set("dieline_note"), { maxlength: 400 }), { name: "dieline_note", required: true }) : null,
            field("How to arrange it in the pack", textInput(item.packaging_arrangement, set("packaging_arrangement"), { maxlength: 400, placeholder: "Small skimmer on the large one, handles side by side" }), { name: "packaging_arrangement", wide: true }),
          ]
        : []),
    );
  };
  drawPackaging();
  const packaging = section(
    "packaging",
    "Packaging",
    choiceGroup("Packaging needed", "pkn", PACKAGING_NEEDED, item.packaging_needed, (v) => (set("packaging_needed")(v), drawPackaging()), { required: true, fieldName: "packaging_needed" }),
    packagingBody,
  );

  // Notes
  const notes = section(
    "notes",
    "Notes",
    field("Render instructions", textArea(item.notes, set("notes"), { rows: 5, maxlength: 4000, placeholder: "Lid slightly open; handle bottom in bamboo" }), { name: "notes", wide: true }),
    field("Reuse an existing render", textInput(item.reuse_render_note, set("reuse_render_note"), { maxlength: 400, placeholder: "Already rendered; save a copy with this line review" }), { name: "reuse_render_note", wide: true }),
  );

  const prev = state.items[index - 1];
  const next = state.items[index + 1];
  const itemPager = h(
    "nav",
    { class: "rf-item-pager", "aria-label": "Other items" },
    prev ? h("a", { href: `#step=items&item=${encodeURIComponent(prev.id)}`, text: `← ${itemSummary(prev).title}` }) : h("span"),
    next ? h("a", { href: `#step=items&item=${encodeURIComponent(next.id)}`, text: `${itemSummary(next).title} →` }) : h("span"),
  );

  return [
    h("p", { class: "rf-back" }, h("a", { href: "#step=items", text: "← All items" })),
    h("h2", { class: "rf-panel__title", tabindex: "-1" }, h("span", { class: "rf-panel__kicker", text: `Item ${index + 1} of ${state.items.length}` }), titleEl),
    sectionNav,
    basics,
    finish,
    images,
    colorways,
    packaging,
    notes,
    itemPager,
  ];
}

function renderColorways(item) {
  const wrap = h("div", { class: "rf-colorways" });
  const refresh = (fresh) => {
    if (fresh) {
      item.variants = fresh.variants;
      item.render_each_palette_color = fresh.render_each_palette_color;
    }
    wrap.replaceChildren(...build());
  };
  const call = (path, method = "POST", body) =>
    structural(async () => {
      const res = await api(`/requests/${state.id}${path}`, { method, body });
      refresh(res.item);
      return res;
    });

  function build() {
    const preview = palettePreview(state.palette.filter((p) => p.id), item.variants);
    const each = h(
      "div",
      { class: "rf-each" },
      checkbox("Render in every palette color", !!item.render_each_palette_color, (v) => {
        item.render_each_palette_color = v;
        saver.queue(`item:${item.id}`, { render_each_palette_color: v });
        wrap.replaceChildren(...build());
        wrap.querySelector(".rf-each input")?.focus();
      }, { "data-field": "render_each_palette_color" }),
    );
    if (item.render_each_palette_color) {
      if (!state.palette.length) {
        each.append(h("p", { class: "rf-hint", text: "Add the program palette first (step 2)." }));
      } else if (!preview.length) {
        each.append(h("p", { class: "rf-hint", text: "Every palette color already has a colorway." }));
      } else {
        const part = h("input", { type: "text", value: "All", maxlength: 80 });
        each.append(
          h("p", { class: "rf-hint", text: `This will add ${preview.length} colorway${preview.length === 1 ? "" : "s"}:` }),
          h("ul", { class: "rf-chips" }, preview.map((p) => h("li", { class: "rf-chip" }, swatch(p.hex), h("span", { text: p.label })))),
          h(
            "div",
            { class: "rf-inline-add" },
            field("Part they color", part, { hint: "For example Body or Basket" }),
            h("button", {
              type: "button",
              class: "btn",
              text: `Add ${preview.length} colorway${preview.length === 1 ? "" : "s"}`,
              onclick: () => call(`/items/${item.id}/expand-palette`, "POST", { part: part.value.trim() || "All" }),
            }),
          ),
        );
      }
    }

    const variants = (item.variants ?? []).map((v, i) => renderVariant(item, v, i, call));
    const addColorway = h("button", {
      type: "button",
      class: "btn btn-secondary",
      text: "Add a colorway",
      onclick: async () => {
        const last = item.variants?.at(-1);
        // Lineups repeat the same parts, so a new colorway starts with the last one's part names.
        const parts = (last?.parts ?? []).map((p) => ({ part: p.part }));
        const res = await call(`/items/${item.id}/variants`, "POST", { label: `Colorway ${(item.variants?.length ?? 0) + 1}`, parts });
        if (res) wrap.querySelector(`[data-variant="${res.variant_id}"] input`)?.focus();
      },
    });
    return [
      h("p", { class: "rf-hint", text: "Colorways or sets: each names the color of each part. Tick \"ID to help\" where you want ID to suggest a color." }),
      each,
      h("ol", { class: "rf-variants" }, variants),
      addColorway,
    ];
  }
  wrap.append(...build());
  return wrap;
}

function renderVariant(item, v, i, call) {
  const save = (patch) => saver.queue(`variant:${v.id}`, patch);
  const saveParts = () => save({ parts: true });
  const quantity = h("input", { type: "number", min: 1, max: 999, inputmode: "numeric", value: v.quantity ?? "" });
  quantity.addEventListener("input", () => save({ quantity: quantity.value ? Number(quantity.value) : null }));

  const partsList = h("ul", { class: "rf-parts" });
  const drawParts = () => {
    partsList.replaceChildren(
      ...v.parts.map((p, j) => {
        const chip = h("button", { type: "button", class: "rf-color-btn", "data-field": "color" });
        const drawChip = () => {
          const c = partColor(p, state.palette);
          chip.replaceChildren(swatch(c.hex), h("span", { text: c.text }));
          chip.classList.toggle("is-empty", !!c.empty);
          chip.setAttribute("aria-label", `Color for ${p.part || `part ${j + 1}`}: ${c.text}. Change`);
        };
        drawChip();
        chip.addEventListener("click", () =>
          openPicker({
            title: `Color for ${p.part || `part ${j + 1}`}`,
            tabs: ["palette", "finish", "pantone", "material"],
            material: item.material_slug,
            current: p,
            onPick: (pick) => {
              Object.assign(p, { color_kind: null, pantone: null, hex: null, palette_id: null, finish_id: null, material_text: null, finish_name: null, finish_hex: null }, pick);
              saveParts();
              drawChip();
              chip.focus();
            },
          }),
        );
        return h(
          "li",
          { class: "rf-part" },
          field("Part", textInput(p.part, (val) => ((p.part = val), saveParts()), { maxlength: 80, placeholder: "Handle" }), { name: "part" }),
          h("div", { class: "rf-field" }, h("span", { class: "rf-label", text: "Color" }), chip),
          checkbox("ID to help", !!p.needs_help, (val) => ((p.needs_help = val), saveParts(), drawChip())),
          h("button", {
            type: "button",
            class: "rf-icon-btn",
            "aria-label": `Remove part ${p.part || j + 1}`,
            text: "✕",
            onclick: () => {
              v.parts.splice(j, 1);
              saveParts();
              drawParts();
            },
          }),
        );
      }),
    );
  };
  drawParts();

  const n = item.variants.length;
  return h(
    "li",
    { class: "rf-variant", "data-variant": v.id },
    h(
      "div",
      { class: "rf-variant__head" },
      field("Colorway or set", textInput(v.label, (val) => ((v.label = val), save({ label: val })), { maxlength: 80 }), { name: "label", required: true }),
      field("Print or pattern", textInput(v.print_name, (val) => ((v.print_name = val), save({ print_name: val.trim() || null })), { maxlength: 120 })),
      field("Pieces", quantity),
      h(
        "div",
        { class: "rf-row-actions" },
        h("button", { type: "button", class: "rf-icon-btn", "aria-label": `Move ${v.label || "colorway"} up`, text: "↑", disabled: i === 0, onclick: () => reorderVariants(item, v.id, i - 1, call) }),
        h("button", { type: "button", class: "rf-icon-btn", "aria-label": `Move ${v.label || "colorway"} down`, text: "↓", disabled: i === n - 1, onclick: () => reorderVariants(item, v.id, i + 1, call) }),
        h("button", {
          type: "button",
          class: "rf-icon-btn",
          "aria-label": `Delete ${v.label || "colorway"}`,
          text: "✕",
          onclick: () => confirm(`Delete ${v.label || "this colorway"}?`) && call(`/variants/${v.id}`, "DELETE"),
        }),
      ),
    ),
    partsList,
    h("button", {
      type: "button",
      class: "rf-text-btn",
      text: "Add a part",
      onclick: () => {
        v.parts.push({ part: "", needs_help: false });
        saveParts();
        drawParts();
        partsList.lastElementChild?.querySelector("input")?.focus();
      },
    }),
  );
}

function reorderVariants(item, id, to, call) {
  const ids = item.variants.map((v) => v.id).filter((x) => x !== id);
  ids.splice(to, 0, id);
  call(`/items/${item.id}/variants/reorder`, "POST", { ids });
}

// ---------------------------------------------------------------------------------------------
// Color and finish picker
// ---------------------------------------------------------------------------------------------

const TAB_LABELS = { palette: "Program palette", finish: "Finish Library", pantone: "Pantone code", material: "Material" };

function openPicker({ title, tabs, material, current = {}, onPick }) {
  const returnFocus = document.activeElement;
  const pick = (value) => {
    dialog.close();
    onPick(value);
  };
  const initial = tabs.includes(current.color_kind) ? current.color_kind : tabs[0];
  const tabButtons = [];
  const panels = {};

  const select = (id, focus = false) => {
    for (const b of tabButtons) {
      const on = b.dataset.tab === id;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    for (const [k, p] of Object.entries(panels)) p.hidden = k !== id;
  };

  const tablist = h("div", { class: "rf-tabs", role: "tablist", "aria-label": "Color source" });
  tabs.forEach((id) => {
    const b = h("button", { type: "button", role: "tab", id: `tab-${id}`, "aria-controls": `tabpanel-${id}`, "data-tab": id, text: TAB_LABELS[id], onclick: () => select(id) });
    b.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(id);
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        select(tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length], true);
      }
    });
    tabButtons.push(b);
    tablist.append(b);
  });

  const tabpanel = (id, ...children) => (panels[id] = h("div", { role: "tabpanel", id: `tabpanel-${id}`, "aria-labelledby": `tab-${id}`, class: "rf-tabpanel" }, ...children));

  if (tabs.includes("palette")) {
    const saved = state.palette.filter((p) => p.id);
    tabpanel(
      "palette",
      saved.length
        ? h("ul", { class: "rf-pick-grid" }, saved.map((p) => h("li", {}, h("button", { type: "button", class: "rf-pick", onclick: () => pick({ color_kind: "palette", palette_id: p.id, pantone: p.pantone, hex: p.hex }) }, swatch(p.hex), h("span", { text: [p.name, p.pantone].filter(Boolean).join(" · ") || "Unnamed color" })))))
        : h("p", { class: "rf-hint", text: "No palette yet. Add colors on the Palette step." }),
    );
  }

  if (tabs.includes("finish")) {
    const search = h("input", { type: "search", placeholder: "Search finishes: matte, gold, speckle…", "aria-label": "Search the Finish Library" });
    const results = h("ul", { class: "rf-pick-grid", "aria-live": "polite" });
    const folderSelect = h("select", { "aria-label": "Or pick from one of your folders" }, h("option", { value: "", text: "Or pick from a folder…" }));
    const showFinishes = (list) =>
      results.replaceChildren(
        ...(list.length
          ? list.map((f) =>
              h("li", {}, h("button", { type: "button", class: "rf-pick rf-pick--finish", onclick: () => pick({ color_kind: "finish", finish_id: f.id, finish_name: f.name, finish_hex: f.hex_color ?? null, finish_image: f.image_url ?? null }) }, f.image_url ? finishPhoto(f.image_url) : swatch(f.hex_color, "rf-swatch--lg"), h("span", { text: f.name }), f.category ? h("small", { text: f.category }) : null)),
            )
          : [h("li", { class: "rf-hint", text: "No finishes match." })]),
      );
    let t;
    const run = () =>
      api(`/finishes?limit=40${material ? `&material=${encodeURIComponent(material)}` : ""}${search.value.trim() ? `&q=${encodeURIComponent(search.value.trim())}` : ""}`)
        .then(({ finishes }) => showFinishes(finishes))
        .catch(() => results.replaceChildren(h("li", { class: "rf-hint", text: "Couldn't search the library." })));
    search.addEventListener("input", () => (clearTimeout(t), (t = setTimeout(run, 250))));
    api("/folders")
      .then(({ folders }) => folders.forEach((f) => folderSelect.add(new Option(`${f.name} (${f.item_count})`, f.id))))
      .catch(() => {});
    folderSelect.addEventListener("change", async () => {
      if (!folderSelect.value) return run();
      const { items } = await api(`/folders/${encodeURIComponent(folderSelect.value)}`);
      showFinishes(items.map((i) => ({ id: i.finish_id, name: i.finish_name, hex_color: i.finish_hex_color, image_url: i.finish_image_url, category: i.material_label })));
    });
    run();
    tabpanel(
      "finish",
      h("p", { class: "rf-hint", text: material ? "Showing finishes for this item's material." : "Showing every material; set the item's material to narrow it." }),
      search,
      folderSelect,
      results,
    );
  }

  if (tabs.includes("pantone")) {
    const code = h("input", { type: "text", value: current.color_kind === "pantone" ? current.pantone ?? "" : "", placeholder: "4155 C", maxlength: 40 });
    const color = h("input", { type: "color", value: current.hex ?? "#cccccc" });
    let useHex = !!(current.color_kind === "pantone" && current.hex);
    color.addEventListener("input", () => (useHex = true));
    tabpanel(
      "pantone",
      field("Pantone code", code, { hint: "Kept as text. Pick a swatch below if you want one shown." }),
      field("Swatch (optional)", color),
      h("button", {
        type: "button",
        class: "btn",
        text: "Use this color",
        onclick: () => (code.value.trim() || useHex ? pick({ color_kind: "pantone", pantone: code.value.trim() || null, hex: useHex ? color.value : null }) : code.focus()),
      }),
    );
  }

  if (tabs.includes("material")) {
    const words = datalist(MATERIAL_WORDS);
    const text = h("input", { type: "text", list: words.id, value: current.color_kind === "material" ? current.material_text ?? "" : "", placeholder: "Bamboo", maxlength: 120 });
    tabpanel(
      "material",
      field("Material or plain color", text),
      words.el,
      h("button", { type: "button", class: "btn", text: "Use this", onclick: () => (text.value.trim() ? pick({ color_kind: "material", material_text: text.value.trim() }) : text.focus()) }),
    );
  }

  dialog.replaceChildren(
    h(
      "div",
      { class: "rf-dialog__inner" },
      h("div", { class: "rf-dialog__head" }, h("h2", { id: "rf-dialog-title", text: title }), h("button", { type: "button", class: "rf-icon-btn", "aria-label": "Close", text: "✕", onclick: () => dialog.close() })),
      tabs.length > 1 ? tablist : null,
      ...Object.values(panels),
      h(
        "div",
        { class: "rf-dialog__foot" },
        h("button", { type: "button", class: "rf-text-btn", text: "Clear", onclick: () => pick({}) }),
        h("button", { type: "button", class: "btn btn-secondary", text: "Cancel", onclick: () => dialog.close() }),
      ),
    ),
  );
  select(initial);
  dialog.addEventListener("close", () => returnFocus?.focus?.(), { once: true });
  dialog.showModal();
  (panels[initial].querySelector("input, button") ?? tabButtons[0])?.focus();
}

// ---------------------------------------------------------------------------------------------
// Step 5: Review and submit
// ---------------------------------------------------------------------------------------------

function renderReview() {
  const problemsBox = h("div", { class: "rf-problems", "aria-live": "polite" }, h("p", { class: "rf-hint", text: "Checking…" }));
  const named = (state.people ?? []).length;
  const submit = h("button", {
    type: "button",
    class: "btn",
    text: named ? `Submit and notify ${named} ${named === 1 ? "person" : "people"}` : "Submit to ID",
    disabled: true,
  });
  const r = state.request;
  const submitted = r.status !== "Draft";

  const check = async () => {
    await saver.flush().catch(() => {});
    const { problems } = await api(`/requests/${state.id}/check`);
    drawProblems(problems);
    setProblems(problems);
  };
  const drawProblems = (problems) => {
    if (!problems.length) {
      problemsBox.replaceChildren(h("p", { class: "rf-ok", text: submitted ? "Everything ID needs is filled in." : "Ready to submit. Everything ID needs is filled in." }));
      submit.disabled = submitted;
      return;
    }
    submit.disabled = true;
    problemsBox.replaceChildren(
      h("p", { class: "rf-problems__title", text: `${problems.length} thing${problems.length === 1 ? "" : "s"} to fix before submitting:` }),
      h(
        "ul",
        {},
        problems.map((p) =>
          h("li", {}, h("a", { href: "#", onclick: (e) => (e.preventDefault(), go({ ...problemTarget(p), step: problemTarget(p).step })) , text: p.message })),
        ),
      ),
    );
  };
  submit.addEventListener("click", async () => {
    submit.disabled = true;
    try {
      await saver.flush();
      await api(`/requests/${state.id}`, { method: "PATCH", body: { status: "Submitted" } });
      state.request.status = "Submitted";
      state.request.submitted_at = new Date().toISOString();
      renderHeader();
      const told = (state.people ?? []).length;
      setBanner(
        told
          ? `Submitted. ${told} ${told === 1 ? "person has" : "people have"} been emailed, and you can keep editing.`
          : "Submitted. The render team can see it now, and you can keep editing.",
        "success",
      );
      render();
    } catch (err) {
      if (err.status === 422) {
        drawProblems(err.data.problems ?? []);
        setProblems(err.data.problems ?? []);
      }
      else showError(err);
    }
  });
  check().catch(showError);

  const facts = h(
    "dl",
    { class: "rf-facts" },
    [
      ["Program", r.title],
      ["Account", r.account],
      ["Round", r.round],
      ["Meeting", formatDate(r.meeting_date)],
      ["Due", formatDate(r.deadline)],
      ["Default brand", r.default_brand],
    ].map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v ?? "—" }))),
  );
  const palette = state.palette.filter((p) => p.id);
  return [
    ...stepHeading("Review and submit", submitted ? `Submitted ${formatDate(r.submitted_at?.slice(0, 10))}. Changes you make still save.` : "Check the request, fix anything listed, then submit. Until then only you can see it."),
    problemsBox,
    submitted ? null : submit,
    h("section", { class: "rf-subsection" }, h("h3", { text: "Program" }), facts),
    palette.length ? h("section", { class: "rf-subsection" }, h("h3", { text: "Palette" }), h("ul", { class: "rf-chips" }, palette.map((p) => h("li", { class: "rf-chip" }, swatch(p.hex), h("span", { text: [p.name, p.pantone].filter(Boolean).join(" · ") }))))) : null,
    h(
      "section",
      { class: "rf-subsection" },
      h("h3", { text: `Items (${state.items.length})` }),
      h(
        "ol",
        { class: "rf-review-items" },
        state.items.map((item) => {
          const s = itemSummary(item);
          return h("li", {}, h("a", { href: `#step=items&item=${encodeURIComponent(item.id)}`, text: s.title }), h("span", { class: "rf-card__meta", text: ` ${s.arrangement} · ${s.packaging} · ${s.colorways}` }));
        }),
      ),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Prefill from the Studio (?material=&body=&logo=&graphic=) or a folder (?folder=)
// ---------------------------------------------------------------------------------------------

function prefillNote() {
  const p = new URLSearchParams(location.search);
  if (p.get("body")) return "The look you picked in the Studio becomes the first item once the draft is saved.";
  if (p.get("folder")) return "The looks in your folder become items once the draft is saved.";
  return null;
}

async function applyPrefill(params) {
  try {
    if (params.get("folder")) {
      const n = await importFolder(params.get("folder"));
      setBanner(`Added ${n} item${n === 1 ? "" : "s"} from your folder.`, "success");
    } else if (params.get("body")) {
      const { item } = await api(`/requests/${state.id}/items`, {
        method: "POST",
        body: {
          material_slug: params.get("material") || null,
          finish_id: params.get("body"),
          logo_finish_id: params.get("logo") || null,
          graphic_id: params.get("graphic") || null,
        },
      });
      const name = itemNameFromLook(item);
      await api(`/requests/${state.id}/items/${item.id}`, { method: "PATCH", body: { name } });
      item.name = name;
      replaceItem(item);
      setBanner("Added your Studio look as the first item.", "success");
    }
  } catch (err) {
    showError(err);
  }
}

// ---------------------------------------------------------------------------------------------
// Loading and rendering
// ---------------------------------------------------------------------------------------------

async function load(id) {
  const data = await api(`/requests/${encodeURIComponent(id)}`);
  if (data.my_access !== "edit") {
    const err = new Error("You can view this request but not edit it.");
    err.status = 403;
    throw err;
  }
  state.id = id;
  state.request = data.request;
  state.palette = data.palette.map((p) => ({ id: p.id, name: p.name, pantone: p.pantone, hex: p.hex }));
  state.items = data.items;
  state.assets = data.assets;
  state.followups = data.followups;
  state.canManage = data.can_manage_access;
  state.access = data.access ?? null;
  state.people = data.people ?? [];
  if (state.canManage) state.departments = (await loadAccessDefaults().catch(() => ({ departments: [] }))).departments;
}

function render() {
  const route = readRoute();
  if (!state.id && route.step !== "program") return go({ step: "program" }, { replace: true });
  renderHeader();
  renderStepper(route.step);
  renderPager(route.step);
  renderLeft();

  let nodes;
  if (route.step === "program") nodes = renderProgram();
  else if (route.step === "palette") nodes = renderPalette();
  else if (route.step === "packaging") nodes = renderPackaging();
  else if (route.step === "review") nodes = renderReview();
  else {
    const item = route.itemId ? findItem(route.itemId) : null;
    nodes = item ? renderItemEditor(item) : renderItemList();
  }
  panel.replaceChildren(...nodes.flat().filter(Boolean));

  // Land on what the link pointed at: a field, a section, or the step's heading.
  requestAnimationFrame(() => {
    const target =
      (route.field && panel.querySelector(`[data-field="${route.field}"]`)) ||
      (route.section && panel.querySelector(`#sec-${route.section} h3`)) ||
      panel.querySelector(".rf-panel__title");
    if (route.section || route.field) target?.scrollIntoView({ block: "center" });
    const focusable = target?.matches("fieldset") ? target.querySelector("input") : target;
    focusable?.focus({ preventScroll: !!(route.section || route.field) });
  });
}

async function start() {
  const match = location.pathname.match(/^\/requests\/([A-Za-z0-9-]+)\/edit\/?$/);
  try {
    if (match) await load(match[1]);
    render();
    if (!match && new URLSearchParams(location.search).get("training") === "1") {
      setBanner("Training mode: this creates a private draft labelled [Training]. It will not be sent unless you deliberately submit it.", "success");
    }
    if (state.id) runCheck();
  } catch (err) {
    panel.replaceChildren(
      h("h2", { class: "rf-panel__title", text: err.status === 404 ? "Request not found" : "Couldn't open this request" }),
      h("p", { text: err.status === 404 ? "It may have been deleted, or it's someone else's draft." : err.message }),
      h("p", {}, h("a", { href: "/dashboard.html", text: "Back to render requests" })),
    );
    $("#rf-pager").replaceChildren();
  }
}

start();
