/**
 * Guided walkthrough: dims the page, spotlights one part of the UI at a time and explains it in
 * a small card. Keyboard: → / Enter next, ← back, Esc closes. Steps whose target isn't on screen
 * (e.g. a panel hidden on a phone) are skipped.
 *
 * Pure DOM, no dependencies. Steps:
 *   { target?, rect?, title, body, cta?, advanceOn?: { event, target } }
 * The spotlighted area stays fully usable (click, drag, scroll, type); the dimmed rest of the page is blocked.
 */

const PAD = 8;
const GAP = 16;

function isVisible(el) {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
}

function resolve(step) {
  if (step.rect) return { rect: step.rect(), el: null };
  if (!step.target) return { rect: null, el: null };
  const el = typeof step.target === "function" ? step.target() : document.querySelector(step.target);
  return isVisible(el) ? { rect: el.getBoundingClientRect(), el } : null;
}

function h(tag, attrs = {}, text) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

/**
 * @param {object[]} steps
 * @param {{ onClose?: (info: { completed: boolean, index: number }) => void, label?: string, startAt?: number }} opts
 */
export function startTour(steps, { onClose, label = "Finish Library walkthrough", startAt = 0 } = {}) {
  document.querySelector(".tour-root")?.remove();
  const previousFocus = document.activeElement;

  const root = h("div", { class: "tour-root" });
  const spot = h("div", { class: "tour-spot", "aria-hidden": "true" });
  const pop = h("div", { class: "tour-pop", role: "dialog", "aria-modal": "true", "aria-label": label });
  const progress = h("p", { class: "tour-progress" });
  const title = h("h2", { class: "tour-title", id: "tour-title" });
  const body = h("p", { class: "tour-text", id: "tour-text" });
  const dots = h("div", { class: "tour-dots", "aria-hidden": "true" });
  const back = h("button", { type: "button", class: "tour-btn tour-btn--ghost" }, "Back");
  const next = h("button", { type: "button", class: "tour-btn tour-btn--primary" }, "Next");
  const skip = h("button", { type: "button", class: "tour-close", "aria-label": "Close walkthrough" }, "×");
  const actions = h("div", { class: "tour-actions" });
  actions.append(dots, h("span", { class: "tour-spacer" }), back, next);
  pop.setAttribute("aria-labelledby", "tour-title");
  pop.setAttribute("aria-describedby", "tour-text");
  pop.append(skip, progress, title, body, actions);
  // The page under the dim is blocked by four panels around the spotlight, so the highlighted area itself stays fully usable.
  const blocks = ["top", "bottom", "left", "right"].map((side) => h("div", { class: "tour-block", "data-side": side, "aria-hidden": "true" }));
  root.append(...blocks, spot, pop);
  document.body.append(root);

  // The steps that can be shown right now.
  let shown = steps.filter((s) => resolve(s));
  let index = Math.max(0, Math.min(Math.trunc(startAt) || 0, shown.length - 1));
  let closed = false;

  shown.forEach(() => dots.append(h("span", { class: "tour-dot" })));

  function placeBlocks(r) {
    const [top, bottom, left, right] = blocks;
    const box = (el, l, t, w, hgt) => Object.assign(el.style, { left: `${l}px`, top: `${t}px`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, hgt)}px` });
    if (!r) {
      // No spotlight: block the whole page.
      box(top, 0, 0, innerWidth, innerHeight);
      for (const el of [bottom, left, right]) box(el, 0, 0, 0, 0);
      return;
    }
    box(top, 0, 0, innerWidth, r.top);
    box(bottom, 0, r.bottom, innerWidth, innerHeight - r.bottom);
    box(left, 0, r.top, r.left, r.bottom - r.top);
    box(right, r.right, r.top, innerWidth - r.right, r.bottom - r.top);
  }

  function place() {
    const step = shown[index];
    const found = resolve(step);
    const rect = found?.rect;
    const mobile = innerWidth < 640;
    root.classList.toggle("is-centered", !rect);
    if (!rect) placeBlocks(null);
    if (rect) {
      const r = {
        left: Math.max(4, rect.left - PAD),
        top: Math.max(4, rect.top - PAD),
        right: Math.min(innerWidth - 4, rect.right + PAD),
        bottom: Math.min(innerHeight - 4, rect.bottom + PAD),
      };
      placeBlocks(r);
      Object.assign(spot.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.right - r.left}px`,
        height: `${r.bottom - r.top}px`,
        borderRadius: step.round ? "999px" : "14px",
      });
      if (mobile) {
        pop.style.left = pop.style.top = "";
        pop.dataset.side = r.top > innerHeight / 2 ? "top-sheet" : "sheet";
        return;
      }
      const pw = pop.offsetWidth;
      const ph = pop.offsetHeight;
      const room = {
        right: innerWidth - r.right,
        left: r.left,
        bottom: innerHeight - r.bottom,
        top: r.top,
      };
      const order = step.side ? [step.side, "right", "left", "bottom", "top"] : ["right", "left", "bottom", "top"];
      const fits = (s) => (s === "right" || s === "left" ? room[s] >= pw + GAP * 2 : room[s] >= ph + GAP * 2);
      const side = order.find(fits) ?? order.reduce((a, b) => (room[a] > room[b] ? a : b));
      let x;
      let y;
      if (side === "right" || side === "left") {
        x = side === "right" ? r.right + GAP : r.left - GAP - pw;
        y = (r.top + r.bottom) / 2 - ph / 2;
      } else {
        x = (r.left + r.right) / 2 - pw / 2;
        y = side === "bottom" ? r.bottom + GAP : r.top - GAP - ph;
      }
      pop.style.left = `${Math.round(Math.min(Math.max(GAP, x), innerWidth - pw - GAP))}px`;
      pop.style.top = `${Math.round(Math.min(Math.max(GAP, y), innerHeight - ph - GAP))}px`;
      pop.dataset.side = side;
    } else {
      Object.assign(spot.style, { left: "50%", top: "50%", width: "0px", height: "0px" });
      pop.style.left = pop.style.top = "";
      pop.dataset.side = "center";
    }
  }

  function render() {
    const step = shown[index];
    const last = index === shown.length - 1;
    progress.textContent = index === 0 && !resolve(step)?.rect ? "Welcome" : `Step ${index + 1} of ${shown.length}`;
    title.textContent = step.title;
    body.textContent = step.body;
    back.hidden = index === 0;
    next.textContent = step.cta ?? (last ? "Finish" : "Next");
    [...dots.children].forEach((d, i) => d.classList.toggle("is-active", i === index));
    pop.classList.remove("is-in");
    // Restart the arrival animation.
    void pop.offsetWidth;
    pop.classList.add("is-in");
    place();
    next.focus({ preventScroll: true });
  }

  function close(completed) {
    if (closed) return;
    closed = true;
    removeEventListener("resize", onResize);
    removeEventListener("scroll", onResize, true);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("input", onAdvanceEvent, true);
    document.removeEventListener("change", onAdvanceEvent, true);
    document.removeEventListener("click", onAdvanceEvent, true);
    root.classList.add("is-out");
    setTimeout(() => root.remove(), 180);
    if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll: true });
    onClose?.({ completed, index });
  }

  function go(delta) {
    const target = index + delta;
    if (target >= shown.length) return close(true);
    if (target < 0) return;
    index = target;
    render();
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close(false);
    } else if (e.key === "ArrowRight" && pop.contains(document.activeElement) && document.activeElement !== back) {
      // Arrow keys step through the tour only from the card; elsewhere they belong to the page (the finish wheel).
      e.preventDefault();
      go(1);
    } else if (e.key === "ArrowLeft" && pop.contains(document.activeElement)) {
      e.preventDefault();
      go(-1);
    } else if (e.key === "Tab" && pop.contains(document.activeElement)) {
      // Keep focus inside the card.
      const focusables = [...pop.querySelectorAll("button:not([hidden])")];
      const i = focusables.indexOf(document.activeElement);
      e.preventDefault();
      focusables[(i + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length]?.focus();
    }
  }

  function onAdvanceEvent(e) {
    const rule = shown[index]?.advanceOn;
    if (!rule || e.type !== rule.event || !e.target.closest?.(rule.target)) return;
    go(1);
  }

  let raf = 0;
  function onResize() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(place);
  }

  next.addEventListener("click", () => go(1));
  back.addEventListener("click", () => go(-1));
  skip.addEventListener("click", () => close(false));
  addEventListener("resize", onResize);
  addEventListener("scroll", onResize, true);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("input", onAdvanceEvent, true);
  document.addEventListener("change", onAdvanceEvent, true);
  document.addEventListener("click", onAdvanceEvent, true);

  if (!shown.length) {
    close(true);
    return { close };
  }
  requestAnimationFrame(() => {
    root.classList.add("is-open");
    render();
  });
  return { close: () => close(false) };
}

