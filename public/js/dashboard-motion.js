/**
 * Dashboard motion: GSAP (+ SplitText) for entrances and count-ups, Lenis for smooth scroll.
 * Libraries load as classic scripts from /vendor/ before this module. If they are missing, or the
 * visitor prefers reduced motion, everything renders in its final state with no animation.
 */

const root = document.documentElement;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function lib() {
  const { gsap, SplitText, Lenis } = window;
  return gsap ? { gsap, SplitText, Lenis } : null;
}

function animated() {
  return Boolean(lib()) && !reducedMotion.matches;
}

/** Drop the pre-animation hiding (html.motion) so content shows in its resting state. */
function showStatic() {
  root.classList.remove("motion");
}

export function initDashboardMotion() {
  const l = lib();
  if (!l) return showStatic();
  const { gsap, SplitText, Lenis } = l;
  if (SplitText) gsap.registerPlugin(SplitText);
  gsap.defaults({ ease: "power3.out", duration: 0.8 });

  const mm = gsap.matchMedia();
  mm.add("(prefers-reduced-motion: no-preference)", () => {
    let lenis = null;
    let tick = null;
    if (Lenis) {
      lenis = new Lenis({ lerp: 0.12, wheelMultiplier: 0.9, anchors: true });
      tick = (time) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
    }

    const heading = document.querySelector("[data-split]");
    const split = heading && SplitText ? SplitText.create(heading, { type: "words", mask: "words" }) : null;
    gsap.set(heading, { visibility: "visible" });

    const tl = gsap.timeline({ onComplete: showStatic });
    if (split) tl.from(split.words, { yPercent: 115, duration: 1.1, ease: "expo.out", stagger: 0.07 });
    tl.fromTo(
      "[data-reveal]",
      { autoAlpha: 0, y: 18 },
      { autoAlpha: 1, y: 0, stagger: 0.08, clearProps: "transform" },
      split ? "-=0.85" : 0,
    );
    tl.fromTo(
      ".hero-rule",
      { scaleX: 0 },
      { scaleX: 1, duration: 1.4, ease: "expo.inOut", transformOrigin: "left center" },
      0.1,
    );

    return () => {
      if (tick) gsap.ticker.remove(tick);
      lenis?.destroy();
      split?.revert();
    };
  });
  mm.add("(prefers-reduced-motion: reduce)", showStatic);
}

/** Fill the summary tiles; counts tick up and each bar grows to its share of all requests. */
export function renderStats(container, summary) {
  if (!container) return;
  const tiles = [...container.querySelectorAll("[data-stat]")];
  const share = (n) => (summary.total ? n / summary.total : 0);

  if (!animated()) {
    for (const tile of tiles) {
      const n = summary[tile.dataset.stat] ?? 0;
      tile.querySelector(".dash-stat__value").textContent = String(n);
      tile.querySelector(".dash-stat__bar span")?.style.setProperty("transform", `scaleX(${share(n)})`);
    }
    return;
  }

  const { gsap } = lib();
  tiles.forEach((tile, i) => {
    const n = summary[tile.dataset.stat] ?? 0;
    const value = tile.querySelector(".dash-stat__value");
    const counter = { v: 0 };
    gsap.to(counter, {
      v: n,
      duration: 1.2,
      delay: 0.35 + i * 0.08,
      ease: "power2.out",
      onUpdate: () => {
        value.textContent = String(Math.round(counter.v));
      },
    });
    const bar = tile.querySelector(".dash-stat__bar span");
    if (bar) {
      gsap.fromTo(
        bar,
        { scaleX: 0 },
        { scaleX: share(n), duration: 1.4, delay: 0.45 + i * 0.08, ease: "expo.out", transformOrigin: "left center" },
      );
    }
  });
}

/** Rows fade up in sequence; long lists compress the stagger so the whole table lands within ~0.6s. */
export function revealRows(rows) {
  if (!rows.length || !animated()) return;
  const { gsap } = lib();
  gsap.fromTo(
    rows,
    { autoAlpha: 0, y: 14 },
    {
      autoAlpha: 1,
      y: 0,
      duration: 0.7,
      delay: 0.25,
      stagger: Math.min(0.06, 0.6 / rows.length),
      clearProps: "transform,opacity,visibility",
    },
  );
}
