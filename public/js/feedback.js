/**
 * Feedback widget: a button on every page that opens a small note form. People write what they
 * think, then paste, drag in or choose screenshots; the note goes to POST /api/feedback (saved,
 * filed in R2 and emailed to the Finish Library team). The server adds this script to every page it
 * serves, so a new page needs nothing. Spec: docs/19-feedback-notes.md.
 */
export const MAX_FILES = 6;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

const KINDS = [
  ["idea", "Idea"],
  ["bug", "Something's broken"],
  ["confusing", "Confusing"],
  ["other", "Other"],
];

/** Which of the picked files can be attached, and a message for each one that can't. */
export function acceptFiles(existing, incoming) {
  const accepted = [];
  const problems = [];
  for (const file of incoming) {
    if (!IMAGE_TYPES.includes(file.type)) problems.push(`${file.name || "That file"} isn't a PNG, JPG or WebP image.`);
    else if (file.size > MAX_FILE_BYTES) problems.push(`${file.name || "That image"} is over ${MAX_FILE_BYTES / 1048576} MB.`);
    else if (existing.length + accepted.length >= MAX_FILES) problems.push(`You can attach up to ${MAX_FILES} images.`);
    else accepted.push(file);
  }
  return { accepted, problems: [...new Set(problems)] };
}

/** A pasted screenshot has no name: give it a readable one. */
export function nameFor(file, n) {
  if (file.name && file.name !== "image.png") return file;
  const ext = file.type === "image/jpeg" ? "jpg" : file.type === "image/webp" ? "webp" : "png";
  return new File([file], `screenshot-${n}.${ext}`, { type: file.type });
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) node.append(c);
  return node;
}

const ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/></svg>`;

const MIN_KEY = "feedbackTabMinimized";
const readMin = () => {
  try { return localStorage.getItem(MIN_KEY) === "1"; } catch { return false; }
};
const saveMin = (on) => {
  try { localStorage.setItem(MIN_KEY, on ? "1" : "0"); } catch { /* private mode: the choice just lasts this page */ }
};

function mount() {
  if (window.top !== window || document.getElementById("fb-root")) return;
  const files = [];
  const urls = new Map();
  let sending = false;
  let pastedCount = 0;

  const toggle = el("button", { type: "button", class: "fb-toggle", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": "fb-panel", title: "Send feedback about this page" });
  toggle.innerHTML = `${ICON}<span>Feedback</span>`;

  const minBtn = el("button", { type: "button", class: "fb-min", "aria-label": "Minimize the Feedback tab", title: "Minimize this tab" }, "–");
  const tab = el("div", { class: "fb-tab" }, toggle, minBtn);

  const kindSel = el("div", { class: "fb-kinds", role: "radiogroup", "aria-label": "What kind of note is it?" });
  KINDS.forEach(([value, label], i) => {
    const id = `fb-kind-${value}`;
    kindSel.append(
      el("input", { type: "radio", name: "fb-kind", id, value, class: "fb-sr", checked: i === 0 }),
      el("label", { for: id }, label),
    );
  });
  const title = el("input", { type: "text", id: "fb-title", maxlength: "120", placeholder: "e.g. The finish wheel is hard to find", autocomplete: "off" });
  const details = el("textarea", { id: "fb-details", rows: "4", maxlength: "5000", placeholder: "What happened, what you expected, or what would make this better?" });
  const pickInput = el("input", { type: "file", accept: IMAGE_TYPES.join(","), multiple: true, class: "fb-sr", tabindex: "-1", "aria-hidden": "true" });
  const drop = el("button", { type: "button", class: "fb-drop" });
  drop.innerHTML = `<strong>Add screenshots</strong><span>Paste, drag and drop, or click to choose. Up to ${MAX_FILES} images, ${MAX_FILE_BYTES / 1048576} MB each.</span>`;
  const thumbs = el("ul", { class: "fb-thumbs", "aria-label": "Attached images" });
  const message = el("p", { class: "fb-msg", role: "status", "aria-live": "polite" });
  const send = el("button", { type: "submit", class: "fb-send" }, "Send note");
  const where = el("p", { class: "fb-where" });

  const form = el(
    "form",
    { class: "fb-form", novalidate: true },
    el("div", { class: "fb-field" }, el("span", { class: "fb-label" }, "Type"), kindSel),
    el("div", { class: "fb-field" }, el("label", { class: "fb-label", for: "fb-title" }, "Title"), title),
    el("div", { class: "fb-field" }, el("label", { class: "fb-label", for: "fb-details" }, "Details"), details),
    el("div", { class: "fb-field" }, drop, pickInput, thumbs),
    where,
    message,
    el("div", { class: "fb-actions" }, send),
  );

  const close = el("button", { type: "button", class: "fb-close", "aria-label": "Close feedback" }, "×");
  const minToggle = el("button", { type: "button", class: "fb-min-toggle" });
  const panel = el(
    "section",
    { id: "fb-panel", class: "fb-panel", role: "dialog", "aria-label": "Send feedback", hidden: true },
    el("header", { class: "fb-head" }, el("div", {}, el("h2", {}, "Send feedback"), el("p", {}, "Goes straight to the Finish Library team.")), close),
    el("div", { class: "fb-head-tools" }, minToggle),
    form,
  );
  const root = el("div", { id: "fb-root", class: "fb-root" }, panel, tab);
  document.body.append(root);

  const say = (text, bad = false) => {
    message.textContent = text;
    message.classList.toggle("is-error", bad);
  };

  function renderThumbs() {
    thumbs.replaceChildren(
      ...files.map((file, i) => {
        if (!urls.has(file)) urls.set(file, URL.createObjectURL(file));
        const remove = el("button", { type: "button", class: "fb-thumb-x", "aria-label": `Remove ${file.name}` }, "×");
        remove.addEventListener("click", () => {
          URL.revokeObjectURL(urls.get(file));
          urls.delete(file);
          files.splice(i, 1);
          renderThumbs();
        });
        return el("li", {}, el("img", { src: urls.get(file), alt: file.name }), el("span", {}, file.name), remove);
      }),
    );
    drop.disabled = files.length >= MAX_FILES;
  }

  function add(list) {
    const named = [...list].map((f) => nameFor(f, ++pastedCount));
    const { accepted, problems } = acceptFiles(files, named);
    files.push(...accepted);
    renderThumbs();
    say(problems.join(" "), problems.length > 0);
  }

  function reset() {
    form.reset();
    for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear();
    files.length = 0;
    renderThumbs();
  }

  // Minimized: a small, quiet tab at the edge. The choice is remembered on this device.
  function setMin(on) {
    root.classList.toggle("is-min", on);
    // Minimized shows only an icon, so it needs a name for screen readers.
    if (on) toggle.setAttribute("aria-label", "Send feedback");
    else toggle.removeAttribute("aria-label");
    minToggle.textContent = on ? "Make the tab bigger again" : "Minimize the tab";
    saveMin(on);
  }
  minBtn.addEventListener("click", () => setMin(true));
  minToggle.addEventListener("click", () => setMin(!root.classList.contains("is-min")));
  setMin(readMin());

  const isOpen = () => !panel.hidden;
  function open() {
    where.textContent = `About this page: ${document.title.replace(/\s*[|—-]\s*Core Home.*$/i, "") || location.pathname}`;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    title.focus();
  }
  function shut() {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.focus();
  }

  toggle.addEventListener("click", () => (isOpen() ? shut() : open()));
  close.addEventListener("click", shut);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      shut();
    }
  });
  // Typing in the note must not trigger the page's own shortcuts (the Studio has many).
  panel.addEventListener("keydown", (e) => e.stopPropagation());
  panel.addEventListener("keyup", (e) => e.stopPropagation());

  drop.addEventListener("click", () => pickInput.click());
  pickInput.addEventListener("change", () => {
    add(pickInput.files);
    pickInput.value = "";
  });
  for (const type of ["dragenter", "dragover"]) {
    panel.addEventListener(type, (e) => {
      if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
      e.preventDefault();
      panel.classList.add("is-dragging");
    });
  }
  for (const type of ["dragleave", "drop"]) {
    panel.addEventListener(type, (e) => {
      if (type === "dragleave" && panel.contains(e.relatedTarget)) return;
      panel.classList.remove("is-dragging");
    });
  }
  panel.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    add(e.dataTransfer.files);
  });
  // Paste a screenshot straight from the clipboard while the note is open.
  document.addEventListener("paste", (e) => {
    if (!isOpen()) return;
    const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    e.preventDefault();
    add(images);
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    if (!title.value.trim() && !details.value.trim()) {
      say("Add a title or a few words about what you saw.", true);
      title.focus();
      return;
    }
    sending = true;
    send.disabled = true;
    send.textContent = "Sending…";
    say("");
    const body = new FormData();
    body.set("kind", form.querySelector('input[name="fb-kind"]:checked')?.value ?? "other");
    body.set("title", title.value);
    body.set("details", details.value);
    body.set("page_path", location.pathname + location.search);
    body.set("page_title", document.title);
    body.set("viewport", `${window.innerWidth}x${window.innerHeight}`);
    for (const f of files) body.append("files", f, f.name);
    try {
      const res = await fetch("/api/feedback", { method: "POST", body, credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong. Your note is still here, so you can try again.");
      reset();
      say("Thank you. Your note was sent.");
      setTimeout(() => {
        if (isOpen() && !title.value) shut();
        say("");
      }, 2200);
    } catch (err) {
      say(err instanceof TypeError ? "Can't reach the server. Your note is still here, so you can try again." : err.message, true);
    } finally {
      sending = false;
      send.disabled = false;
      send.textContent = "Send note";
    }
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
}
