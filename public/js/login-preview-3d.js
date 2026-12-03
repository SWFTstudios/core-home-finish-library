/**
 * Sign-in page showcase: the tumbler and the mug on a slow turntable, cycling through a sample
 * of finishes with the Core Home logo applied. Reuses the configurator's models
 * (product-models-3d.js), finish rules (finish-render-spec.js) and materials
 * (finish-material-3d.js); only the scene around them is lighter (no grid, no shadow maps,
 * transparent background) because it sits on the dark showcase panel.
 *
 * Loaded lazily by js/auth/login-preview.js once the sign-in form is usable.
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildProduct } from "./product-models-3d.js";
import { finishRenderSpec } from "./finish-render-spec.js";
import { createFinishMaterial, createGraphicMaterial, disposeFinishMaterial } from "./finish-material-3d.js";
import { graphicRenderSpec } from "./graphic-application-spec.js";
import { PREVIEW_FINISHES, PREVIEW_GRAPHICS } from "./login-preview-finishes.js";

/** How long each finish stays on a product, and how long the blend to the next one takes (ms). */
const HOLD_MS = 3600;
const BLEND_MS = 1100;
/** The turntable turns slowly: 30 frames a second looks the same and costs half (a quarter on 120 Hz screens). */
const FRAME_MS = 1000 / 30;

