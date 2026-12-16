/**
 * Studio Academy: short mini-games that teach the Studio by doing. The Studio itself is the game board;
 * a small card beside the viewport sets one mission at a time, watches the real Studio for the action
 * (studio-academy-model.js holds the lessons and rules) and ends each lesson with a timed speed round.
 * Spec: docs/16-studio.md.
 */
import { getLearningProgress, setLearningProgress } from "../session.js";
import { LESSONS, clock, lessonById, missionXp, rankFor, speedRounds, starsFor, totalXp } from "./studio-academy-model.js";
import { meshesOf, primaryMaterial } from "./studio-finishes.js";

const STORE = "studioAcademy:v1";
const POLL_MS = 120;
const CHEER_MS = 900;

const $ = (sel, el = document) => el.querySelector(sel);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

// ------------------------------------------------------------------ saved progress
function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return { lessons: saved.lessons && typeof saved.lessons === "object" ? saved.lessons : {} };
  } catch {
    return { lessons: {} };
  }
}

function saveProgress(progress) {
  try {
    localStorage.setItem(STORE, JSON.stringify(progress));
  } catch {
    // Private browsing: progress lasts for this visit.
  }
}

/** Tell the server how far a lesson got, so the Settings learning center shows it on every device. Best effort. */
function reportRemote(lessonId, status, step) {
  setLearningProgress(lessonId, status, step).catch(() => {});
}

/** Local progress is the source of truth; push anything the server doesn't know yet (e.g. a lesson finished while navigating away). */
async function syncRemote(progress) {
  try {
    const { modules = [], available } = await getLearningProgress();
    if (!available) return;
    const remote = new Map(modules.map((m) => [m.moduleId, m.status]));
    for (const lesson of LESSONS) {
      const mine = progress.lessons[lesson.id];
      if (mine?.done && remote.get(lesson.id) !== "completed") reportRemote(lesson.id, "completed", lesson.missions.length);
    }
  } catch {
    // Offline or signed out: the next visit tries again.
  }
}

