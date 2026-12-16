import test from "node:test";
import assert from "node:assert/strict";
import { LESSONS, RANKS, azimuth, cameraDistance, clock, lessonById, missionXp, rankFor, speedRounds, starsFor, totalXp, viewName } from "../public/js/studio/studio-academy-model.js";

/** A probe of a Studio at its starting state; tests override the parts they care about. */
const probe = (over = {}) => ({
  shading: "material",
  tool: "select",
  tab: "product",
  samplesDone: false,
  camera: { position: [0.62, 0.3, 0.72].map((v) => v * 4), target: [0, 0, 0], focalLength: 65, dof: false, fStop: 2.8 },
  world: { hdri: "photo_studio_01", strength: 1, rotation: 0, background: "hdri", floor: true },
  render: { samples: 512, bounces: 8, transmissiveBounces: 10, toneMapping: "neutral", exposure: 0 },
  selected: null,
  targetOnSelected: false,
  dialogs: { render: false, snapshot: false },
  events: { wheel: 0, materialTab: 0, graphic: 0, snapshot: 0, request: 0 },
  ...over,
});
const at = (position, target = [0, 0, 0]) => probe({ camera: { ...probe().camera, position, target } });
const chosen = (over = {}) => ({ id: "a", name: "Mug", position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], finish: null, preset: null, overrides: {}, roughness: 0.5, metalness: 0, transmission: 0, ...over });

test("lessons are well formed and unique", () => {
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, LESSONS.length);
  for (const lesson of LESSONS) {
    assert.match(lesson.id, /^academy-[a-z]+$/);
    assert.ok(lesson.missions.length >= 4, lesson.id);
    assert.equal(new Set(lesson.missions.map((m) => m.id)).size, lesson.missions.length, lesson.id);
    for (const m of lesson.missions) {
      assert.ok(m.title && m.task && m.hint, `${lesson.id}/${m.id} text`);
      assert.equal(typeof m.done, "function");
    }
    const rounds = speedRounds(lesson, () => 0.3, probe());
    assert.ok(rounds.length >= 3, lesson.id);
    for (const r of rounds) {
      assert.ok(r.label(probe()), lesson.id);
      assert.equal(typeof r.done, "function");
    }
    assert.ok(lesson.speed.par > 0);
  }
  assert.equal(lessonById("academy-world").title, "World and lighting");
  assert.equal(lessonById("nope"), null);
});

// These missions return the Studio to where it began, so they only make sense right after the one before.
const FOLLOW_UPS = new Set(["academy-render/material"]);

test("a fresh Studio completes no mission and no speed round by itself", () => {
  for (const lesson of LESSONS) {
    // Each lesson starts from its own prepared view.
    const start = lesson.prepare.view === "front" ? at([0, 0, 4]) : probe();
    for (const m of lesson.missions) {
      if (FOLLOW_UPS.has(`${lesson.id}/${m.id}`)) continue;
      const base = { ...start, ...(m.setup?.(start) ?? {}) };
      assert.equal(m.done(start, base), false, `${lesson.id}/${m.id} is already done at the start`);
    }
    for (const r of speedRounds(lesson, () => 0, start)) {
      const base = { ...start, ...(r.setup?.(start) ?? {}) };
      assert.equal(r.done(start, base), false, `${lesson.id} round "${r.label(start)}" is already done at the start`);
    }
  }
});

test("view names and camera maths", () => {
  assert.equal(viewName(at([0, 0, 3])), "front");
  assert.equal(viewName(at([3, 0, 0])), "right");
  assert.equal(viewName(at([0, 3, 0.0003])), "top");
  assert.equal(viewName(at([0, 0, -2])), "back");
  assert.equal(viewName(at([0.62, 0.3, 0.72].map((v) => v * 3))), "home");
  assert.equal(viewName(at([1, 1, 1])), null);
  assert.equal(Math.round(azimuth(at([3, 0, 0]))), 90);
  assert.equal(cameraDistance(at([0, 0, 3])), 3);
});