/** Material properties blended between finishes. Lobes keep a tiny floor so the shader never recompiles mid-blend. */
const NUMBERS = ["roughness", "metalness", "clearcoat", "clearcoatRoughness", "sheen", "sheenRoughness", "iridescence", "envMapIntensity", "emissiveIntensity"];
const FLOORED = new Set(["clearcoat", "sheen", "iridescence"]);
const COLORS = ["color", "sheenColor", "emissive"];
/** Surface maps swap at the midpoint of a blend. */
const MAPS = ["map", "normalMap", "bumpMap"];

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function shadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(0,0,0,0.55)");
  g.addColorStop(0.45, "rgba(0,0,0,0.22)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** Spec for a sample finish: no colour grain, so the blend only moves numbers and colours. */
function specFor(finish, slug) {
  return { ...finishRenderSpec(finish, slug, null, finish.override ?? null), grain: 0, gradient: null };
}

/**
 * @param {HTMLElement} container
 * @param {{ reducedMotion?: boolean, onFinish?: (productSlug: string, finish: object) => void }} [options]
 */
export function createLoginPreview(container, { reducedMotion = false, onFinish } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;
  scene.environmentIntensity = 0.9;

  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
  const key = new THREE.DirectionalLight(0xffffff, 1.3);
  key.position.set(2.5, 5, 3.5);
  scene.add(key);
  // Warm rim from behind: a gold edge that separates the products from the charcoal panel.
  const rim = new THREE.DirectionalLight(0xffd59a, 1.8);
  rim.position.set(-3, 2.2, -3.5);
  scene.add(rim);

  const shadowTex = shadowTexture();
  const rig = new THREE.Group();
  scene.add(rig);

  const layout = [
    { slug: "stainless_steel", x: -0.5, z: -0.2, speed: 0.22, start: -0.35 },
    { slug: "ceramic", x: 0.56, z: 0.42, speed: -0.17, start: 0.5 },
  ];

  const items = layout.map((entry, i) => {
    const product = buildProduct(entry.slug);
    const pivot = new THREE.Group();
    pivot.position.set(entry.x, 0, entry.z);
    pivot.add(product.group);
    const radius = new THREE.Box3().setFromObject(product.group).getSize(new THREE.Vector3()).x / 2;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, toneMapped: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(entry.x, 0.002, entry.z);
    shadow.scale.setScalar(radius * 3.2);
    rig.add(pivot, shadow);

    // One display material per product; finishes blend into it.
    const display = new THREE.MeshPhysicalMaterial({ color: 0xc9ccd0 });
    new Set(product.zones.body.map((m) => m.material)).forEach((m) => m.dispose());
    for (const mesh of product.zones.body) mesh.material = display;
    const badge = product.zones.graphic[0];
    return {
      ...entry,
      product,
      pivot,
      display,
      badge,
      angle: entry.start,
      finishes: PREVIEW_FINISHES[entry.slug],
      index: -1,
      target: null,
      blend: null,
      nextAt: HOLD_MS * (0.55 + i * 0.5),
      busy: false,
    };
  });

  // Pointer tilt (−1…1) eased toward its target; drag adds spin.
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let spinBoost = 0;
  let running = false;
  let frameId = 0;
  let last = 0;
  let clock = 0;
  let disposed = false;
  let base = { center: new THREE.Vector3(), dist: 5 };

  function frame() {
    rig.updateMatrixWorld(true);
    const saved = items.map((it) => it.pivot.rotation.y);
    items.forEach((it) => (it.pivot.rotation.y = 0));
    const box = new THREE.Box3();
    items.forEach((it) => box.expandByObject(it.pivot));
    items.forEach((it, i) => (it.pivot.rotation.y = saved[i]));
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    camera.aspect = w / h;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fitH = (size.y * 1.14) / (2 * tan);
    const fitW = (size.x * 1.3) / (2 * tan * camera.aspect);
    base = { center, dist: Math.max(fitH, fitW) + size.z * 0.2 };
    camera.updateProjectionMatrix();
  }

  function placeCamera() {
    const az = 0.16 + pointer.x * 0.22;
    const el = 0.2 - pointer.y * 0.1;
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    camera.position.copy(base.center).addScaledVector(dir, base.dist);
    camera.lookAt(base.center.x, base.center.y + 0.02, base.center.z);
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w < 1 || h < 1) return;
    renderer.setSize(w, h, false);
    frame();
    placeCamera();
    if (!running) render();
  }

  function render() {
    if (disposed) return;
    renderer.render(scene, camera);
  }

  /** Start a blend on one product toward a finish (the badge re-inks to match). */
  async function applyFinish(item, index, { instant = false, hold = HOLD_MS } = {}) {
    if (item.busy) return;
    item.busy = true;
    const finish = item.finishes[index];
    try {
      const spec = specFor(finish, item.slug);
      const [target, badgeMat] = await Promise.all([
        createFinishMaterial(spec, { aspect: item.product.circumference / item.product.height }),
        createGraphicMaterial(graphicRenderSpec(PREVIEW_GRAPHICS[item.slug], spec)).catch(() => null),
      ]);
      if (disposed) {
        disposeFinishMaterial(target);
        disposeFinishMaterial(badgeMat);
        return;
      }
      if (badgeMat) badgeMat.userData.baseOpacity = badgeMat.opacity;
      const from = {};
      for (const k of NUMBERS) from[k] = item.display[k];
      for (const k of COLORS) from[k] = item.display[k].clone();
      item.index = index;
      item.blend = { from, target, badgeMat, start: clock, swapped: false, hold };
      onFinish?.(item.slug, finish);
      if (instant || reducedMotion) {
        stepBlend(item, 1);
        if (!running) render();
      }
    } catch (err) {
      console.warn("Preview finish", err);
      item.nextAt = clock + HOLD_MS;
    } finally {
      item.busy = false;
    }
  }

  function swapMaps(item, target, badgeMat) {
    let changed = false;
    for (const k of MAPS) {
      if (Boolean(item.display[k]) !== Boolean(target[k])) changed = true;
      item.display[k] = target[k];
    }
    item.display.normalScale.copy(target.normalScale);
    item.display.bumpScale = target.bumpScale;
    if (changed) item.display.needsUpdate = true;
    const old = item.badge.material;
    if (badgeMat) {
      item.badge.material = badgeMat;
      item.badge.visible = true;
    }
    if (old !== badgeMat && old?.userData?.graphic) disposeFinishMaterial(old);
  }

  function stepBlend(item, t) {
    const { from, target, badgeMat } = item.blend;
    const e = ease(Math.min(1, t));
    for (const k of NUMBERS) {
      let v = from[k] + (target[k] - from[k]) * e;
      if (FLOORED.has(k)) v = Math.max(v, 0.001);
      item.display[k] = v;
    }
    for (const k of COLORS) item.display[k].lerpColors(from[k], target[k], e);
    if (!item.blend.swapped && t >= 0.5) {
      item.blend.swapped = true;
      swapMaps(item, target, badgeMat);
    }
    // Badge fades out, swaps at the midpoint, fades back in.
    const bm = item.badge.material;
    if (bm?.userData?.baseOpacity != null) bm.opacity = bm.userData.baseOpacity * Math.min(1, Math.abs(1 - 2 * t) * 1.4);
    if (t >= 1) {
      if (bm?.userData?.baseOpacity != null) bm.opacity = bm.userData.baseOpacity;
      if (item.target) disposeFinishMaterial(item.target);
      item.target = target;
      item.nextAt = clock + item.blend.hold;
      item.blend = null;
    }
  }

  function tick(now) {
    if (!running || disposed) return;
    frameId = requestAnimationFrame(tick);
    // 1 ms of slack, because refreshes can arrive a hair early.
    if (last && now - last < FRAME_MS - 1) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    clock += dt * 1000;

    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 3.2);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 3.2);
    spinBoost *= Math.pow(0.04, dt);

    for (const item of items) {
      item.angle += (item.speed + spinBoost * Math.sign(item.speed)) * dt;
      item.pivot.rotation.y = item.angle;
      if (item.blend) stepBlend(item, (clock - item.blend.start) / BLEND_MS);
      else if (clock >= item.nextAt && !item.busy) {
        item.nextAt = Infinity;
        applyFinish(item, (item.index + 1) % item.finishes.length);
      }
    }
    rig.rotation.z = -pointer.x * 0.015;
    placeCamera();
    render();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  for (const item of items) item.pivot.rotation.y = item.angle;
  const ready = Promise.all(items.map((item) => applyFinish(item, 0, { instant: true }))).then(() => {
    // Products take turns: the mug changes half a beat after the tumbler.
    items.forEach((item, i) => (item.nextAt = clock + HOLD_MS * (0.6 + i * 0.5)));
    placeCamera();
    render();
  });

  return {
    ready,
    canvas: renderer.domElement,
    /** Pointer position over the page, −1…1 on each axis. */
    setPointer(x, y) {
      pointer.tx = THREE.MathUtils.clamp(x, -1, 1);
      pointer.ty = THREE.MathUtils.clamp(y, -1, 1);
    },
    /** Add spin from a drag (radians per second, decays). */
    nudge(velocity) {
      spinBoost = THREE.MathUtils.clamp(spinBoost + velocity, -6, 6);
    },
    /** Put a given sample finish on a product now (swatch hover); it then holds before cycling on. */
    showFinish(productSlug, finishSlug) {
      const item = items.find((it) => it.slug === productSlug);
      if (!item) return;
      const index = item.finishes.findIndex((f) => f.slug === finishSlug);
      if (index < 0 || index === item.index || item.blend) return;
      item.nextAt = Infinity;
      applyFinish(item, index, { hold: HOLD_MS * 2 });
    },
    start() {
      if (running || reducedMotion || disposed) return;
      running = true;
      last = 0;
      frameId = requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      cancelAnimationFrame(frameId);
    },
    dispose() {
      disposed = true;
      running = false;
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      for (const item of items) {
        item.product.group.traverse((o) => {
          if (!o.isMesh) return;
          o.geometry.dispose();
          if (o.material !== item.display) disposeFinishMaterial(o.material);
        });
        item.display.dispose();
        disposeFinishMaterial(item.target);
      }
      shadowTex.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
