import { DEFAULT_CUSTOM, PRESETS, deriveTheme, loadAppearance, previewAppearance, resetAppearance, saveAppearance } from "../theme-prefs.js";
import { DEPARTMENTS, getLearningProgress, getMe, initials, listPeople, setPersonAdmin, signOut, updateMe } from "../session.js";
import { loadAccessDefaults, readAccessEditor, renderAccessEditor, saveAccessDefaults } from "../request-access-ui.js";

const $ = (id) => document.getElementById(id);
const nameInput = $("full_name");
const deptSelect = $("department");
const titleInput = $("job_title");
const status = $("profile-status");
const save = $("profile-save");

for (const d of DEPARTMENTS) deptSelect.add(new Option(d, d));

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function render(me) {
  nameInput.value = me.full_name || "";
  deptSelect.value = me.department || "";
  titleInput.value = me.job_title || "";
  $("email").value = me.email;
  $("avatar").textContent = initials(me);
  $("avatar-name").textContent = me.full_name || me.email;
  $("avatar-meta").textContent = [me.job_title, me.department].filter(Boolean).join(" · ") || me.email;
  const since = fmtDate(me.created_at);
  $("account-meta").textContent = `Signed in as ${me.email}${since ? `. Member since ${since}` : ""}.`;
}

const me = await getMe();
if (me) render(me);

async function renderLearningProgress() {
  try {
    const { modules = [], available = true } = await getLearningProgress();
    const byId = new Map(modules.map((row) => [row.moduleId, row]));
    let complete = 0;
    for (const card of document.querySelectorAll("[data-module]")) {
      const status = byId.get(card.dataset.module)?.status ?? "not_started";
      card.dataset.status = status;
      if (status === "completed") complete += 1;
      card.querySelector("[data-progress]").textContent =
        status === "completed" ? "Completed · Replay" : status === "in_progress" ? "In progress · Continue" : "Not started";
    }
    $("learning-total").textContent = available ? `${complete} of ${document.querySelectorAll("[data-module]").length} complete` : "Progress starts after the reporting migration";
  } catch {
    $("learning-total").textContent = "Progress is temporarily unavailable";
  }
}
renderLearningProgress();

/** Admins only: list everyone and grant or revoke Admin. Names are set as text, never as HTML. */
const adminsStatus = $("admins-status");
const adminsList = $("admins-list");
async function renderAdmins() {
  adminsList.replaceChildren();
  let people;
  try {
    people = await listPeople();
  } catch (err) {
    adminsStatus.textContent = err.message;
    return;
  }
  for (const p of people) {
    const isAdmin = p.team === "Admin";
    const row = document.createElement("li");
    row.className = "admins-row";
    const who = document.createElement("div");
    const name = document.createElement("b");
    name.textContent = p.full_name || p.email;
    const meta = document.createElement("span");
    meta.className = "admins-meta";
    meta.textContent = [p.full_name ? p.email : null, p.team || "No team yet"].filter(Boolean).join(" · ");
    who.append(name, meta);
    const button = document.createElement("button");
    button.type = "button";
    button.className = isAdmin ? "btn btn-secondary" : "btn btn-primary";
    button.textContent = isAdmin ? "Remove Admin" : "Make Admin";
    if (p.locked) {
      button.disabled = true;
      button.title = "Bootstrap admin: always Admin";
    }
    button.addEventListener("click", async () => {
      button.disabled = true;
      adminsStatus.textContent = "Saving…";
      try {
        await setPersonAdmin(p.id, !isAdmin);
        adminsStatus.textContent = `${isAdmin ? "Removed Admin from" : "Made Admin:"} ${p.full_name || p.email}.`;
        adminsStatus.classList.add("is-ok");
        await renderAdmins();
      } catch (err) {
        adminsStatus.textContent = err.message;
        button.disabled = false;
      }
    });
    row.append(who, button);
    adminsList.append(row);
  }
}
if (me?.team === "Admin") {
  $("admins-section").hidden = false;
  renderAdmins();
}

for (const input of [nameInput, titleInput, deptSelect]) {
  input.addEventListener("input", () => {
    status.textContent = "";
    status.classList.remove("is-ok");
  });
}

$("profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!nameInput.value.trim()) {
    $("name-error").textContent = "Enter your name.";
    nameInput.setAttribute("aria-invalid", "true");
    nameInput.focus();
    return;
  }
  $("name-error").textContent = "";
  nameInput.removeAttribute("aria-invalid");
  save.disabled = true;
  status.textContent = "Saving…";
  status.classList.remove("is-ok");
  try {
    const updated = await updateMe({
      full_name: nameInput.value,
      department: deptSelect.value || null,
      job_title: titleInput.value,
    });
    render(updated);
    document.dispatchEvent(new CustomEvent("core-home-profile-change", { detail: updated }));
    status.textContent = "Saved";
    status.classList.add("is-ok");
  } catch (err) {
    status.textContent = err.message;
  } finally {
    save.disabled = false;
  }
});