test("viewport missions need a real change", () => {
  const [orbit, pan, zoom, select, frame, snap] = lessonById("academy-viewport").missions;
  const base = probe();
  assert.equal(orbit.done(at([0.6, 0.3, 0.7].map((v) => v * 4)), base), false);
  assert.equal(orbit.done(at([-2.4, 1.2, 2.9]), base), true);
  assert.equal(pan.done(at(base.camera.position, [0.01, 0, 0]), base), false);
  assert.equal(pan.done(at(base.camera.position, [1, 0, 0]), base), true);
  assert.equal(zoom.done(at(base.camera.position.map((v) => v * 1.05)), base), false);
  assert.equal(zoom.done(at(base.camera.position.map((v) => v * 0.5)), base), true);
  const sBase = { ...base, ...select.setup(base) };
  assert.equal(select.done(probe({ selected: chosen() }), sBase), true);
  assert.equal(select.done(base, sBase), false);
  assert.equal(frame.done(probe({ selected: chosen(), targetOnSelected: false }), base), false);
  assert.equal(frame.done(probe({ selected: chosen(), targetOnSelected: true }), base), true);
  assert.equal(snap.done(at([0, 0, 3]), base), true);
});

test("render missions follow the shading modes and settings", () => {
  const m = Object.fromEntries(lessonById("academy-render").missions.map((x) => [x.id, x]));
  const base = probe();
  assert.equal(m.solid.done(probe({ shading: "solid" }), base), true);
  assert.equal(m.samples.done(probe({ tab: "camera", render: { ...base.render, samples: 32 } }), base), false);
  assert.equal(m.samples.done(probe({ tab: "render", render: { ...base.render, samples: 64 } }), base), true);
  assert.equal(m.clean.done(probe({ shading: "material", samplesDone: true }), base), false);
  assert.equal(m.clean.done(probe({ shading: "rendered", samplesDone: true }), base), true);
  assert.equal(m.tone.done(probe({ render: { ...base.render, toneMapping: "agx" } }), base), true);
  assert.equal(m.f12.done(probe({ dialogs: { render: true, snapshot: false } }), base), true);
});

test("camera, world and object missions", () => {
  const cam = Object.fromEntries(lessonById("academy-camera").missions.map((x) => [x.id, x]));
  const withCam = (c) => probe({ tab: "camera", camera: { ...probe().camera, ...c } });
  assert.equal(cam.tele.done(withCam({ focalLength: 85 }), probe()), true);
  assert.equal(cam.tele.done(withCam({ focalLength: 70 }), probe()), false);
  assert.equal(cam.fstop.done(withCam({ dof: false, fStop: 1.8 }), probe()), false);
  assert.equal(cam.fstop.done(withCam({ dof: true, fStop: 1.8 }), probe()), true);

  const world = Object.fromEntries(lessonById("academy-world").missions.map((x) => [x.id, x]));
  assert.equal(world.rotate.done(probe({ world: { ...probe().world, rotation: -60 } }), probe()), true);
  assert.equal(world.floor.done(probe({ world: { ...probe().world, floor: false } }), probe()), true);

  const obj = Object.fromEntries(lessonById("academy-object").missions.map((x) => [x.id, x]));
  const here = probe({ selected: chosen() });
  const baseMove = { ...here, ...obj["move-tool"].setup(here) };
  assert.equal(obj["move-tool"].done(probe({ tool: "translate", selected: chosen({ position: [0.01, 0, 0] }) }), baseMove), false);
  assert.equal(obj["move-tool"].done(probe({ tool: "translate", selected: chosen({ position: [0.5, 0, 0] }) }), baseMove), true);
  // Moving a different object does not count.
  assert.equal(obj["move-tool"].done(probe({ tool: "translate", selected: chosen({ id: "b", position: [0.5, 0, 0] }) }), baseMove), false);
  const baseType = { ...here, ...obj.type.setup(here) };
  assert.equal(obj.type.done(probe({ selected: chosen({ position: [0.5, 0, 0] }) }), baseType), true);
});