// ------------------------------------------------------------------ the watcher
/** A plain snapshot of the Studio for the lesson rules (see the Probe in studio-academy-model.js). */
function createProbe(ctx, events) {
  const { studio, state } = ctx;
  const THREE = studio.THREE;
  const tmpBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();
  const tmpCenter = new THREE.Vector3();

  return () => {
    const v = studio.viewState();
    const obj = studio.selected;
    let selected = null;
    let targetOnSelected = false;
    if (obj) {
      const mesh = obj.isMesh ? obj : meshesOf(obj)[0];
      const data = mesh?.userData.studio;
      const mat = mesh ? primaryMaterial(mesh) : null;
      selected = {
        id: obj.uuid,
        name: obj.name,
        position: obj.position.toArray(),
        rotation: [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((r) => (r * 180) / Math.PI),
        scale: obj.scale.toArray(),
        finish: data?.finish?.id ?? data?.finish?.name ?? null,
        preset: data?.finish?.preset ?? null,
        projection: data?.projection ?? null,
        overrides: data?.overrides ?? {},
        roughness: mat?.roughness,
        metalness: mat?.metalness,
        transmission: mat?.transmission,
      };
      tmpBox.setFromObject(obj);
      if (!tmpBox.isEmpty()) {
        const size = tmpBox.getSize(tmpSize).length();
        targetOnSelected = tmpBox.getCenter(tmpCenter).distanceTo(studio.controls.target) < 0.02 + 0.03 * size;
      }
    }
    const chip = $("#studio-samples");
    return {
      shading: studio.shading,
      tool: studio.transformMode,
      tab: state.tab,
      samplesDone: Boolean(chip && !chip.hidden && /done/.test(chip.textContent)),
      camera: { position: v.position, target: v.target, focalLength: v.focalLength, dof: v.dof, fStop: v.fStop },
      world: { hdri: studio.world.hdri, strength: studio.world.strength, rotation: studio.world.rotation, background: studio.world.background, floor: studio.world.floor },
      render: { ...state.render },
      selected,
      targetOnSelected,
      dialogs: { render: Boolean($("#render-dialog[open]")), snapshot: Boolean($(".snap-dialog[open]")) },
      events: { ...events },
    };
  };
}

/** Counts the clicks the Studio doesn't expose as state (finish picks, snapshots…). Returns the stop function. */
function watchEvents(events, onEvent) {
  const bump = (key) => () => {
    events[key]++;
    onEvent();
  };
  const listeners = [
    [document, "studio:finish", bump("wheel")],
    [document, "studio:graphic", bump("graphic")],
  ];
  const click = (selector, key) => [
    document,
    "click",
    (e) => {
      if (e.target.closest?.(selector)) bump(key)();
    },
  ];
  listeners.push(click("#material-row button", "materialTab"), click("#snapshot-to-request", "snapshot"), click("#create-render-request", "request"));
  listeners.push([
    document,
    "keydown",
    (e) => {
      if ((e.key === "p" || e.key === "P") && !e.target.closest?.("input, select, textarea, dialog[open]")) bump("snapshot")();
    },
  ]);
  // Captured first, so a click that navigates away (Create render request) is still counted and saved.
  for (const [target, type, fn] of listeners) target.addEventListener(type, fn, true);
  return () => {
    for (const [target, type, fn] of listeners) target.removeEventListener(type, fn, true);
  };
}

// ------------------------------------------------------------------ the card
let academy = null;

export function openAcademy(ctx, lessonId) {
  if (academy) {
    academy.show(lessonId);
    return academy;
  }
  academy = createAcademy(ctx);
  academy.show(lessonId);
  return academy;
}

function createAcademy(ctx) {
  const { studio } = ctx;
  const progress = loadProgress();
  const events = { wheel: 0, materialTab: 0, graphic: 0, snapshot: 0, request: 0 };
  const probe = createProbe(ctx, events);

  const root = h("aside", { class: "academy", "aria-label": "Studio Academy" });
  const body = h("div", { class: "academy-body" });
  const live = h("p", { class: "academy-sr", role: "status", "aria-live": "polite" });
  const collapse = h("button", { type: "button", class: "academy-icon-btn", "aria-label": "Minimise the Academy", title: "Minimise", text: "–", onclick: () => toggleCollapsed() });
  const close = h("button", { type: "button", class: "academy-icon-btn", "aria-label": "Close the Academy", title: "Close", text: "×", onclick: () => hide() });
  const title = h("p", { class: "academy-brand" }, h("span", { class: "academy-brand-mark", "aria-hidden": "true", text: "★" }), "Studio Academy");
  const head = h("header", { class: "academy-head" }, title, collapse, close);
  root.append(head, body, live);
  $("#studio-viewport").append(root);

  // The card can be dragged out of the way by its title bar.
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const box = root.getBoundingClientRect();
    const parent = root.offsetParent.getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    head.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const left = Math.min(Math.max(0, ev.clientX - dx - parent.left), parent.width - box.width);
      const top = Math.min(Math.max(0, ev.clientY - dy - parent.top), parent.height - 40);
      root.style.left = `${left}px`;
      root.style.top = `${top}px`;
      root.style.bottom = "auto";
    };
    const up = () => {
      head.removeEventListener("pointermove", move);
      head.removeEventListener("pointerup", up);
    };
    head.addEventListener("pointermove", move);
    head.addEventListener("pointerup", up);
  });

  let view = { kind: "menu" };
  let timer = 0;
  let pulsing = null;
  let stopEvents = () => {};
  let cheering = false;

  const say = (text) => (live.textContent = text);

  function toggleCollapsed(force) {
    const on = force ?? !root.classList.contains("is-collapsed");
    root.classList.toggle("is-collapsed", on);
    collapse.textContent = on ? "+" : "–";
    collapse.setAttribute("aria-label", on ? "Expand the Academy" : "Minimise the Academy");
  }

  function pulse(selector) {
    pulsing?.classList.remove("academy-pulse");
    pulsing = null;
    if (!selector) return;
    const all = [...document.querySelectorAll(selector)];
    // A control inside a collapsed section: point at the section's header, which opens it.
    const el = all.find((n) => n.getClientRects().length) ?? all.map((n) => n.closest("details:not([open])")?.querySelector("summary")).find(Boolean);
    if (el) {
      el.classList.add("academy-pulse");
      pulsing = el;
    }
  }

  function stopWatching() {
    clearInterval(timer);
    timer = 0;
    stopEvents();
    stopEvents = () => {};
    pulse(null);
  }

  function hide() {
    stopWatching();
    document.documentElement.removeAttribute("data-academy");
    root.hidden = true;
    view = { kind: "menu" };
  }

  /** Put the Studio in the lesson's starting state, so every lesson begins from the same bench. */
  function prepare(spec = {}) {
    if (spec.select !== undefined && !spec.select) studio.select(null);
    if (spec.shading) ctx.setShading(spec.shading);
    if (spec.tool) ctx.setTool(spec.tool);
    if (spec.render) ctx.setRender(spec.render);
    if (spec.camera) studio.setCamera(spec.camera);
    if (spec.world) studio.setWorld(spec.world).catch(() => {});
    if (spec.view) studio.setView(spec.view);
    if (spec.tab) ctx.setTab(spec.tab);
    else ctx.rerender();
  }

  /** Run checks on a timer until `done(probe)` holds; the watcher also re-checks on every counted click. */
  function watch(check) {
    stopWatching();
    const run = () => {
      if (cheering) return;
      let p;
      try {
        p = probe();
      } catch (err) {
        console.warn("Academy probe", err);
        return;
      }
      check(p);
    };
    timer = setInterval(run, POLL_MS);
    stopEvents = watchEvents(events, run);
  }

  // ---------------------------------------------------------------- views
  function render(...nodes) {
    body.replaceChildren(...nodes);
  }

  const stars = (n, of = 3) => h("span", { class: "academy-stars", "aria-label": `${n} of ${of} stars` }, "★".repeat(n), h("span", { class: "academy-stars-off", text: "★".repeat(of - n) }));

  function showMenu() {
    stopWatching();
    document.documentElement.removeAttribute("data-academy");
    view = { kind: "menu" };
    const xp = totalXp(progress);
    const { rank, next, toNext } = rankFor(xp);
    const done = LESSONS.filter((l) => progress.lessons[l.id]?.done).length;
    const list = h("ul", { class: "academy-lessons" });
    for (const lesson of LESSONS) {
      const p = progress.lessons[lesson.id];
      const status = p?.done ? "done" : p?.missions ? "going" : "new";
      list.append(
        h(
          "li",
          {},
          h(
            "button",
            { type: "button", class: "academy-lesson", "data-status": status, onclick: () => startLesson(lesson.id) },
            h("span", { class: "academy-lesson-icon", "aria-hidden": "true", text: lesson.icon }),
            h("span", { class: "academy-lesson-text" }, h("b", { text: lesson.title }), h("small", { text: lesson.blurb })),
            h("span", { class: "academy-lesson-meta" }, p?.done ? stars(p.stars ?? 1) : h("span", { text: `${p?.missions ?? 0}/${lesson.missions.length}` })),
          ),
        ),
      );
    }
    render(
      h("div", { class: "academy-rank" }, h("b", { text: rank.name }), h("span", { text: `${xp} XP${next ? ` · ${toNext} to ${next.name}` : " · top rank"}` })),
      h("p", { class: "academy-lede", text: done === LESSONS.length ? "Every lesson is done. Beat your times for three stars." : "Each lesson is a handful of missions you do for real in the Studio, then a timed speed round. Pick one." }),
      list,
    );
    say(`Studio Academy. ${done} of ${LESSONS.length} lessons complete.`);
  }

  function startLesson(id) {
    const lesson = lessonById(id);
    if (!lesson) return showMenu();
    document.documentElement.dataset.academy = "1";
    prepare(lesson.prepare);
    const p = (progress.lessons[id] ??= { missions: 0, stars: 0, done: false });
    // Replaying a finished lesson starts at the beginning; a half-finished one carries on.
    const index = p.done ? 0 : Math.min(p.missions ?? 0, lesson.missions.length - 1);
    if (!p.done && !p.missions) reportRemote(id, "in_progress", 0);
    showMission(lesson, index);
  }

  function showMission(lesson, index) {
    const mission = lesson.missions[index];
    const base = probe();
    const baseline = mission.setup?.(base) ?? base;
    // Rules may compare against the starting probe, or against what the mission's setup captured.
    const ref = mission.setup ? { ...base, ...baseline } : base;
    let hints = 0;
    view = { kind: "mission", lesson: lesson.id, index };

    const pips = h("ol", { class: "academy-pips", "aria-label": `Mission ${index + 1} of ${lesson.missions.length}` });
    lesson.missions.forEach((m, i) => pips.append(h("li", { class: i < index ? "is-done" : i === index ? "is-now" : "", title: m.title })));
    const hint = h("p", { class: "academy-hint", hidden: true, text: mission.hint });
    const hintBtn = h("button", {
      type: "button",
      class: "academy-link",
      text: "Show a hint",
      onclick: () => {
        hint.hidden = false;
        hintBtn.hidden = true;
        hints++;
      },
    });
    const skip = h("button", { type: "button", class: "academy-link", text: "Skip", onclick: () => completeMission(lesson, index, { skipped: true }) });
    render(
      h("div", { class: "academy-crumb" }, h("button", { type: "button", class: "academy-link", text: "‹ Lessons", onclick: showMenu }), h("span", { text: lesson.title })),
      pips,
      h("p", { class: "academy-step", text: `Mission ${index + 1} of ${lesson.missions.length} · ${mission.title}` }),
      h("p", { class: "academy-task", text: mission.task }),
      hint,
      h("div", { class: "academy-actions" }, hintBtn, skip),
    );
    say(`Mission ${index + 1} of ${lesson.missions.length}. ${mission.task}`);
    pulse(mission.target);
    // The target may not exist yet (a tab that opens later); keep looking for it.
    let pulseTries = 0;
    watch((p) => {
      if (!pulsing?.isConnected && pulseTries++ < 40) pulse(mission.target);
      if (mission.done(p, ref)) completeMission(lesson, index, { hints });
    });
  }

  function cheer(text) {
    cheering = true;
    pulse(null);
    body.classList.add("is-cheering");
    body.append(h("p", { class: "academy-cheer", text }));
    return new Promise((r) =>
      setTimeout(() => {
        cheering = false;
        body.classList.remove("is-cheering");
        r();
      }, CHEER_MS),
    );
  }

  async function completeMission(lesson, index, { skipped = false } = {}) {
    if (cheering) return;
    const p = (progress.lessons[lesson.id] ??= { missions: 0, stars: 0, done: false });
    const gained = skipped ? 0 : missionXp(lesson);
    // Replays don't re-earn the XP of missions already counted.
    if (index + 1 > (p.missions ?? 0)) p.missions = index + 1;
    saveProgress(progress);
    reportRemote(lesson.id, "in_progress", p.missions);
    const next = index + 1;
    const last = next >= lesson.missions.length;
    cheer(skipped ? "Skipped" : `✓ +${gained} XP`).then(() => {
      if (view.lesson !== lesson.id) return;
      if (last) showSpeedIntro(lesson);
      else showMission(lesson, next);
    });
  }

  // ---------------------------------------------------------------- speed round
  function showSpeedIntro(lesson) {
    stopWatching();
    view = { kind: "speed-intro", lesson: lesson.id };
    const best = progress.lessons[lesson.id]?.best;
    render(
      h("div", { class: "academy-crumb" }, h("button", { type: "button", class: "academy-link", text: "‹ Lessons", onclick: showMenu }), h("span", { text: lesson.title })),
      h("p", { class: "academy-step", text: "Speed round" }),
      h("p", { class: "academy-task", text: lesson.speed.title }),
      h("p", { class: "academy-lede", text: lesson.speed.intro }),
      h("p", { class: "academy-par" }, `Par time ${clock(lesson.speed.par)}`, best ? ` · your best ${clock(best)}` : ""),
      h("div", { class: "academy-actions" }, h("button", { type: "button", class: "academy-btn", text: "Start the clock", onclick: () => runSpeed(lesson) })),
    );
    say(`${lesson.speed.title}. ${lesson.speed.intro}`);
  }

  function runSpeed(lesson) {
    const rounds = speedRounds(lesson, Math.random, probe());
    const started = performance.now();
    let hints = 0;
    let i = 0;
    view = { kind: "speed", lesson: lesson.id };

    const clockEl = h("p", { class: "academy-clock", text: "0:00" });
    const tick = setInterval(() => {
      if (view.kind !== "speed" || view.lesson !== lesson.id) return clearInterval(tick);
      clockEl.textContent = clock((performance.now() - started) / 1000);
    }, 250);

    const round = () => {
      const r = rounds[i];
      const base = probe();
      const ref = r.setup ? { ...base, ...r.setup(base) } : base;
      const hint = h("p", { class: "academy-hint", hidden: true, text: r.hint ?? "" });
      const hintBtn = h("button", {
        type: "button",
        class: "academy-link",
        text: "Hint (costs a star)",
        onclick: () => {
          hint.hidden = false;
          hintBtn.hidden = true;
          hints++;
        },
      });
      render(
        h("div", { class: "academy-crumb" }, h("button", { type: "button", class: "academy-link", text: "Give up", onclick: () => (clearInterval(tick), showMenu()) }), h("span", { text: lesson.speed.title })),
        clockEl,
        h("p", { class: "academy-step", text: `Round ${i + 1} of ${rounds.length}` }),
        h("p", { class: "academy-task", text: r.label(base) }),
        hint,
        h("div", { class: "academy-actions" }, r.hint ? hintBtn : null),
      );
      say(`Round ${i + 1} of ${rounds.length}. ${r.label(base)}`);
      pulse(null); // no spotlight in the speed round: finding it is the skill
      watch((p) => {
        if (!r.done(p, ref)) return;
        i++;
        if (i >= rounds.length) {
          clearInterval(tick);
          finishSpeed(lesson, (performance.now() - started) / 1000, hints);
        } else {
          cheering = true;
          setTimeout(() => {
            cheering = false;
            round();
          }, 350);
          body.classList.add("is-cheering");
          setTimeout(() => body.classList.remove("is-cheering"), 350);
        }
      });
    };
    round();
  }

  function finishSpeed(lesson, seconds, hints) {
    stopWatching();
    const p = (progress.lessons[lesson.id] ??= { missions: lesson.missions.length, stars: 0, done: false });
    const got = starsFor(seconds, lesson.speed.par, hints);
    const firstTime = !p.done;
    const before = totalXp(progress);
    p.missions = lesson.missions.length;
    p.done = true;
    p.stars = Math.max(p.stars ?? 0, got);
    p.best = p.best ? Math.min(p.best, Math.round(seconds)) : Math.round(seconds);
    saveProgress(progress);
    reportRemote(lesson.id, "completed", lesson.missions.length);
    const lessonXp = lesson.missions.length * missionXp(lesson) + p.stars * 10;
    const gainedXp = totalXp(progress) - before;
    const idx = LESSONS.findIndex((l) => l.id === lesson.id);
    const nextLesson = LESSONS[idx + 1];
    const { rank } = rankFor(totalXp(progress));
    view = { kind: "result", lesson: lesson.id };
    render(
      h("p", { class: "academy-step", text: firstTime ? "Lesson complete" : "Round complete" }),
      h("p", { class: "academy-result-stars" }, stars(got)),
      h("p", { class: "academy-task", text: got === 3 ? "Fluent." : got === 2 ? "Nearly there." : "Done. Try it faster." }),
      h("p", { class: "academy-par", text: `${clock(seconds)} · par ${clock(lesson.speed.par)}${hints ? ` · ${hints} hint${hints > 1 ? "s" : ""}` : ""}` }),
      h("p", { class: "academy-lede", text: `Lesson worth ${lessonXp} XP${gainedXp > 0 && !firstTime ? ` (+${gainedXp} this run)` : ""} · ${rank.name}. ${got < 3 ? "Three stars means finishing within the par time without hints." : ""}` }),
      h(
        "div",
        { class: "academy-actions" },
        h("button", { type: "button", class: "academy-link", text: "Faster run", onclick: () => runSpeed(lesson) }),
        lesson.finale
          ? h("button", { type: "button", class: "academy-btn", text: `Last step: ${lesson.finale.title}`, onclick: () => showFinale(lesson) })
          : nextLesson
            ? h("button", { type: "button", class: "academy-btn", text: `Next: ${nextLesson.title}`, onclick: () => startLesson(nextLesson.id) })
            : null,
        h("button", { type: "button", class: "academy-link", text: "All lessons", onclick: showMenu }),
      ),
    );
    say(`Lesson ${lesson.title} complete with ${got} stars.`);
  }

  /** A last mission after the speed round, for a step that leaves the Studio (the lesson is already saved). */
  function showFinale(lesson) {
    const mission = lesson.finale;
    const base = probe();
    const ref = mission.setup ? { ...base, ...mission.setup(base) } : base;
    view = { kind: "finale", lesson: lesson.id };
    const hint = h("p", { class: "academy-hint", text: mission.hint });
    render(
      h("div", { class: "academy-crumb" }, h("button", { type: "button", class: "academy-link", text: "‹ Lessons", onclick: showMenu }), h("span", { text: lesson.title })),
      h("p", { class: "academy-step", text: `Last step · ${mission.title}` }),
      h("p", { class: "academy-task", text: mission.task }),
      hint,
    );
    say(mission.task);
    pulse(mission.target);
    watch((p) => {
      if (!mission.done(p, ref)) return;
      stopWatching();
      cheer("✓ Off to the request");
    });
  }

  function show(lessonId) {
    root.hidden = false;
    toggleCollapsed(false);
    if (lessonId && lessonById(lessonId)) startLesson(lessonId);
    else showMenu();
    syncRemote(progress);
  }

  return { show, hide };
}
