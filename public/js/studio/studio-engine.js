/**
 * Studio viewport: a Blender-style 3D view for the Finish Library.
 *
 * Three shading modes, as in Blender:
 *   solid     clay preview (matcap), fast, for checking the shape
 *   material  real-time PBR with the studio HDRI and a soft contact shadow (Blender's Material Preview)
 *   rendered  progressive GPU path tracing (three-gpu-pathtracer): real reflections, refraction,
 *             soft shadows and light bouncing (Blender's Cycles / SOLIDWORKS Visualize)
 *
 * Units: 1 scene unit = 100 mm, the same as the configurator (product-stage-3d.js), so imported
 * models and the code-built hero products sit at the same scale on the same floor grid.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { OutlinePass } from "three/addons/postprocessing/OutlinePass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { WebGLPathTracer, PhysicalCamera, GradientEquirectTexture } from "three-gpu-pathtracer";
import { createContactShadow, createStudioFloor } from "../realistic-look-3d.js";
import { FIRST_TILE_PIXELS, TILE_BUDGET_MS, clampOutputSize, nextTilePixels, tilesFor } from "./studio-render-budget.js";

/** Studio HDRIs shipped with the app (CC0, Poly Haven; see public/assets/hdri/README.md). */
export const HDRIS = [
  { id: "photo_studio_01", label: "Photo studio" },
  { id: "studio_small_09", label: "Softbox studio" },
  { id: "studio_small_03", label: "Small studio" },
  { id: "brown_photostudio_02", label: "Warm studio" },
  { id: "empty_warehouse_01", label: "Warehouse" },
  { id: "kloppenheim_06", label: "Overcast" },
  { id: "room", label: "Neutral room (built-in)" },
];

export const TONE_MAPPINGS = {
  neutral: { label: "Khronos PBR Neutral (true colour)", value: THREE.NeutralToneMapping },
  agx: { label: "AgX (Blender default)", value: THREE.AgXToneMapping },
  aces: { label: "ACES Filmic (configurator)", value: THREE.ACESFilmicToneMapping },
  none: { label: "None (linear)", value: THREE.NoToneMapping },
};

const AXIS = { x: "#ff3352", y: "#8bdc00", z: "#2890ff" };
const SELECT_COLOR = "#ffa033"; // Blender's selection orange

/** After the last input or change, draw every screen refresh for this long. */
const AWAKE_MS = 1000;
/** Left alone, redraw only this often: enough to pick up anything that changed without saying so. */
const IDLE_REDRAW_MS = 500;