const accessEditor = $("access-editor");
const accessStatus = $("access-status");
try {
  const defaults = await loadAccessDefaults();
  renderAccessEditor(accessEditor, defaults.departments, defaults.access);
  if (!defaults.saved) {
    accessStatus.textContent = "Not saved yet: Industrial Design and Visualization can edit by default.";
  }
} catch (err) {
  accessStatus.textContent = err.message;
}
accessEditor.addEventListener("change", () => {
  accessStatus.textContent = "";
  accessStatus.classList.remove("is-ok");
});
$("access-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("access-save").disabled = true;
  accessStatus.textContent = "Saving…";
  accessStatus.classList.remove("is-ok");
  try {
    await saveAccessDefaults(readAccessEditor(accessEditor));
    accessStatus.textContent = "Saved. New requests will start with these settings.";
    accessStatus.classList.add("is-ok");
  } catch (err) {
    accessStatus.textContent = err.message;
  } finally {
    $("access-save").disabled = false;
  }
});

/** Appearance: theme presets, custom colours and spacing. Each change shows at once and is saved to the profile. */
const themeGrid = $("theme-grid");
const appearanceStatus = $("appearance-status");
let appearance = loadAppearance();
let saveTimer;

function flash(text, ok = false) {
  appearanceStatus.textContent = text;
  appearanceStatus.classList.toggle("is-ok", ok);
}

function swatch(colors) {
  const el = document.createElement("span");
  el.className = "theme-card__swatch";
  el.style.background = colors.bg;
  el.setAttribute("aria-hidden", "true");
  for (const c of [colors.ink, colors.ink, colors.accent]) {
    const bar = document.createElement("i");
    bar.style.background = c;
    el.append(bar);
  }
  el.children[1].style.opacity = "0.45";
  return el;
}

const cards = new Map();
for (const preset of [...PRESETS, { id: "custom", name: "Custom", note: "Your own three colours, below.", colors: appearance.custom ?? DEFAULT_CUSTOM }]) {
  const li = document.createElement("li");
  const card = document.createElement("button");
  card.type = "button";
  card.className = "theme-card";
  const name = document.createElement("b");
  name.textContent = preset.name;
  const note = document.createElement("span");
  note.className = "theme-card__note";
  note.textContent = preset.note;
  card.append(swatch(preset.colors), name, note);
  card.addEventListener("click", () => choose({ ...appearance, preset: preset.id, custom: preset.id === "custom" ? appearance.custom ?? { ...DEFAULT_CUSTOM } : appearance.custom }));
  li.append(card);
  themeGrid.append(li);
  cards.set(preset.id, card);
}

const colorInputs = ["bg", "ink", "accent"].map((key) => ({ key, color: $(`custom-${key}`), hex: $(`custom-${key}-hex`) }));

function paintControls() {
  const current = appearance.preset ?? (document.documentElement.dataset.luminaTheme === "dark" ? "charcoal" : "gallery");
  for (const [id, card] of cards) card.setAttribute("aria-pressed", String(id === current));
  const custom = appearance.custom ?? DEFAULT_CUSTOM;
  for (const { key, color, hex } of colorInputs) {
    color.value = custom[key];
    if (document.activeElement !== hex) hex.value = custom[key];
  }
  const swatchEl = cards.get("custom").firstElementChild;
  swatchEl.style.background = custom.bg;
  [...swatchEl.children].forEach((bar, i) => (bar.style.background = [custom.ink, custom.ink, custom.accent][i]));
  $("custom-warn").textContent = appearance.preset === "custom" ? deriveTheme(custom).warnings.join(" ") : "";
  document.querySelectorAll("[data-density]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.density === appearance.density)));
}

function choose(next) {
  appearance = previewAppearance(next);
  paintControls();
  flash("Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await saveAppearance(appearance);
      flash("Saved to your profile", true);
    } catch (err) {
      flash(`${err.message} It is still applied in this browser.`);
    }
  }, 500);
}

for (const { key, color, hex } of colorInputs) {
  const set = (value) => choose({ ...appearance, preset: "custom", custom: { ...(appearance.custom ?? DEFAULT_CUSTOM), [key]: value.toLowerCase() } });
  color.addEventListener("input", () => set(color.value));
  hex.addEventListener("input", () => {
    const value = hex.value.startsWith("#") ? hex.value : `#${hex.value}`;
    if (/^#[0-9a-f]{6}$/i.test(value)) set(value);
  });
  hex.addEventListener("blur", paintControls);
}
document.querySelectorAll("[data-density]").forEach((b) => b.addEventListener("click", () => choose({ ...appearance, density: b.dataset.density })));
$("appearance-reset").addEventListener("click", async () => {
  clearTimeout(saveTimer);
  try {
    await resetAppearance();
    appearance = loadAppearance();
    paintControls();
    flash("Back to the default look", true);
  } catch (err) {
    flash(err.message);
  }
});
document.addEventListener("lumina-theme-change", () => {
  appearance = loadAppearance();
  paintControls();
});
paintControls();

$("sign-out").addEventListener("click", () => signOut());
$("sign-out-all").addEventListener("click", () => {
  if (window.confirm("Sign out of the Finish Library on every device, including this one?")) signOut({ everywhere: true });
});
