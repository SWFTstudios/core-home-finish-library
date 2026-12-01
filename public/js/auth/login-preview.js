/**
 * Sign-in page showcase (the dark panel beside, or below, the form): drifting finish swatches,
 * pointer parallax, and the 3D tumbler + mug. Purely decorative (the panel is aria-hidden), so
 * nothing here can block or delay the sign-in form, which login.js runs on its own.
 *
 * The 3D (Three.js and the product models) loads only after the page has loaded, the entrance has
 * played and the browser is idle, and only once the panel is on screen. Reduced motion: no drift,
 * no parallax, no turntable; the 3D still shows one still frame.
 */
import { PREVIEW_FINISHES, PREVIEW_PRODUCTS } from "../login-preview-finishes.js";
import { finishRenderSpec } from "../finish-render-spec.js";

const root = document.documentElement;
const aside = document.querySelector(".auth-aside");
const stage = document.getElementById("auth-stage");
const canvasHost = document.getElementById("auth-stage-canvas");
const swatchHost = document.getElementById("auth-swatches");
const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

let still = reduceQuery.matches || root.classList.contains("motion-off");
/** Time the entrance takes before the panel is fully in (ms); heavy work waits for it. */
const introMs = still ? 0 : root.classList.contains("intro-full") ? 1700 : 700;

let preview = null;
let stageVisible = false;

/* ---------- Swatches ---------- */

/** Little material ball: how the finish catches light (metal, flake, pearl, matte, gloss). */
function ballKind(spec) {
  if (spec.family === "metal") return "metal";
  if (spec.flakes || spec.family === "glitter") return "flake";
  if (spec.family === "pearl" || spec.iridescence > 0) return "pearl";
  if (spec.roughness >= 0.6) return "matte";
  return "gloss";
}

function chip(product, finish) {
  const spec = finishRenderSpec(finish, product.slug, null, finish.override ?? null);
  const el = document.createElement("span");
  el.className = "auth-chip";
  el.dataset.product = product.slug;
  el.dataset.finish = finish.slug;
  const ball = document.createElement("i");
  ball.className = `auth-chip-ball is-${ballKind(spec)}`;
  ball.style.setProperty("--c", spec.color);
  const name = document.createElement("span");
  name.className = "auth-chip-name";
  name.textContent = finish.colour;
  const kind = document.createElement("small");
  kind.textContent = finish.name;
  el.append(ball, name, kind);
  return el;
}

function buildSwatches() {
  if (!swatchHost) return;
  for (const product of PREVIEW_PRODUCTS) {
    const row = document.createElement("div");
    row.className = "auth-swatch-row";
    row.dataset.product = product.slug;
    const track = document.createElement("div");
    track.className = "auth-swatch-track";
    // Two copies so the drift loops without a seam.
    for (let copy = 0; copy < 2; copy++) {
      for (const finish of PREVIEW_FINISHES[product.slug]) track.appendChild(chip(product, finish));
    }
    row.appendChild(track);
    swatchHost.appendChild(row);
  }
  // Pointing at a swatch puts it on its product.
  swatchHost.addEventListener("pointerover", (event) => {
    const el = event.target.closest?.(".auth-chip");
    if (el && preview) preview.showFinish(el.dataset.product, el.dataset.finish);
  });
}

function markLive(productSlug, finish) {
  swatchHost?.querySelectorAll(`.auth-chip[data-product="${productSlug}"]`).forEach((el) => {
    el.classList.toggle("is-live", el.dataset.finish === finish.slug);
  });
  const caption = stage?.querySelector(`.auth-caption[data-product="${productSlug}"] b`);
  if (!caption) return;
  const text = `${finish.colour} · ${finish.name}`;
  if (caption.textContent === text) return;
  if (still) {
    caption.textContent = text;
    return;
  }
  caption.classList.add("is-swapping");
  setTimeout(() => {
    caption.textContent = text;
    caption.classList.remove("is-swapping");
  }, 220);
}

/* ---------- Pointer parallax ---------- */

const pointer = { x: 0, y: 0, tx: 0, ty: 0, raf: 0 };