/** Matcap for Solid mode: a soft grey clay sphere lit from the top left, drawn once. */
function clayMatcap() {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(size * 0.36, size * 0.3, size * 0.02, size * 0.5, size * 0.5, size * 0.52);
  g.addColorStop(0, "#f4f4f4");
  g.addColorStop(0.35, "#c9c9c9");
  g.addColorStop(0.75, "#8c8c8c");
  g.addColorStop(1, "#4a4a4a");
  ctx.fillStyle = "#3a3a3a";
  ctx.fillRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  // Rim light from below, like Blender's default studio light.
  const rim = ctx.createRadialGradient(size * 0.55, size * 0.95, 0, size * 0.55, size * 0.95, size * 0.45);
  rim.addColorStop(0, "rgba(255,255,255,0.18)");
  rim.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = rim;
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Floor grid drawn in a shader (anti-aliased, fades with distance), like Blender's viewport. */
function createGrid() {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uLine: { value: new THREE.Color(0xffffff) },
      uMinor: { value: 0.06 },
      uMajor: { value: 0.13 },
      uAxis: { value: 0.55 },
      uAxisX: { value: new THREE.Color(AXIS.x) },
      uAxisY: { value: new THREE.Color(AXIS.y) },
      uNear: { value: 8 },
      uFar: { value: 30 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 uLine; uniform float uMinor; uniform float uMajor; uniform float uAxis;
      uniform vec3 uAxisX; uniform vec3 uAxisY; uniform float uNear; uniform float uFar;
      varying vec3 vWorld;
      float lines(vec2 p, float cell) {
        vec2 c = p / cell; vec2 w = fwidth(c);
        vec2 g = abs(fract(c - 0.5) - 0.5) / max(w, vec2(1e-5));
        return (1.0 - min(min(g.x, g.y), 1.0)) * (1.0 - smoothstep(0.25, 0.6, max(w.x, w.y)));
      }
      float axisLine(float d) { float w = fwidth(d); return 1.0 - min(abs(d) / max(w * 1.25, 1e-5), 1.0); }
      void main() {
        vec2 p = vWorld.xz;
        float fade = 1.0 - smoothstep(uNear, uFar, distance(cameraPosition, vWorld));
        vec4 color = vec4(uLine, max(lines(p, 0.25) * uMinor, lines(p, 1.0) * uMajor));
        float ax = axisLine(p.y) * uAxis; float ay = axisLine(p.x) * uAxis;
        if (ax > color.a) color = vec4(uAxisX, ax);
        if (ay > color.a) color = vec4(uAxisY, ay);
        color.a *= fade;
        if (color.a < 0.002) discard;
        gl_FragColor = color;
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = "viewport-grid";
  return mesh;
}

/** Orientation gizmo (Blender's top-right axes). Clicking an axis looks down it. */
function createGizmo(container, onPick) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "studio-gizmo");
  svg.setAttribute("viewBox", "-50 -50 100 100");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "View axes");
  const axes = [
    { label: "X", dir: new THREE.Vector3(1, 0, 0), color: AXIS.x, view: ["right", "left"] },
    { label: "Y", dir: new THREE.Vector3(0, 0, -1), color: AXIS.y, view: ["back", "front"] },
    { label: "Z", dir: new THREE.Vector3(0, 1, 0), color: AXIS.z, view: ["top", "bottom"] },
  ];
  const items = [];
  for (const axis of axes) {
    for (const sign of [1, -1]) {
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", "studio-gizmo-axis");
      const view = axis.view[sign > 0 ? 0 : 1];
      const title = document.createElementNS(NS, "title");
      title.textContent = `${view[0].toUpperCase()}${view.slice(1)} view`;
      g.appendChild(title);
      let line = null;
      if (sign > 0) {
        line = document.createElementNS(NS, "line");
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
      g.addEventListener("click", () => onPick(view));
      svg.appendChild(g);
      items.push({ g, line, dot, text, dir: axis.dir.clone().multiplyScalar(sign) });
    }
  }
  container.appendChild(svg);
  const inv = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const last = new THREE.Quaternion(NaN, NaN, NaN, NaN);
  return {
    el: svg,
    update(camera) {
      if (last.equals(camera.quaternion)) return;
      last.copy(camera.quaternion);
      inv.copy(camera.quaternion).invert();
      for (const it of items) {
        v.copy(it.dir).applyQuaternion(inv);
        it.depth = v.z;
        const x = (v.x * 34).toFixed(2);
        const y = (-v.y * 34).toFixed(2);
        it.line?.setAttribute("x2", x);
        it.line?.setAttribute("y2", y);
        it.dot.setAttribute("cx", x);
        it.dot.setAttribute("cy", y);
        it.text?.setAttribute("x", x);
        it.text?.setAttribute("y", y);
      }
      [...items].sort((a, b) => a.depth - b.depth).forEach((it) => svg.appendChild(it.g));
    },
    dispose: () => svg.remove(),
  };
}

const VIEW_DIRS = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 1, 0.0001],
  bottom: [0, -1, 0.0001],
  home: [0.62, 0.3, 0.72],
};

/**
 * @param {HTMLElement} container
 * @param {{ onSelect?: (obj: THREE.Object3D | null) => void, onSamples?: (n: number) => void, onChange?: (kind: string) => void, onGpu?: (state: 'lost' | 'restored' | 'failed') => void }} [hooks]
 */