/** The Finish Library walkthrough (the Studio). */
const studioBasics = (name = "") => [
    {
      title: name ? `Welcome to the Finish Library, ${name}` : "Welcome to the Finish Library",
      body: "This first section shows the Studio layout and the two choices every finish workflow starts with. You can replay this or any other section from Settings.",
      cta: "Start basics",
    },
    {
      target: "#material-row",
      title: "Start with a material",
      body: "Ceramic, glass, stainless steel or plastic. Each tab brings that product forward and loads its finishes; clicking a product does the same.",
    },
    {
      target: ".finish-dial",
      title: "Choose a finish",
      body: "The finish wheel is the fastest way to explore what the selected material can become. Pick any swatch to update the product.",
    },
    {
      target: ".core-home-account__trigger",
      title: "Learning is always available",
      body: "Open Settings from your profile to revisit one section, continue a learning path, or start a practice request.",
      round: true,
      cta: "Finish basics",
    },
  ];

const finishSelection = () => [
    {
      title: "Find the right finish",
      body: "Learn the wheel, filters, finish details and logo applications. This section is useful whether you are exploring or building a production request.",
      cta: "Start section",
    },
    {
      target: ".finish-dial",
      title: "Browse finishes on the wheel",
      body: "Scroll or drag the wheel, or click any swatch to jump straight to it. The product updates as you go.",
    },
    {
      target: ".finish-dial-search",
      title: "Search and filter",
      body: "Type a finish name, or narrow the wheel by color, style or finish process.",
    },
    {
      target: ".specs-card",
      title: "Check the details",
      body: "Durability and cost ratings for the selected finish, with notes on how it’s made.",
    },
    {
      target: ".graphic-shelf",
      title: "Choose a logo application",
      body: "See the logo laser etched, printed, embossed and more, rendered on the product in the current finish.",
      side: "top",
      cta: "Finish section",
    },
  ];

