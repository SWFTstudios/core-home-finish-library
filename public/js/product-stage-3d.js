/**
 * Studio stage for the 3D product preview: renderer, image-based lighting, floor, camera,
 * product model and per-zone finishes. Used by the render QA page and the 2D shell export
 * (npm run shells:export); the Studio has its own engine (studio/studio-engine.js).
 *
 * It uses the Studio's realistic look (realistic-look-3d.js): the photo-studio HDRI lights the
 * product and, blurred, is the backdrop; a soft contact shadow grounds it; Khronos PBR Neutral
 * tone mapping keeps finish colours true (the Studio uses the same look), so the 2D shells exported
 * from here match the Studio's 3D view.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildProduct, LOGO_PHI } from "./product-models-3d.js";
import { finishRenderSpec, renderDataFor } from "./finish-render-spec.js";
import { createFinishMaterial, createGraphicMaterial, disposeFinishMaterial } from "./finish-material-3d.js";
import { graphicRenderSpec } from "./graphic-application-spec.js";
import { azimuthFrom, elevationFrom } from "./snapshot-labels.js";
import { loadRenderData } from "./finish-render-data.js";
import { createContactShadow, loadStudioHdri } from "./realistic-look-3d.js";

export { loadRenderData };

/** Default view direction (front-right, slightly above), matching the old cube framing. */
const VIEW_DIR = new THREE.Vector3(0.62, 0.3, 0.72).normalize();

/**
 * Viewport look, modelled on Blender's 3D viewport: a neutral grey gradient, a faint floor grid
 * with red (X) and green (Y) axis lines, and a contact shadow. All of it is backdrop only: the
 * product is lit by the environment and key light alone, so a finish reads the same on either theme.
 */
const VIEWPORT = {
  dark: {
    top: "#3d3d3d",
    bottom: "#232323",
    line: 0xffffff,
    minor: 0.06,
    major: 0.13,
    axis: 0.5,
    shadow: 0.36,
  },
  light: {
    top: "#d9d9d9",
    bottom: "#b3b3b3",
    line: 0x000000,
    minor: 0.07,
    major: 0.13,
    axis: 0.55,
    shadow: 0.22,
  },
};

/** How bright the blurred studio backdrop is per theme (lighting is the same in both). */
const BACKDROP = { light: { intensity: 1, blur: 0.55 }, dark: { intensity: 0.32, blur: 0.55 } };

/** Blender's axis colours (X red, Y green, Z blue). */
const AXIS_COLORS = { x: "#ff3352", y: "#8bdc00", z: "#2890ff" };