test("material and report missions", () => {
  const mat = Object.fromEntries(lessonById("academy-material").missions.map((x) => [x.id, x]));
  const here = probe({ tab: "material", selected: chosen() });
  const baseFinish = { ...here, ...mat.finish.setup(here) };
  assert.equal(mat.finish.done(probe({ selected: chosen({ finish: "f1" }) }), baseFinish), true);
  assert.equal(mat.finish.done(here, baseFinish), false);
  assert.equal(mat.glass.done(probe({ selected: chosen({ preset: "clear" }) }), here), true);
  const baseRough = { ...here, ...mat.roughness.setup(here) };
  assert.equal(mat.roughness.done(probe({ selected: chosen({ overrides: { roughness: 0.9 }, roughness: 0.9 }) }), baseRough), true);
  assert.equal(mat.roughness.done(probe({ selected: chosen({ overrides: {}, roughness: 0.9 }) }), baseRough), false);

  const rep = Object.fromEntries(lessonById("academy-report").missions.map((x) => [x.id, x]));
  const base = probe();
  const bumped = (k) => probe({ events: { ...base.events, [k]: 1 } });
  assert.equal(rep.finish.done(bumped("wheel"), { ...base, ...rep.finish.setup(base) }), true);
  assert.equal(rep.finish.done(base, { ...base, ...rep.finish.setup(base) }), false);
  assert.equal(rep.snapshot.done(probe({ dialogs: { render: false, snapshot: true } }), { ...base, ...rep.snapshot.setup(base) }), true);
  const finale = lessonById("academy-report").finale;
  assert.equal(finale.done(bumped("request"), { ...base, ...finale.setup(base) }), true);
  assert.equal(finale.done(base, { ...base, ...finale.setup(base) }), false);
});

test("speed rounds: a seed gives the same rounds, and satisfied rounds are skipped", () => {
  for (const lesson of LESSONS) {
    const labels = (rand, p) => speedRounds(lesson, rand, p).map((r) => r.label(probe()));
    assert.deepEqual(labels(() => 0.5, probe()), labels(() => 0.5, probe()));
    assert.equal(new Set(labels(() => 0.5, probe())).size, lesson.speed.count > 1 ? labels(() => 0.5, probe()).length : 1);
    assert.ok(speedRounds(lesson, () => 0.5, probe()).length >= 3, lesson.id);
  }
  // Already in Material: no round asks for Material.
  const render = LESSONS.find((l) => l.id === "academy-render");
  for (let i = 0; i < 20; i++) {
    const labels = speedRounds(render, Math.random, probe()).map((r) => r.label(probe()));
    assert.ok(!labels.includes("Switch to Material"));
  }
});

test("stars, ranks and xp", () => {
  assert.equal(starsFor(10, 14), 3);
  assert.equal(starsFor(14, 14), 3);
  assert.equal(starsFor(20, 14), 2);
  assert.equal(starsFor(40, 14), 1);
  assert.equal(starsFor(10, 14, 1), 2);
  assert.equal(starsFor(10, 14, 5), 1);
  assert.equal(starsFor(40, 14, 3), 1);
  assert.equal(rankFor(0).rank.name, "Newcomer");
  assert.equal(rankFor(100).rank.name, "Operator");
  assert.equal(rankFor(99).toNext, 1);
  assert.equal(rankFor(10_000).next, null);
  assert.equal(RANKS[0].xp, 0);
  const lesson = LESSONS[0];
  const progress = { lessons: { [lesson.id]: { missions: lesson.missions.length, stars: 3 } } };
  assert.equal(totalXp(progress), lesson.missions.length * missionXp(lesson) + 30);
  assert.equal(totalXp({ lessons: {} }), 0);
  assert.equal(clock(75), "1:15");
  assert.equal(clock(5.9), "0:05");
});