const productPreview = () => [
    {
      title: "Review the product clearly",
      body: "Learn the 3D camera, 2D specification view, product zones and snapshots used in a render request.",
      cta: "Start section",
    },
    {
      rect: () => {
        const w = Math.min(innerWidth * 0.34, 520);
        const hgt = Math.min(innerHeight * 0.5, 520);
        return { left: innerWidth / 2 - w / 2, top: innerHeight * 0.44 - hgt / 2, right: innerWidth / 2 + w / 2, bottom: innerHeight * 0.44 + hgt / 2 };
      },
      title: "Turn the product",
      body: "Drag to orbit, right-drag to pan, scroll to zoom. Double-click a product to frame it. Rendered (top right) shows finishes, glass and shadows as they really look.",
    },
    {
      target: ".preview-view-toggle",
      title: "Switch between 3D and 2D",
      body: "2D shows flat front and back views for specs. 3D is best for reviews.",
      round: true,
    },
    {
      target: ".preview-zone",
      title: "Finish the body or the logo",
      body: "Pick Body or Logo to finish each part separately; Reset logo puts the application's own ink back.",
      round: true,
    },
    {
      target: "#snapshot-to-request",
      title: "Snap a view for a render request",
      body: "Frame the product with the camera, then Snapshot adds that exact view, labelled with its angle and finishes, to a request.",
      round: true,
      cta: "Finish section",
    },
  ];

export function studioTourModules(name = "") {
  return {
    "studio-basics": studioBasics(name),
    "finish-selection": finishSelection(),
    "product-preview": productPreview(),
  };
}

export function requestTourModules() {
  return {
    "request-create": [
      { title: "Create a practice request", body: "This guided practice creates a private draft with a [Training] label. Nothing is sent to ID unless you deliberately submit it.", cta: "Start practice" },
      { target: ".rf-steps", title: "Five small sections", body: "Program, Palette, Packaging brief, Items and Review keep a large brief understandable. You can move between completed sections at any time." },
      { target: '[data-field="title"]', title: "Name the practice project", body: "Type any name here. In training mode the app adds [Training] automatically and creates a private draft.", advanceOn: { event: "input", target: '[data-field="title"]' }, cta: "I entered a name" },
      { target: ".rf-grid", title: "Add the program facts", body: "Account, meeting date and due date give everyone the same context. Autosave keeps each change as you work." },
      { target: "#rf-pager", title: "Build the request section by section", body: "Continue to Palette, Packaging and Items. The Review section tells you exactly what is still missing before submission.", cta: "Continue practicing" },
    ],
    "request-edit": [
      { title: "Edit an existing request", body: "Open any draft you own—or the [Training] draft from the previous lesson—to change details without starting over.", cta: "Show me" },
      { target: ".rf-steps", title: "Jump to the part you need", body: "Select a section to edit it. Completed markers and counts show where the request is ready or still needs work." },
      { target: "#rf-panel", title: "Every change saves", body: "Edit the visible fields directly. The app saves in the background and keeps the request URL stable for the team." },
      { target: "#rf-saved", title: "Watch the save state", body: "Wait for Saved before closing the tab. Submitted requests keep a visible update history for collaborators.", cta: "Finish section" },
    ],
    "review-handoff": [
      { title: "Review and hand off", body: "This section explains how a draft becomes a clear, actionable brief for Industrial Design.", cta: "Start section" },
      { target: "#rf-stepper", title: "Use Review as the checklist", body: "Go to Review after the other sections. It lists missing information and links back to the exact field that needs attention." },
      { target: "#rf-left", title: "Fix what is left", body: "The side checklist groups incomplete work. Select an item to jump straight to it; nothing is hidden behind technical language." },
      { target: "#rf-updates", title: "Changes stay visible", body: "After submission, updates tell collaborators what changed and whether they have seen it.", cta: "Finish section" },
    ],
  };
}

/** Backward-compatible full Studio tour used by existing links and tests. */
export function finishLibrarySteps(name = "") {
  const modules = studioTourModules(name);
  return [...modules["studio-basics"], ...modules["finish-selection"].slice(1), ...modules["product-preview"].slice(1)];
}