function easePointer() {
  pointer.x += (pointer.tx - pointer.x) * 0.08;
  pointer.y += (pointer.ty - pointer.y) * 0.08;
  aside.style.setProperty("--px", pointer.x.toFixed(4));
  aside.style.setProperty("--py", pointer.y.toFixed(4));
  const settled = Math.abs(pointer.tx - pointer.x) < 0.001 && Math.abs(pointer.ty - pointer.y) < 0.001;
  pointer.raf = settled ? 0 : requestAnimationFrame(easePointer);
}

function onPointerMove(event) {
  if (still || event.pointerType !== "mouse") return;
  pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
  pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
  preview?.setPointer(pointer.tx, pointer.ty);
  if (!pointer.raf) pointer.raf = requestAnimationFrame(easePointer);
}

/** Dragging across the stage (mouse or finger) spins the turntable; vertical scrolling still works. */
function bindDrag() {
  let lastX = null;
  stage.addEventListener("pointerdown", (event) => {
    lastX = event.clientX;
  });
  stage.addEventListener("pointermove", (event) => {
    if (lastX === null || !preview) return;
    preview.nudge((event.clientX - lastX) * 0.06);
    lastX = event.clientX;
  });
  const end = () => (lastX = null);
  stage.addEventListener("pointerup", end);
  stage.addEventListener("pointercancel", end);
  stage.addEventListener("pointerleave", end);
}

/* ---------- Stats ---------- */

function countUp() {
  if (still) return;
  const items = [...aside.querySelectorAll("[data-count]")];
  const start = performance.now() + introMs * 0.8;
  const duration = 1300;
  items.forEach((el) => (el.textContent = "0"));
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    const e = 1 - Math.pow(1 - t, 3);
    items.forEach((el) => (el.textContent = String(Math.round(Number(el.dataset.count) * e))));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- 3D ---------- */

function webglAvailable() {
  try {
    const gl = window.WebGL2RenderingContext && document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

function showFallback() {
  stage?.classList.add("is-fallback");
}

let loading = false;
async function load3d() {
  if (loading || !stage || !canvasHost) return;
  loading = true;
  if (navigator.connection?.saveData || !webglAvailable()) {
    showFallback();
    return;
  }
  try {
    const { createLoginPreview } = await import("../login-preview-3d.js");
    preview = createLoginPreview(canvasHost, { reducedMotion: still, onFinish: markLive });
    preview.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      preview?.stop();
      stage.classList.remove("is-live");
      showFallback();
    });
    await preview.ready;
    stage.classList.add("is-live");
    if (stageVisible && !document.hidden) preview.start();
  } catch (err) {
    console.warn("Sign-in preview unavailable", err);
    showFallback();
  }
}

function whenIdle(fn) {
  if ("requestIdleCallback" in window) window.requestIdleCallback(fn, { timeout: 1500 });
  else setTimeout(fn, 200);
}

function init() {
  if (!aside || !stage) return;
  buildSwatches();
  countUp();
  bindDrag();
  if (finePointer.matches) window.addEventListener("pointermove", onPointerMove, { passive: true });

  let pageLoaded = document.readyState === "complete";
  let introDone = introMs === 0;
  const maybeLoad = () => {
    if (pageLoaded && introDone && stageVisible) whenIdle(load3d);
  };
  if (!pageLoaded) window.addEventListener("load", () => ((pageLoaded = true), maybeLoad()), { once: true });
  if (!introDone) setTimeout(() => ((introDone = true), maybeLoad()), introMs);

  // Run the turntable only while it is on screen (on phones the panel sits below the form).
  new IntersectionObserver(
    ([entry]) => {
      stageVisible = entry.isIntersecting;
      if (stageVisible) {
        maybeLoad();
        if (!document.hidden) preview?.start();
      } else preview?.stop();
    },
    { rootMargin: "160px 0px" },
  ).observe(stage);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) preview?.stop();
    else if (stageVisible) preview?.start();
  });

  reduceQuery.addEventListener("change", () => {
    if (!reduceQuery.matches) return;
    still = true;
    root.classList.add("motion-off");
    preview?.stop();
  });
}

init();