export function createStudio(container, hooks = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = false;
  renderer.domElement.className = "studio-canvas";
  renderer.domElement.tabIndex = 0;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.name = "Scene";
  /** Everything the person adds lives here ("Scene Collection" in the outliner). */
  const root = new THREE.Group();
  root.name = "Scene Collection";
  root.userData.studioCollection = true;
  scene.add(root);

  const overlay = new THREE.Scene();
  const grid = createGrid();
  overlay.add(grid);

  const camera = new PhysicalCamera(35, 1, 0.01, 200);
  camera.filmGauge = 36;
  camera.setFocalLength(65);
  camera.apertureBlades = 7;
  /** Depth of field (path tracer only): off, or on at an f-stop. */
  const dof = { enabled: false, fStop: 2.8, autoFocus: true };
  camera.name = "Camera";

  // Rebuilt if the WebGL context is lost and restored: PMREM output lives only on the GPU.
  let pmrem = new THREE.PMREMGenerator(renderer);
  let roomEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  // Floor: shadow catcher in Material Preview, a real matte floor when path tracing.
  const shadow = createContactShadow(renderer);
  shadow.plane.userData.studioHelper = true;
  scene.add(shadow.plane);
  const studioFloor = createStudioFloor();
  const floor = studioFloor.mesh;
  const floorMaterial = studioFloor.material;
  floor.userData.studioHelper = true;
  scene.add(floor);

  const solidMaterial = new THREE.MeshMatcapMaterial({ matcap: clayMatcap() });
  const gradient = new GradientEquirectTexture(256);
  gradient.exponent = 1;

  // ---------------------------------------------------------------- controls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = false;
  controls.minDistance = 0.05;
  controls.maxDistance = 120;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN };

  // The viewport only draws continuously while something is happening (see tick).
  const listening = new AbortController();
  const wakeOptions = { capture: true, passive: true, signal: listening.signal };
  for (const type of ["pointerdown", "pointerup", "wheel", "keydown", "keyup", "input", "change", "drop"]) {
    window.addEventListener(type, wake, wakeOptions);
  }
  container.addEventListener("pointermove", wake, wakeOptions);

  const transform = new TransformControls(camera, renderer.domElement);
  transform.setSize(0.85);
  const transformHelper = transform.getHelper();
  transformHelper.visible = false;
  overlay.add(transformHelper);
  transform.addEventListener("dragging-changed", (e) => {
    controls.enabled = !e.value;
    if (!e.value) {
      sceneChanged("transform");
    }
  });
  transform.addEventListener("objectChange", () => {
    shadowDirty = true;
    if (shading === "rendered") ptDirty.scene = true;
  });

  // ---------------------------------------------------------------- composer (outline)
  const composerTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, composerTarget);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  // Grid and gizmo drawn into the same buffer, so the product's depth hides the grid behind it.
  const overlayPass = new RenderPass(overlay, camera);
  overlayPass.clear = false;
  overlayPass.clearDepth = false;
  composer.addPass(overlayPass);
  const outline = new OutlinePass(new THREE.Vector2(1, 1), scene, camera);
  outline.visibleEdgeColor.set(SELECT_COLOR);
  outline.hiddenEdgeColor.set("#7a4a10");
  outline.edgeStrength = 4;
  outline.edgeThickness = 1;
  outline.edgeGlow = 0;
  composer.addPass(outline);
  composer.addPass(new OutputPass());

  // ---------------------------------------------------------------- path tracer
  const pathTracer = new WebGLPathTracer(renderer);
  // Tiles are sized by measured GPU time (paceTiles), so one tile never runs long enough for the
  // operating system's GPU watchdog to reset the context.
  pathTracer.tiles.set(2, 2);
  pathTracer.bounces = 8;
  pathTracer.transmissiveBounces = 10;
  pathTracer.filterGlossyFactor = 0.25;
  pathTracer.minSamples = 1;
  pathTracer.renderDelay = 0;
  pathTracer.fadeDuration = 250;
  pathTracer.dynamicLowRes = true;
  pathTracer.lowResScale = 0.5;
  pathTracer.renderScale = 1;
  const ptDirty = { scene: true, materials: false, environment: false, camera: false };

  // ---------------------------------------------------------------- state
  let shading = "material";
  let maxSamples = 512;
  let selected = null;
  let shadowDirty = true;
  let disposed = false;
  let frameId = 0;
  let rendering = null; // an offline render in progress
  let awakeUntil = 0;
  let drawnAt = 0;
  let gizmo = null;
  const world = {
    hdri: "photo_studio_01",
    strength: 1,
    rotation: 0,
    // Blender's Material Preview shows the world HDRI, blurred; glass then has a studio to refract.
    background: "hdri", // hdri | gradient | color | transparent
    blur: 0.6,
    color: "#3a3a3a",
    gradientTop: "#4a4a4a",
    gradientBottom: "#262626",
    floor: true,
    floorColor: "#d9d9d9",
  };
  const overlays = { grid: true, gizmo: true, outline: true };
  const envCache = new Map();
  let envTexture = null;

  // ---------------------------------------------------------------- helpers
  function contentBox() {
    const box = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (o.isMesh && o.visible && isShown(o)) box.expandByObject(o);
    });
    return box;
  }

  function isShown(o) {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }

  function wake() {
    awakeUntil = performance.now() + AWAKE_MS;
  }

  // ---------------------------------------------------------------- GPU pacing and context loss
  /**
   * One path-traced tile is queued at a time. A fence marks its end; the next tile waits until the
   * GPU has passed it, and the time it took sizes the next tile (studio-render-budget.js). Without
   * this the viewport queued a tile every frame and a final render queued 1024 × 1024 tiles at
   * full bounces, both of which can keep the GPU busy for seconds and lose the context.
   */
  const gl = renderer.getContext();
  const gpu = { fence: null, issuedAt: 0, pixels: 0, lastMs: null };
  const tilePixels = { ...FIRST_TILE_PIXELS };
  let contextLost = false;
  let restoreTimer = 0;

  /** True while the last tile is still running on the GPU; records how long it took once done. */
  function gpuBusy() {
    if (!gpu.fence) return false;
    const status = gl.clientWaitSync(gpu.fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return true;
    gl.deleteSync(gpu.fence);
    gpu.fence = null;
    gpu.lastMs = status === gl.WAIT_FAILED ? null : performance.now() - gpu.issuedAt;
    return false;
  }

  function fenceTile(pixels) {
    gpu.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    gpu.issuedAt = performance.now();
    gpu.pixels = pixels;
  }

  const bufferSize = new THREE.Vector2();
  /** Pick the tile grid for the next sample from the last measurement; returns pixels per tile. */
  function paceTiles(kind) {
    renderer.getDrawingBufferSize(bufferSize);
    const w = Math.max(1, Math.floor(bufferSize.x * pathTracer.renderScale));
    const h = Math.max(1, Math.floor(bufferSize.y * pathTracer.renderScale));
    if (gpu.lastMs !== null && gpu.pixels) tilePixels[kind] = nextTilePixels(gpu.pixels, gpu.lastMs, TILE_BUDGET_MS[kind]);
    gpu.lastMs = null;
    const t = tilesFor(w, h, tilePixels[kind]);
    if (t.x !== pathTracer.tiles.x || t.y !== pathTracer.tiles.y) pathTracer.tiles.set(t.x, t.y);
    return (w * h) / (t.x * t.y);
  }

  /** Render one path-traced tile if the GPU is free. Returns false when it had to wait. */
  function traceTile(kind) {
    if (contextLost || gpuBusy()) return false;
    const pixels = paceTiles(kind);
    const before = pathTracer.samples;
    pathTracer.renderSample();
    // No tile drawn (shaders still compiling): nothing to measure.
    if (pathTracer.samples !== before) fenceTile(pixels);
    return true;
  }

  renderer.domElement.addEventListener("webglcontextlost", () => {
    // three.js calls preventDefault, so the browser will hand the context back.
    contextLost = true;
    gpu.fence = null;
    gpu.lastMs = null;
    // Whatever was running was too much for this GPU: start the next tiles small.
    tilePixels.viewport = FIRST_TILE_PIXELS.final;
    tilePixels.final = Math.min(tilePixels.final, FIRST_TILE_PIXELS.final) / 2;
    if (rendering) rendering.lost = true;
    hooks.onGpu?.("lost");
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => contextLost && hooks.onGpu?.("failed"), 8000);
  });

  renderer.domElement.addEventListener("webglcontextrestored", () => {
    // three.js re-creates its GL state and re-uploads buffers and textures on the next draw. What
    // existed only on the GPU is rebuilt here: the room environment, the contact shadow and the
    // path tracer's scene (BVH, material and texture arrays, environment sampling).
    clearTimeout(restoreTimer);
    contextLost = false;
    const oldRoom = roomEnv;
    pmrem.dispose();
    pmrem = new THREE.PMREMGenerator(renderer);
    roomEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    if (envTexture === oldRoom) {
      envTexture = roomEnv;
      scene.environment = roomEnv;
    }
    oldRoom.dispose();
    shadowDirty = true;
    ptDirty.scene = true;
    pathTracer.reset();
    if (!rendering) resize();
    wake();
    hooks.onGpu?.("restored");
  });

  function sceneChanged(kind) {
    wake();
    shadowDirty = true;
    ptDirty.scene = true;
    hooks.onChange?.(kind);
  }

  // ---------------------------------------------------------------- world
  async function loadEnvironment(id) {
    if (id === "room") return { texture: roomEnv, equirect: null };
    if (envCache.has(id)) return envCache.get(id);
    const isExr = /\.exr($|\?)/i.test(id);
    const url = id.startsWith("blob:") || id.includes("/") ? id : `/assets/hdri/${id}.hdr`;
    const loader = isExr ? new EXRLoader() : new HDRLoader();
    const equirect = await loader.loadAsync(url);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    const entry = { texture: equirect, equirect };
    envCache.set(id, entry);
    return entry;
  }

  /** Load an .hdr / .exr the person picked (e.g. the Visualize project's own HDRI). */
  async function useEnvironmentFile(file) {
    const url = URL.createObjectURL(file);
    const id = `${url}#${/\.exr$/i.test(file.name) ? "x.exr" : "x.hdr"}`;
    const isExr = /\.exr$/i.test(file.name);
    const loader = isExr ? new EXRLoader() : new HDRLoader();
    const equirect = await loader.loadAsync(url);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    envCache.set(id, { texture: equirect, equirect });
    await setWorld({ hdri: id });
    return id;
  }

  function applyBackground() {
    const isEquirect = envTexture && envTexture.isTexture && envTexture.mapping === THREE.EquirectangularReflectionMapping;
    scene.backgroundBlurriness = 0;
    scene.backgroundIntensity = 1;
    if (world.background === "transparent") {
      scene.background = null;
    } else if (world.background === "color") {
      scene.background = new THREE.Color(world.color);
    } else if (world.background === "hdri" && isEquirect) {
      scene.background = envTexture;
      scene.backgroundBlurriness = world.blur;
      scene.backgroundIntensity = world.strength;
    } else {
      // Viewport: a screen-space gradient, like Blender's (glass refracts it in Material
      // Preview). The path tracer gets the same colours as an equirect sky (withTracedBackground).
      scene.background = screenGradient();
    }
    container.style.setProperty("--studio-bg-top", world.gradientTop);
    container.style.setProperty("--studio-bg-bottom", world.gradientBottom);
    container.classList.toggle("is-transparent", world.background === "transparent");
  }

  let screenBg = null;
  let screenBgKey = "";
  /** The viewport gradient as a screen-space background texture (rebuilt when its colours change). */
  function screenGradient() {
    const key = `${world.gradientTop}|${world.gradientBottom}`;
    if (screenBg && key === screenBgKey) return screenBg;
    screenBg?.dispose();
    const c = document.createElement("canvas");
    c.width = 2;
    c.height = 512;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, world.gradientTop);
    g.addColorStop(1, world.gradientBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 512);
    screenBg = new THREE.CanvasTexture(c);
    screenBg.colorSpace = THREE.SRGBColorSpace;
    screenBgKey = key;
    return screenBg;
  }

  /** Run fn with the background the path tracer should see (the gradient as a sky). */
  function withTracedBackground(fn) {
    const prev = scene.background;
    if (world.background === "gradient" || scene.background === screenBg) {
      gradient.topColor.set(world.gradientTop);
      gradient.bottomColor.set(world.gradientBottom);
      gradient.update();
      scene.background = gradient;
    }
    try {
      return fn();
    } finally {
      scene.background = prev;
    }
  }

  async function setWorld(next = {}) {
    Object.assign(world, next);
    if ("hdri" in next || !envTexture) {
      const env = await loadEnvironment(world.hdri);
      envTexture = env.texture;
      scene.environment = envTexture;
    }
    scene.environmentIntensity = world.strength;
    scene.environmentRotation.set(0, THREE.MathUtils.degToRad(world.rotation), 0);
    scene.backgroundRotation.set(0, THREE.MathUtils.degToRad(world.rotation), 0);
    floorMaterial.color.set(world.floorColor);
    applyBackground();
    updateHelpers();
    ptDirty.environment = true;
    ptDirty.materials = true;
    hooks.onChange?.("world");
  }

  // ---------------------------------------------------------------- shading
  function updateHelpers() {
    wake();
    const solid = shading === "solid";
    const rendered = shading === "rendered";
    scene.overrideMaterial = solid ? solidMaterial : null;
    shadow.plane.visible = shading === "material" && world.floor;
    floor.visible = rendered && world.floor;
    grid.visible = overlays.grid && !rendered;
    if (gizmo) gizmo.el.style.display = overlays.gizmo ? "" : "none";
    applyBackground();
    // Blender's Solid mode always shows the grey viewport backdrop.
    if (solid) {
      scene.background = screenGradient();
      container.classList.remove("is-transparent");
    }
  }

  function setShading(mode) {
    if (!["solid", "material", "rendered"].includes(mode)) return;
    shading = mode;
    updateHelpers();
    if (mode === "rendered") {
      ptDirty.scene = true;
    }
    shadowDirty = true;
    hooks.onChange?.("shading");
  }

  function setRenderSettings({ toneMapping, exposure, samples, bounces, transmissiveBounces, filterGlossy } = {}) {
    wake();
    if (toneMapping && TONE_MAPPINGS[toneMapping]) renderer.toneMapping = TONE_MAPPINGS[toneMapping].value;
    if (exposure !== undefined) renderer.toneMappingExposure = 2 ** Number(exposure);
    if (samples !== undefined) maxSamples = Math.max(1, Number(samples) || 1);
    if (bounces !== undefined) pathTracer.bounces = Number(bounces);
    if (transmissiveBounces !== undefined) pathTracer.transmissiveBounces = Number(transmissiveBounces);
    if (filterGlossy !== undefined) pathTracer.filterGlossyFactor = Number(filterGlossy);
    pathTracer.reset();
    hooks.onChange?.("render");
  }

  function setOverlays(next = {}) {
    Object.assign(overlays, next);
    updateHelpers();
    outline.selectedObjects = overlays.outline && selected ? [selected] : [];
  }

  /** Focal length in mm (35 mm full-frame sensor), depth of field for the path tracer. */
  function setCamera({ focalLength, dof: dofOn, fStop, focusDistance, autoFocus } = {}) {
    wake();
    if (focalLength) camera.setFocalLength(Number(focalLength));
    if (fStop) dof.fStop = Number(fStop);
    if (dofOn !== undefined) dof.enabled = Boolean(dofOn);
    if (autoFocus !== undefined) dof.autoFocus = Boolean(autoFocus);
    if (focusDistance) camera.focusDistance = Number(focusDistance);
    applyDof();
    camera.updateProjectionMatrix();
    ptDirty.camera = true;
    hooks.onChange?.("camera");
  }

  function applyDof() {
    if (dof.autoFocus) camera.focusDistance = camera.position.distanceTo(controls.target);
    // The path tracer's aperture is focal length / f-stop; a huge f-stop is a pinhole (no blur).
    camera.fStop = dof.enabled ? dof.fStop : 1e6;
  }

  // ---------------------------------------------------------------- camera / views
  function frameBox(box, dirName) {
    if (box.isEmpty()) {
      box = new THREE.Box3(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
    }
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dir = dirName
      ? new THREE.Vector3(...VIEW_DIRS[dirName]).normalize()
      : new THREE.Vector3().subVectors(camera.position, controls.target).normalize();
    if (!Number.isFinite(dir.x) || dir.lengthSq() < 0.5) dir.set(...VIEW_DIRS.home).normalize();
    const fov = THREE.MathUtils.degToRad(camera.getEffectiveFOV());
    const fitH = sphere.radius / Math.sin(fov / 2);
    const fitW = sphere.radius / Math.sin(Math.atan(Math.tan(fov / 2) * camera.aspect));
    const dist = Math.max(fitH, fitW) * 1.12;
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(dir, dist);
    camera.near = Math.max(dist / 500, 0.001);
    camera.far = Math.max(dist * 40, 50);
    camera.updateProjectionMatrix();
    controls.update();
    applyDof();
    ptDirty.camera = true;
    hooks.onChange?.("view");
  }

  const frameAll = (view) => frameBox(contentBox(), view);
  function frameSelected() {
    if (!selected) return frameAll();
    frameBox(new THREE.Box3().setFromObject(selected));
  }
  function setView(name) {
    if (!VIEW_DIRS[name]) return;
    frameBox(contentBox(), name);
  }

  // ---------------------------------------------------------------- selection
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downAt = null;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    downAt = { x: e.clientX, y: e.clientY, button: e.button };
  });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!downAt || downAt.button !== 0) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 4 || transform.dragging) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(root, true).filter((h) => h.object.isMesh && isShown(h.object));
    select(hits[0]?.object ?? null);
  });
  renderer.domElement.addEventListener("dblclick", () => frameSelected());

  let transformMode = "select";
  function select(obj) {
    wake();
    selected = obj ?? null;
    outline.selectedObjects = overlays.outline && selected ? [selected] : [];
    attachTransform();
    hooks.onSelect?.(selected);
  }
  function attachTransform() {
    wake();
    if (selected && transformMode !== "select") {
      transform.attach(selected);
      transform.setMode(transformMode);
      transformHelper.visible = true;
    } else {
      transform.detach();
      transformHelper.visible = false;
    }
  }
  function setTransformMode(mode) {
    transformMode = mode;
    attachTransform();
    hooks.onChange?.("tool");
  }

  // ---------------------------------------------------------------- objects
  function addObject(obj, { frame = true, selectIt = true } = {}) {
    // Stand a new model beside what is already there, not inside it.
    const existing = contentBox();
    root.add(obj);
    if (!existing.isEmpty()) {
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      obj.position.x += existing.max.x - box.min.x + Math.max(existing.getSize(new THREE.Vector3()).x * 0.15, 0.3);
      obj.updateMatrixWorld(true);
    }
    obj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    sceneChanged("add");
    if (frame) frameAll();
    if (selectIt) select(obj);
  }

  function removeObject(obj) {
    if (!obj || obj === root) return;
    if (selected && (selected === obj || isDescendant(selected, obj))) select(null);
    obj.removeFromParent();
    obj.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => m?.dispose?.());
    });
    sceneChanged("remove");
  }

  function isDescendant(node, ancestor) {
    for (let p = node.parent; p; p = p.parent) if (p === ancestor) return true;
    return false;
  }

  function clear() {
    [...root.children].forEach(removeObject);
  }

  // ---------------------------------------------------------------- render loop
  /** Size the render floor to the products. */
  const fitFloor = () => studioFloor.fit(contentBox());

  function syncPathTracer() {
    if (ptDirty.scene) {
      fitFloor();
      // The path tracer traces the main scene; helpers it should not see are hidden first.
      const shadowWas = shadow.plane.visible;
      shadow.plane.visible = false;
      scene.overrideMaterial = null;
      withTracedBackground(() => pathTracer.setScene(scene, camera));
      shadow.plane.visible = shadowWas;
      ptDirty.scene = false;
      ptDirty.materials = ptDirty.environment = ptDirty.camera = false;
      return;
    }
    if (ptDirty.materials) pathTracer.updateMaterials();
    if (ptDirty.environment) withTracedBackground(() => pathTracer.updateEnvironment());
    if (ptDirty.camera) pathTracer.updateCamera();
    ptDirty.materials = ptDirty.environment = ptDirty.camera = false;
  }

  let lastSamples = -1;
  controls.addEventListener("change", () => {
    wake(); // also keeps drawing while the view glides to a stop
    applyDof();
    ptDirty.camera = true;
  });

  function tick() {
    if (disposed) return;
    frameId = requestAnimationFrame(tick);
    if (rendering) return;
    controls.update();
    const reach = camera.position.distanceTo(controls.target);
    grid.material.uniforms.uNear.value = reach * 0.9;
    grid.material.uniforms.uFar.value = reach * 3;
    gizmo?.update(camera);

    const now = performance.now();
    const awake = now < awakeUntil;

    if (contextLost) return;

    if (shading === "rendered") {
      syncPathTracer();
      const tracing = pathTracer.samples < maxSamples;
      // A finished image stays on the canvas; nothing to do until something changes.
      if (!tracing && !awake) return;
      if (tracing) {
        // Still busy with the last tile: skip this frame rather than pile up GPU work.
        if (!traceTile("viewport")) return;
      }
      if (overlays.grid || transformHelper.visible) {
        renderer.autoClear = false;
        renderer.render(overlay, camera);
        renderer.autoClear = true;
      }
      const n = Math.floor(pathTracer.samples);
      if (n !== lastSamples) {
        lastSamples = n;
        hooks.onSamples?.(n, maxSamples);
      }
      return;
    }

    // Redrawing an unchanged view (outline pass, blurred panels over it) only heats the computer.
    if (!awake && now - drawnAt < IDLE_REDRAW_MS) return;
    drawnAt = now;

    if (shadowDirty && shading === "material") {
      shadow.update(scene, contentBox());
      shadowDirty = false;
    }
    outline.enabled = Boolean(overlays.outline && selected);
    composer.render();
    if (lastSamples !== -1) {
      lastSamples = -1;
      hooks.onSamples?.(-1, maxSamples);
    }
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w < 2 || h < 2 || rendering) return;
    wake();
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    outline.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
    pathTracer.reset();
    ptDirty.camera = true;
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  // ---------------------------------------------------------------- material change hook
  /** Call after changing a material or texture so every mode picks it up. */
  function materialsChanged() {
    wake();
    ptDirty.materials = true;
    // A new texture or material type needs a rebuild of the path tracer's scene.
    ptDirty.scene = true;
    hooks.onChange?.("material");
  }

  // ---------------------------------------------------------------- final render (F12)
  /** The largest side this GPU can render and read back. */
  function maxOutputSide() {
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    return Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), dims?.[0] ?? Infinity, dims?.[1] ?? Infinity);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Path-trace a still at a given size. The viewport is paused meanwhile; the canvas is resized
   * to the output size, then put back. Tiles are paced by GPU time (traceTile), so a big glass
   * render takes longer but never stalls the GPU long enough to lose the context. If the context
   * is lost anyway, the render stops with an error and the viewport recovers without a reload.
   * @returns {Promise<{ blob: Blob, width: number, height: number, clamped: boolean }>}
   */
  async function renderImage({ width = 2048, height = 2048, samples = 256, onProgress, signal } = {}) {
    if (contextLost) throw new Error("The graphics card is resetting. Wait a moment and try again.");
    const out = clampOutputSize(Math.round(width), Math.round(height), maxOutputSide());
    const prevMode = shading;
    const prevPixelRatio = renderer.getPixelRatio();
    const prevAspect = camera.aspect;
    const prevTiles = pathTracer.tiles.clone();
    const prevLowRes = pathTracer.dynamicLowRes;
    const prevFade = pathTracer.fadeDuration;
    rendering = { cancelled: false, lost: false };
    // A tile from the viewport may still be on the GPU; let it finish first.
    while (gpuBusy()) await sleep(4);
    gpu.lastMs = null;
    try {
      shading = "rendered";
      updateHelpers();
      renderer.setPixelRatio(1);
      renderer.setSize(out.width, out.height, false);
      camera.aspect = out.width / out.height;
      camera.updateProjectionMatrix();
      pathTracer.dynamicLowRes = false;
      pathTracer.fadeDuration = 0;
      // Copying the whole image to the canvas after every tile is wasted work at 3000 px; it is
      // copied about once a second for the live preview, and once at the end.
      pathTracer.renderToCanvas = false;
      scene.overrideMaterial = null;
      shadow.plane.visible = false;
      fitFloor();
      withTracedBackground(() => pathTracer.setScene(scene, camera));
      ptDirty.scene = false;

      const copyToCanvas = () => {
        pathTracer.pausePathTracing = true;
        pathTracer.renderToCanvas = true;
        pathTracer.renderSample();
        pathTracer.renderToCanvas = false;
        pathTracer.pausePathTracing = false;
      };
      let previewAt = performance.now();
      for (;;) {
        if (signal?.aborted) throw new DOMException("Render cancelled", "AbortError");
        if (rendering.lost || contextLost) {
          throw new Error("The graphics card stopped responding and the browser reset it. Try fewer samples or a smaller size.");
        }
        if (pathTracer.samples >= samples && !gpuBusy()) break;
        if (pathTracer.samples < samples && traceTile("final")) {
          onProgress?.(Math.min(pathTracer.samples / samples, 1));
          if (performance.now() - previewAt > 1000) {
            copyToCanvas();
            previewAt = performance.now();
          }
          // Yield so the page stays responsive between tiles.
          await sleep(0);
        } else {
          await sleep(4);
        }
      }
      copyToCanvas();
      // Read in the same task as the copy: the canvas has no preserved drawing buffer.
      const blob = await new Promise((resolve) => renderer.domElement.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The browser could not encode the image. Try a smaller size.");
      return { blob, width: out.width, height: out.height, clamped: out.clamped };
    } finally {
      pathTracer.pausePathTracing = false;
      pathTracer.renderToCanvas = true;
      pathTracer.tiles.copy(prevTiles);
      pathTracer.dynamicLowRes = prevLowRes;
      pathTracer.fadeDuration = prevFade;
      gpu.lastMs = null;
      rendering = null;
      renderer.setPixelRatio(prevPixelRatio);
      camera.aspect = prevAspect;
      shading = prevMode;
      updateHelpers();
      resize();
      ptDirty.scene = true;
    }
  }

  /** The current viewport as a small square PNG (library thumbnails). */
  async function thumbnail(size = 384) {
    const prev = { w: container.clientWidth, h: container.clientHeight };
    rendering = { cancelled: false };
    try {
      renderer.setSize(size, size, false);
      camera.aspect = 1;
      camera.updateProjectionMatrix();
      const gridWas = grid.visible;
      grid.visible = false;
      if (shading === "solid") scene.overrideMaterial = null;
      renderer.render(scene, camera);
      const blob = await new Promise((resolve) => renderer.domElement.toBlob(resolve, "image/png"));
      grid.visible = gridWas;
      return blob;
    } finally {
      rendering = null;
      updateHelpers();
      camera.aspect = prev.w / Math.max(prev.h, 1);
      resize();
    }
  }

  /**
   * The viewport exactly as framed (any shading mode, grid included, no selection outline) as a
   * PNG, with the camera angle around `front` (an object whose +Z faces the viewer at 0°, e.g. a
   * product, turned by `frontRad`). Rendered and read in one go, so it works without
   * preserveDrawingBuffer.
   */
  async function snapshot({ front = null, frontRad = 0 } = {}) {
    const outlineWas = outline.enabled;
    outline.enabled = false;
    if (shading === "rendered") {
      // Copy the image traced so far to the canvas without queuing another tile.
      syncPathTracer();
      pathTracer.pausePathTracing = true;
      pathTracer.renderSample();
      pathTracer.pausePathTracing = false;
    } else {
      composer.render();
    }
    const canvas = renderer.domElement;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    outline.enabled = outlineWas;
    const center = front ? new THREE.Box3().setFromObject(front).getCenter(new THREE.Vector3()) : controls.target.clone();
    const offset = new THREE.Vector3().subVectors(camera.position, center);
    const frontDeg = ((frontRad + (front?.rotation.y ?? 0)) * 180) / Math.PI;
    return { blob, width: canvas.width, height: canvas.height, offset: offset.toArray(), frontDeg, view: "3d" };
  }

  /** Scene statistics for the status bar (Blender's "Scene Statistics"). */
  function stats() {
    let objects = 0;
    let vertices = 0;
    let triangles = 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      objects++;
      const g = o.geometry;
      const count = g.attributes.position?.count ?? 0;
      vertices += count;
      triangles += g.index ? g.index.count / 3 : count / 3;
    });
    return { objects, vertices, triangles: Math.round(triangles) };
  }

  function viewState() {
    return {
      position: camera.position.toArray().map((n) => +n.toFixed(4)),
      target: controls.target.toArray().map((n) => +n.toFixed(4)),
      focalLength: +camera.getFocalLength().toFixed(1),
      fStop: dof.fStop,
      dof: dof.enabled,
    };
  }

  function dispose() {
    disposed = true;
    cancelAnimationFrame(frameId);
    listening.abort();
    resizeObserver.disconnect();
    clear();
    controls.dispose();
    transform.dispose();
    gizmo?.dispose();
    shadow.dispose();
    studioFloor.dispose();
    screenBg?.dispose();
    composer.dispose();
    pathTracer.dispose();
    pmrem.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  }

  gizmo = createGizmo(container, (view) => setView(view));
  resize();
  frameAll("home");
  tick();

  return {
    THREE,
    renderer,
    scene,
    root,
    camera,
    controls,
    world,
    overlays,
    dof,
    get shading() {
      return shading;
    },
    get selected() {
      return selected;
    },
    get transformMode() {
      return transformMode;
    },
    get maxSamples() {
      return maxSamples;
    },
    setShading,
    setWorld,
    useEnvironmentFile,
    setRenderSettings,
    setOverlays,
    setCamera,
    setView,
    frameAll,
    frameSelected,
    select,
    setTransformMode,
    addObject,
    removeObject,
    clear,
    sceneChanged,
    materialsChanged,
    renderImage,
    thumbnail,
    snapshot,
    stats,
    viewState,
    dispose,
  };
}