/** Grid spacing in scene units (1 unit = 100 mm): minor every 25 mm, major every 100 mm. */
const GRID_MINOR = 0.25;
const GRID_MAJOR = 1;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Vertical gradient as a screen-space background texture (not used for lighting). */
function gradientTexture(top, bottom) {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Infinite-looking floor grid: anti-aliased lines drawn in a shader, fading out with distance
 * from the camera and where lines get too dense to read (grazing angles), like Blender's.
 */
function createFloorGrid() {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uLine: { value: new THREE.Color(0xffffff) },
      uMinorAlpha: { value: 0.06 },
      uMajorAlpha: { value: 0.13 },
      uAxisAlpha: { value: 0.5 },
      uAxisX: { value: new THREE.Color(AXIS_COLORS.x) },
      uAxisY: { value: new THREE.Color(AXIS_COLORS.y) },
      uFadeNear: { value: 8 },
      uFadeFar: { value: 30 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform vec3 uLine; uniform float uMinorAlpha; uniform float uMajorAlpha; uniform float uAxisAlpha;
      uniform vec3 uAxisX; uniform vec3 uAxisY; uniform float uFadeNear; uniform float uFadeFar;
      varying vec3 vWorld;
      float lines(vec2 p, float cell) {
        vec2 c = p / cell;
        vec2 w = fwidth(c);
        vec2 g = abs(fract(c - 0.5) - 0.5) / max(w, vec2(1e-5));
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        // Drop lines that are closer together than a few pixels (horizon moire).
        return line * (1.0 - smoothstep(0.25, 0.6, max(w.x, w.y)));
      }
      float axisLine(float d) {
        float w = fwidth(d);
        return 1.0 - min(abs(d) / max(w * 1.25, 1e-5), 1.0);
      }
      void main() {
        vec2 p = vWorld.xz;
        float fade = 1.0 - smoothstep(uFadeNear, uFadeFar, distance(cameraPosition, vWorld));
        float minor = lines(p, ${GRID_MINOR.toFixed(3)}) * uMinorAlpha;
        float major = lines(p, ${GRID_MAJOR.toFixed(3)}) * uMajorAlpha;
        vec4 color = vec4(uLine, max(minor, major));
        // Blender: X axis red along the floor, Y axis green (three.js -Z).
        float ax = axisLine(p.y) * uAxisAlpha;
        float ay = axisLine(p.x) * uAxisAlpha;
        if (ax > color.a) color = vec4(uAxisX, ax);
        if (ay > color.a) color = vec4(uAxisY, ay);
        color.a *= fade;
        if (color.a < 0.002) discard;
        gl_FragColor = color;
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 2;
  mesh.name = "viewport-grid";
  return mesh;
}

/**
 * Small orientation gizmo (Blender's top-right axes). Decorative SVG overlay that follows the
 * camera; Blender axes map to three.js as X = +X, Y = -Z, Z = +Y.
 */
function createAxisGizmo(container) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "stage-gizmo");
  svg.setAttribute("viewBox", "-50 -50 100 100");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const axes = [
    { label: "X", dir: new THREE.Vector3(1, 0, 0), color: AXIS_COLORS.x },
    { label: "Y", dir: new THREE.Vector3(0, 0, -1), color: AXIS_COLORS.y },
    { label: "Z", dir: new THREE.Vector3(0, 1, 0), color: AXIS_COLORS.z },
  ];
  const items = [];
  for (const axis of axes) {
    for (const sign of [1, -1]) {
      const g = document.createElementNS(NS, "g");
      const line = sign > 0 ? document.createElementNS(NS, "line") : null;
      if (line) {
        line.setAttribute("x1", "0");
        line.setAttribute("y1", "0");
        line.setAttribute("stroke", axis.color);
        line.setAttribute("stroke-width", "3");
        line.setAttribute("stroke-linecap", "round");
        g.appendChild(line);
      }
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("r", sign > 0 ? "9" : "7");
      dot.setAttribute("fill", axis.color);
      if (sign < 0) {
        dot.setAttribute("fill-opacity", "0.35");
        dot.setAttribute("stroke", axis.color);
        dot.setAttribute("stroke-width", "1.5");
      }
      g.appendChild(dot);
      let text = null;
      if (sign > 0) {
        text = document.createElementNS(NS, "text");
        text.textContent = axis.label;
        text.setAttribute("text-anchor", "middle");
        text.setAttribute("dominant-baseline", "central");
        g.appendChild(text);
      }
      svg.appendChild(g);
      items.push({ g, line, dot, text, dir: axis.dir.clone().multiplyScalar(sign) });
    }
  }
  container.appendChild(svg);

  const inverse = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const last = new THREE.Quaternion(NaN, NaN, NaN, NaN);
  const R = 34;
  function update(camera) {
    if (last.equals(camera.quaternion)) return;
    last.copy(camera.quaternion);
    inverse.copy(camera.quaternion).invert();
    for (const item of items) {
      v.copy(item.dir).applyQuaternion(inverse);
      item.depth = v.z;
      const x = (v.x * R).toFixed(2);
      const y = (-v.y * R).toFixed(2);
      item.line?.setAttribute("x2", x);
      item.line?.setAttribute("y2", y);
      item.dot.setAttribute("cx", x);
      item.dot.setAttribute("cy", y);
      item.text?.setAttribute("x", x);
      item.text?.setAttribute("y", y);
    }
    // Paint far axes first so the ones pointing at the viewer sit on top.
    [...items].sort((a, b) => a.depth - b.depth).forEach((item) => svg.appendChild(item.g));
  }
  return { update, dispose: () => svg.remove() };
}

/**
 * @param {HTMLElement} container
 * @param {{ interactive?: boolean, preserveDrawingBuffer?: boolean, fit?: number, lift?: number, alpha?: boolean, showEnvironment?: boolean, axisGizmo?: boolean, insetFit?: number }} [options]
 */
export function createProductStage(
  container,
  {
    interactive = true,
    preserveDrawingBuffer = false,
    fit = 1.25,
    lift = 0,
    alpha = false,
    showEnvironment = true,
    axisGizmo = false,
    insetFit = 1.35,
  } = {},
) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha, preserveDrawingBuffer });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Khronos PBR Neutral: base colours come out as specified (made for product images).
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  if (alpha) renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // The neutral room lights the first frames; the studio HDRI takes over once it has loaded.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTexture;
  scene.environmentIntensity = 0.85;
  let hdri = null;
  const ready = loadStudioHdri()
    .then((texture) => {
      if (disposed) return;
      hdri = texture;
      scene.environment = texture;
      scene.environmentIntensity = 1;
      applyBackdrop();
    })
    .catch((err) => console.warn("Studio HDRI unavailable, using the neutral room", err));

  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);

  // No lamps: the HDRI is the light, as in a photo studio. A soft contact shadow grounds the
  // product; when path tracing, a real floor that fades into the backdrop takes its place.
  const shadow = createContactShadow(renderer);
  shadow.plane.userData.studioHelper = true;
  shadow.plane.visible = showEnvironment;
  scene.add(shadow.plane);
  let shadowDirty = true;

  const grid = createFloorGrid();
  grid.visible = showEnvironment;
  grid.userData.studioHelper = true;
  scene.add(grid);

  const gizmo = axisGizmo && showEnvironment ? createAxisGizmo(container) : null;
  let backgroundTexture = null;
  let controls = null;
  /** True once the viewer has orbited / zoomed; a resize then keeps their angle. */
  let userMoved = false;
  let autoRotateWanted = false;
  let resumeTimer = null;
  const listeners = { interact: new Set() };
  if (interactive) {
    // Click-drag (or one-finger drag) orbits, wheel / pinch zooms. Panning is off so the
    // product always stays centred on the stage.
    controls = new OrbitControls(camera, renderer.domElement);
    // Inertia keeps the view drifting after a drag; skip it when the viewer asks for less motion.
    controls.enableDamping = !prefersReducedMotion();
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.8;
    controls.enablePan = false;
    controls.minPolarAngle = Math.PI * 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    const canvas = renderer.domElement;
    canvas.style.cursor = "grab";
    controls.addEventListener("start", () => {
      userMoved = true;
      canvas.style.cursor = "grabbing";
      // Hold auto-rotate while the viewer is driving; resume shortly after they let go.
      clearTimeout(resumeTimer);
      controls.autoRotate = false;
      listeners.interact.forEach((fn) => fn());
    });
    controls.addEventListener("end", () => {
      canvas.style.cursor = "grab";
      clearTimeout(resumeTimer);
      if (autoRotateWanted) resumeTimer = setTimeout(() => (controls.autoRotate = true), 2500);
    });
    canvas.addEventListener("dblclick", () => resetView());
  }

  /** Screen area (CSS px) covered by UI; the product is centred and fitted in what is left. */
  let insets = { top: 0, right: 0, bottom: 0, left: 0 };

  let product = null;
  let materialSlug = null;
  let finishToken = 0;
  let theme = "light";
  let disposed = false;

  /** Backdrop: the studio HDRI, blurred (dimmer in dark theme); a grey gradient until it loads. */
  function applyBackdrop() {
    if (alpha || !showEnvironment) {
      scene.background = null;
      return;
    }
    if (hdri) {
      const look = BACKDROP[theme];
      scene.background = hdri;
      scene.backgroundBlurriness = look.blur;
      scene.backgroundIntensity = look.intensity;
    } else {
      const look = VIEWPORT[theme];
      backgroundTexture?.dispose();
      backgroundTexture = gradientTexture(look.top, look.bottom);
      scene.background = backgroundTexture;
      scene.backgroundBlurriness = 0;
      scene.backgroundIntensity = 1;
    }
  }

  function setTheme(next) {
    const changed = (next === "dark" ? "dark" : "light") !== theme || !scene.background;
    theme = next === "dark" ? "dark" : "light";
    if (!changed) return;
    applyBackdrop();
    if (alpha || !showEnvironment) return;
    const look = VIEWPORT[theme];
    const u = grid.material.uniforms;
    u.uLine.value.setHex(look.line);
    u.uMinorAlpha.value = look.minor;
    u.uMajorAlpha.value = look.major;
    u.uAxisAlpha.value = look.axis;
  }

  /**
   * Front / back view for shell exports (Y-up, looking at product centre). The back is shown by
   * turning the product around, not by moving the camera, so both sides get the same studio
   * lighting and a finish reads as the same colour front and back.
   */
  function setView(side = "front") {
    if (!product) return;
    product.group.rotation.y = side === "back" ? Math.PI : 0;
    product.group.updateMatrixWorld(true);
    shadowDirty = true;
    const box = new THREE.Box3().setFromObject(product.group);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const dist = Math.max(size.y * 1.05, Math.max(size.x, size.z) * 1.4) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const dir = new THREE.Vector3(0, 0.08, 1);
    camera.position.copy(center).addScaledVector(dir.normalize(), dist);
    camera.lookAt(center);
    if (controls) {
      controls.target.copy(center);
      controls.update();
    }
  }

  /**
   * Fit camera distance to the product so a mug and a tall tumbler both fill the frame.
   * `fit` > 1 leaves room for HUD panels; `lift` raises the product above the bottom shelf.
   */
  function frame() {
    if (!product) return;
    product.group.rotation.y = 0;
    const box = new THREE.Box3().setFromObject(product.group);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    center.y -= size.y * lift;
    // Fit into the area the insets leave free (the view offset centres the product in it).
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    const freeW = Math.max(w - insets.left - insets.right, w * 0.35) / w;
    const freeH = Math.max(h - insets.top - insets.bottom, h * 0.35) / h;
    // `fit` pads for HUD panels drawn over the canvas; once insets describe them, fit snugly.
    const hasInsets = insets.top || insets.right || insets.bottom || insets.left;
    const pad = hasInsets ? Math.min(fit, insetFit) : fit;
    const fitHeight = (size.y * pad) / freeH;
    const fitWidth = (Math.max(size.x, size.z) * pad) / freeW / Math.max(camera.aspect, 0.4);
    const dist = Math.max(fitHeight, fitWidth) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    camera.position.copy(center).addScaledVector(VIEW_DIR, dist);
    camera.lookAt(center);
    if (controls) {
      controls.target.copy(center);
      controls.minDistance = dist * 0.4;
      controls.maxDistance = dist * 2.4;
      controls.update();
    }
  }

  function disposeProduct() {
    if (!product) return;
    scene.remove(product.group);
    product.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      disposeFinishMaterial(o.material);
    });
    product = null;
  }

  function setProduct(slug) {
    if (slug === materialSlug && product) return;
    disposeProduct();
    materialSlug = slug;
    product = buildProduct(slug);
    scene.add(product.group);
    userMoved = false;
    shadowDirty = true;
    frame();
  }

  async function materialFor(finish, data) {
    const { sampled, override } = renderDataFor(data.renderData, data.overrides, materialSlug, finish?.slug);
    const spec = finishRenderSpec(finish, materialSlug, sampled, override);
    const aspect = product.circumference / Math.max(product.height, 1e-3);
    return createFinishMaterial(spec, { photoUrl: finish?.imageUrl ?? null, aspect });
  }

  function assign(zone, material) {
    const meshes = product.zones[zone];
    const previous = new Set(meshes.map((m) => m.material));
    for (const m of meshes) m.material = material;
    previous.forEach((m) => m !== material && disposeFinishMaterial(m));
  }

  const specFor = (finish, data) => {
    if (!finish) return null;
    const { sampled, override } = renderDataFor(data.renderData, data.overrides, materialSlug, finish.slug);
    return finishRenderSpec(finish, materialSlug, sampled, override);
  };

  /** The logo badge: its application's look, in the logo finish's colour when one is picked. */
  async function graphicMaterialFor(graphic, body, logo, data) {
    return createGraphicMaterial(graphicRenderSpec(graphic, specFor(body, data), specFor(logo, data)));
  }

  /**
   * Apply finishes. `logo` is the finish picked for the logo itself (null: the application's own
   * ink); graphic === null hides the logo badge. Resolves once textures are loaded, so callers can
   * capture a finished frame.
   */
  async function setFinishes({ body, logo = null, graphic = null }) {
    if (!product) return;
    const token = ++finishToken;
    const data = await loadRenderData();
    const [bodyMat, graphicMat] = await Promise.all([
      body ? materialFor(body, data) : null,
      graphic ? graphicMaterialFor(graphic, body, logo, data).catch((err) => (console.warn(err.message), null)) : null,
    ]);
    if (token !== finishToken || !product) {
      disposeFinishMaterial(bodyMat);
      disposeFinishMaterial(graphicMat);
      return;
    }
    if (bodyMat) assign("body", bodyMat);
    product.zones.graphic[0].visible = Boolean(graphicMat);
    if (graphicMat) assign("graphic", graphicMat);
  }

  /**
   * Render the lighting and surface-coordinate passes the 2D view uses to paint a finish onto a
   * flat product image (deferred shading). Values are linear floats, one RGBA quad per pixel:
   *   uv      u, v (surfaceUV), finishable mask, 0
   *   light   diffuse (white matte), gloss reflection, satin reflection, 0
   *   metal   mirror metal, brushed metal, facing ratio (N·V), 0
   * Call after setView(); the passes match the current camera and canvas size.
   */
  function capturePasses() {
    if (!product) return null;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.FloatType });
    const finishable = new Set([...product.zones.body]);
    const meshes = [];
    product.group.traverse((o) => o.isMesh && o.visible && meshes.push(o));
    const original = new Map(meshes.map((m) => [m, m.material]));
    const helpers = [shadow.plane, grid].map((o) => [o, o.visible]);
    helpers.forEach(([o]) => (o.visible = false));

    const uvMaterial = (handle, mask) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uHeight: { value: product.height },
          uCirc: { value: product.circumference },
          uHandle: { value: handle ? 1 : 0 },
          uMask: { value: mask },
        },
        vertexShader: `
          varying vec3 vPos;
          void main() {
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform float uHeight; uniform float uCirc; uniform float uHandle; uniform float uMask;
          varying vec3 vPos;
          void main() {
            float v = vPos.y / uHeight;
            float u;
            if (uHandle > 0.5) u = 0.75 + (vPos.z + vPos.x) / uCirc;
            else { u = (atan(vPos.x, vPos.z) - 3.14159265) / 6.28318531; u = u - floor(u); }
            gl_FragColor = vec4(u, v, uMask, 1.0);
          }`,
      });
    const facingMaterial = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vN; varying vec3 vV;
        void main() { gl_FragColor = vec4(abs(dot(normalize(vN), normalize(vV))), 0.0, 0.0, 1.0); }`,
    });
    const lit = {
      diffuse: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }),
      gloss: new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.06, metalness: 0 }),
      satin: new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.42, metalness: 0 }),
      mirror: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 1 }),
      brushed: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.34, metalness: 1 }),
    };
    const uvBody = uvMaterial(false, 1);
    const uvHandle = uvMaterial(true, 1);
    const uvFixed = uvMaterial(false, 0);
    const prevClear = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);

    const read = (pick) => {
      for (const m of meshes) m.material = pick(m);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      const out = new Float32Array(size.x * size.y * 4);
      renderer.readRenderTargetPixels(target, 0, 0, size.x, size.y, out);
      return out;
    };
    const fixedOr = (mat) => (m) => (finishable.has(m) ? mat : uvFixed);
    const uv = read((m) => (finishable.has(m) ? (m.name === "handle" ? uvHandle : uvBody) : uvFixed));
    const passes = {};
    for (const key of Object.keys(lit)) passes[key] = read(fixedOr(lit[key]));
    const facing = read(fixedOr(facingMaterial));

    renderer.setRenderTarget(null);
    renderer.setClearColor(prevClear, prevAlpha);
    helpers.forEach(([o, v]) => (o.visible = v));
    for (const [m, mat] of original) m.material = mat;
    for (const mat of [...Object.values(lit), uvBody, uvHandle, uvFixed, facingMaterial]) mat.dispose();
    target.dispose();

    // readRenderTargetPixels rows run bottom-up; flip to image order while packing.
    const n = size.x * size.y;
    const pack = () => new Float32Array(n * 4);
    const out = { width: size.x, height: size.y, uv: pack(), light: pack(), metal: pack() };
    for (let y = 0; y < size.y; y++) {
      for (let x = 0; x < size.x; x++) {
        const src = ((size.y - 1 - y) * size.x + x) * 4;
        const dst = (y * size.x + x) * 4;
        out.uv.set([uv[src], uv[src + 1], uv[src + 2] * uv[src + 3], uv[src + 3]], dst);
        out.light.set([passes.diffuse[src], passes.gloss[src], passes.satin[src], 0], dst);
        out.metal.set([passes.mirror[src], passes.brushed[src], facing[src], 0], dst);
      }
    }
    return out;
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w < 1 || h < 1) return;
    camera.aspect = w / h;
    applyViewOffset(w, h);
    renderer.setSize(w, h, false);
    if (!userMoved) frame();
  }

  /** Shift the picture so the view centre sits in the middle of the free area. */
  function applyViewOffset(w, h) {
    const dx = Math.round((insets.right - insets.left) / 2);
    const dy = Math.round((insets.bottom - insets.top) / 2);
    if (dx || dy) camera.setViewOffset(w, h, dx, dy, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  /**
   * Tell the stage which edges are covered by UI (CSS px), e.g. the finish wheel on phones.
   * The product re-centres and re-fits in the rest; the lighting does not change.
   */
  function setInsets(next = {}) {
    const clean = (v) => Math.max(0, Math.round(Number(v) || 0));
    const value = { top: clean(next.top), right: clean(next.right), bottom: clean(next.bottom), left: clean(next.left) };
    if (Object.keys(value).every((k) => value[k] === insets[k])) return;
    insets = value;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w < 1 || h < 1) return;
    applyViewOffset(w, h);
    if (!userMoved) frame();
  }

  /** Back to the default three-quarter view (double-click on the canvas). */
  function resetView() {
    userMoved = false;
    frame();
  }

  /** Called when the viewer starts orbiting or zooming (e.g. to hide the drag hint). */
  function onInteract(fn) {
    listeners.interact.add(fn);
    return () => listeners.interact.delete(fn);
  }

  function render() {
    controls?.update();
    if (shadowDirty && showEnvironment && product) {
      shadow.update(scene, new THREE.Box3().setFromObject(product.group));
      shadowDirty = false;
    }
    if (grid.visible) {
      // Fade the grid relative to how far the camera sits from the product, so it reads the
      // same for a mug and a tall tumbler and dissolves before the far plane.
      const reach = controls ? camera.position.distanceTo(controls.target) : camera.position.length();
      grid.material.uniforms.uFadeNear.value = reach * 0.9;
      grid.material.uniforms.uFadeFar.value = reach * 2.6;
    }
    gizmo?.update(camera);
    renderer.render(scene, camera);
  }

  /**
   * The current view as a PNG, with the camera angle relative to the product's front (the logo
   * side) so the picture can be labelled exactly. Rendered and read in one go, so it works without
   * preserveDrawingBuffer.
   */
  async function snapshot() {
    render();
    const canvas = renderer.domElement;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const target = controls?.target ?? new THREE.Vector3();
    const offset = new THREE.Vector3().subVectors(camera.position, target);
    const rotation = product?.group.rotation.y ?? 0;
    const frontDeg = ((LOGO_PHI + rotation) * 180) / Math.PI;
    const base = controls ? (controls.minDistance / 0.4) : offset.length();
    return {
      blob,
      width: canvas.width,
      height: canvas.height,
      camera: {
        azimuth: azimuthFrom(offset.x, offset.z, frontDeg),
        elevation: elevationFrom(offset.x, offset.y, offset.z),
        zoom: Math.round((base / Math.max(offset.length(), 1e-6)) * 100),
      },
    };
  }

  function zoom(delta) {
    if (!controls) return;
    const offset = new THREE.Vector3().subVectors(camera.position, controls.target);
    const next = THREE.MathUtils.clamp(offset.length() * (1 - delta), controls.minDistance, controls.maxDistance);
    offset.setLength(next);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  }

  function setAutoRotate(enabled) {
    if (!controls) return;
    autoRotateWanted = enabled;
    clearTimeout(resumeTimer);
    controls.autoRotate = enabled;
    controls.autoRotateSpeed = 1.15;
  }

  function dispose() {
    disposed = true;
    clearTimeout(resumeTimer);
    listeners.interact.clear();
    disposeProduct();
    controls?.dispose();
    envTexture.dispose();
    pmrem.dispose();
    shadow.dispose();
    grid.geometry.dispose();
    grid.material.dispose();
    backgroundTexture?.dispose();
    gizmo?.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  setTheme(theme);
  resize();

  return {
    renderer,
    /** Resolves once the studio HDRI lights the scene (or failed and the room stays). */
    ready,
    setProduct,
    setFinishes,
    setTheme,
    setView,
    capturePasses,
    snapshot,
    resize,
    setInsets,
    render,
    zoom,
    resetView,
    onInteract,
    setAutoRotate,
    dispose,
    get productLabel() {
      return product?.label ?? "";
    },
  };
}
