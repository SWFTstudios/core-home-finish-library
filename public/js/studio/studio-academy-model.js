/**
 * Studio Academy: the lessons and the rules of the mini-games (no DOM, no three.js, so the rules can be tested).
 *
 * A lesson is a list of missions followed by a timed speed round. The Studio is the game board: every
 * mission asks for one real action in the live Studio, and the academy watches a "probe" (a plain snapshot
 * of the Studio, built in studio-academy.js) to see that it happened.
 *
 * Probe:
 *   shading, tool, tab, samplesDone
 *   camera   { position: [x, y, z], target: [x, y, z], focalLength, dof, fStop }
 *   world    { hdri, strength, rotation, background, floor }
 *   render   { samples, bounces, transmissiveBounces, toneMapping, exposure }
 *   selected null | { id, name, position, rotation (deg), scale, finish, preset, projection, overrides, roughness, metalness, transmission }
 *   targetOnSelected  the camera orbits around the selected object's centre
 *   dialogs  { render, snapshot }   open dialogs
 *   events   { wheel, materialTab, graphic, snapshot, request }   running counts of the clicks the Studio doesn't expose
 *
 * Mission:  { id, title, task, hint, target?, setup?, done(probe, base) }   base = probe when the mission began
 * Finale:   an optional mission offered after the speed round, for a step that leaves the Studio (a render request)
 * Round:    { label(base), hint?, target?, done(probe, base) }
 */

const DEG = 180 / Math.PI;

const sub = (a, b) => a.map((v, i) => v - b[i]);
const len = (v) => Math.hypot(...v);

/** Direction names the Studio's view menu uses (VIEW_DIRS in studio-engine.js). */
const VIEW_DIRS = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  right: [1, 0, 0],
  left: [-1, 0, 0],
  top: [0, 1, 0],
  home: [0.62, 0.3, 0.72],
};

export const cameraDistance = (p) => len(sub(p.camera.position, p.camera.target));

/** Angle around the up axis the camera looks from, in degrees. */
export const azimuth = (p) => {
  const [x, , z] = sub(p.camera.position, p.camera.target);
  return Math.atan2(x, z) * DEG;
};

const angleDiff = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** Which named view the camera sits in (front, back, right, left, top, home), or null. */
export function viewName(p) {
  const d = sub(p.camera.position, p.camera.target);
  const l = len(d);
  if (l < 1e-6) return null;
  for (const [name, dir] of Object.entries(VIEW_DIRS)) {
    const dl = len(dir);
    const dot = d.reduce((s, v, i) => s + (v / l) * (dir[i] / dl), 0);
    if (dot > (name === "home" ? 0.9995 : 0.9992)) return name;
  }
  return null;
}

const axisView = (p) => {
  const v = viewName(p);
  return v && v !== "home" ? v : null;
};

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const moved = (a, b, min) => len(sub(a, b)) >= min;
const sel = (p) => p.selected;

/** The tab strip and the properties it opens. */
const tabTarget = (tab) => `.studio-tab[data-tab="${tab}"]`;

export const LESSONS = [
  {
    id: "academy-viewport",
    title: "Fly the camera",
    blurb: "Click, drag, scroll, frame and snap to a view.",
    icon: "◎",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select" },
    missions: [
      {
        id: "orbit",
        title: "Orbit",
        task: "Drag across the viewport to swing around the products.",
        hint: "Hold the left mouse button on the floor or a product and drag sideways. Drag at least a third of the way around.",
        target: "#studio-viewport",
        done: (p, b) => angleDiff(azimuth(p), azimuth(b)) >= 35,
      },
      {
        id: "pan",
        title: "Pan",
        task: "Slide the view without turning it: right-drag in the viewport.",
        hint: "Hold the right mouse button and drag. On a trackpad, two-finger click and drag, or hold Shift while you drag with the middle button.",
        target: "#studio-viewport",
        done: (p, b) => moved(p.camera.target, b.camera.target, 0.06 * Math.max(0.5, cameraDistance(b))),
      },
      {
        id: "zoom",
        title: "Zoom",
        task: "Scroll to move closer, or farther away.",
        hint: "Roll the mouse wheel, or pinch on a trackpad, with the pointer over the viewport.",
        target: "#studio-viewport",
        done: (p, b) => Math.abs(Math.log(cameraDistance(p) / cameraDistance(b))) >= 0.25,
      },
      {
        id: "select",
        title: "Select",
        task: "Click one product to select it. It gets an orange outline.",
        hint: "A short click, without dragging. The outliner on the right highlights the same object.",
        target: "#studio-viewport",
        setup: (p) => ({ selectedId: sel(p)?.id ?? null }),
        done: (p, b) => Boolean(sel(p)) && sel(p).id !== b.selectedId,
      },
      {
        id: "frame",
        title: "Frame it",
        task: "With a product selected, double-click it, or press F, to fly in and centre it.",
        hint: "Double-click the selected product, or hover the viewport and press the F key. Home frames everything again.",
        target: "#studio-viewport",
        done: (p) => Boolean(sel(p)) && p.targetOnSelected,
      },
      {
        id: "snap",
        title: "Snap to a view",
        task: "Look straight at the product: press 1, 3 or 7, or click a letter on the axis gizmo.",
        hint: "1 is the front, 3 the right side and 7 the top (Ctrl with 1 or 3 for the opposite side). The coloured gizmo at the top right of the viewport does the same.",
        target: ".studio-gizmo, #studio-viewport",
        done: (p) => axisView(p) !== null,
      },
    ],
    speed: {
      title: "Match the shot",
      intro: "Three views are called out. Get each one as fast as you can.",
      par: 18,
      pool: ["front", "right", "top", "back", "left"],
      count: 3,
      round: (view) => ({
        label: () => `Show me the ${view} view`,
        hint: `Press ${{ front: "1", right: "3", top: "7", back: "Ctrl 1", left: "Ctrl 3" }[view]}, or click ${view === "top" ? "the green Z/Y gizmo" : "an axis on the gizmo"}.`,
        target: ".studio-gizmo, #studio-viewport",
        done: (p) => viewName(p) === view,
      }),
    },
  },
  {
    id: "academy-render",
    title: "Shading and the renderer",
    blurb: "Solid, Material and Rendered, samples, bounces and exposure.",
    icon: "◐",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select", render: { samples: 512, bounces: 8, transmissiveBounces: 10, toneMapping: "neutral", exposure: 0 } },
    missions: [
      {
        id: "solid",
        title: "Solid",
        task: "Switch the viewport to Solid, the grey clay preview that checks shape.",
        hint: "Click Solid at the top of the viewport, or press Z to step through the modes.",
        target: '.studio-shade[data-shading="solid"]',
        done: (p) => p.shading === "solid",
      },
      {
        id: "material",
        title: "Material",
        task: "Now Material: real-time finishes lit by the studio HDRI.",
        hint: "Click Material. This is the mode to choose finishes in; it never goes noisy.",
        target: '.studio-shade[data-shading="material"]',
        done: (p) => p.shading === "material",
      },
      {
        id: "rendered",
        title: "Rendered",
        task: "Finally Rendered. It path-traces the scene like Blender's Cycles.",
        hint: "Click Rendered. The scene starts grainy and cleans up with every sample (the counter at the top left).",
        target: '.studio-shade[data-shading="rendered"]',
        done: (p) => p.shading === "rendered",
      },
      {
        id: "samples",
        title: "Fewer samples",
        task: "Open the Render tab and drag Viewport samples down to 64 or less. Fewer samples finish sooner, grainier.",
        hint: "The Render tab is the camera-body icon in the strip beside the properties. Drag the first slider all the way to the left.",
        target: tabTarget("render"),
        done: (p) => p.tab === "render" && p.render.samples <= 64,
      },
      {
        id: "clean",
        title: "Let it clean up",
        task: "Stay in Rendered until the counter says done. Watch the grain melt away.",
        hint: "Keep the viewport still. Moving the camera restarts the trace. If you left Rendered, click it again.",
        target: "#studio-samples",
        done: (p) => p.shading === "rendered" && p.samplesDone,
      },
      {
        id: "bounces",
        title: "Light bounces",
        task: "Raise Bounces to 12 or more, so light can reflect between the parts.",
        hint: "Bounces is under Light paths in the Render tab. More bounces: truer reflections and glass, slower traces.",
        target: "#r-bounces",
        done: (p) => p.render.bounces >= 12,
      },
      {
        id: "tone",
        title: "View transform",
        task: "Choose AgX (Blender's default) as the view transform, then think about which one keeps colours true.",
        hint: "It is the dropdown under Color management. Khronos PBR Neutral keeps finish colours true; AgX is the Blender look.",
        target: "#r-tone",
        done: (p) => p.render.toneMapping === "agx",
      },
      {
        id: "exposure",
        title: "Exposure",
        task: "Brighten the image with Exposure at +0.5 EV or more.",
        hint: "Drag the Exposure slider to the right. Each +1 EV doubles the light.",
        target: "#r-exposure",
        done: (p) => p.render.exposure >= 0.5,
      },
      {
        id: "f12",
        title: "Render an image",
        task: "Press F12, or click Render, to open the still-image render. Close it again afterwards.",
        hint: "Render is the last button in the header. The dialog sets the size and sample count of the final PNG.",
        target: '.studio-render-btn[data-action="render"]',
        done: (p) => p.dialogs.render,
      },
    ],
    speed: {
      title: "Look-dev dash",
      intro: "Five quick settings, called out one at a time.",
      par: 30,
      pool: ["solid", "material", "rendered", "agx", "neutral", "bounces", "exposure"],
      count: 5,
      round: (key) => ROUNDS_RENDER[key],
    },
  },
  {
    id: "academy-camera",
    title: "Camera and lenses",
    blurb: "Focal length, depth of field and focus.",
    icon: "◉",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select", camera: { focalLength: 65, dof: false, fStop: 2.8 } },
    missions: [
      {
        id: "tab",
        title: "Open the Camera tab",
        task: "Open the Camera tab in the properties strip.",
        hint: "It is the video-camera icon, third from the top.",
        target: tabTarget("camera"),
        done: (p) => p.tab === "camera",
      },
      {
        id: "tele",
        title: "Zoom the lens",
        task: "Set the focal length to 85 mm (a classic product lens).",
        hint: "Click the 85 mm chip, or drag the Focal length slider to 85.",
        target: "#c-focal, [data-focal]",
        done: (p) => near(p.camera.focalLength, 85, 1),
      },
      {
        id: "wide",
        title: "Go wide",
        task: "Now a wide lens: 35 mm or less. Notice how the shape stretches near the edges.",
        hint: "The 35 mm chip, or drag the slider to the left.",
        target: "#c-focal, [data-focal]",
        done: (p) => p.camera.focalLength <= 35,
      },
      {
        id: "dof",
        title: "Depth of field on",
        task: "Turn on Depth of field. It shows in Rendered mode.",
        hint: "Tick the box under Depth of field, then switch to Rendered to see the blur.",
        target: "#c-dof",
        done: (p) => p.camera.dof,
      },
      {
        id: "fstop",
        title: "Open the aperture",
        task: "Lower the F-stop to 2.0 or less for a shallow focus.",
        hint: "A small f-number means a wide aperture and a blurrier background.",
        target: "#c-fstop",
        done: (p) => p.camera.dof && p.camera.fStop <= 2,
      },
      {
        id: "focus",
        title: "Focus on a part",
        task: "Double-click a product in the viewport. The focus follows the point the view orbits.",
        hint: "Click a product to select it first, then double-click it to frame and focus on it.",
        target: "#studio-viewport",
        setup: (p) => ({ onSelected: p.targetOnSelected }),
        done: (p, b) => Boolean(sel(p)) && p.targetOnSelected && !b.onSelected,
      },
    ],
    speed: {
      title: "Lens match",
      intro: "Dial in each focal length, within 3 mm, as fast as you can.",
      par: 18,
      pool: [18, 35, 50, 100, 135, 200],
      count: 3,
      round: (mm) => ({
        label: () => `Set the lens to ${mm} mm`,
        hint: "Use the Focal length slider on the Camera tab. A chip gets close for the common lengths.",
        target: "#c-focal",
        done: (p) => p.tab === "camera" && near(p.camera.focalLength, mm, 3),
      }),
    },
  },
  {
    id: "academy-world",
    title: "World and lighting",
    blurb: "HDRI, strength, rotation, background and floor.",
    icon: "☀",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select", world: { hdri: "photo_studio_01", strength: 1, rotation: 0, background: "hdri", floor: true } },
    missions: [
      {
        id: "tab",
        title: "Open the World tab",
        task: "Open the World tab: the lighting of the whole scene lives here.",
        hint: "The globe icon in the properties strip.",
        target: tabTarget("world"),
        done: (p) => p.tab === "world",
      },
      {
        id: "hdri",
        title: "Change the light",
        task: "Pick a different lighting HDRI. Watch the reflections change on the products.",
        hint: "Click any other thumbnail under Lighting (HDRI). Each one is a real photographed studio.",
        target: ".studio-hdris",
        done: (p) => p.world.hdri !== "photo_studio_01",
      },
      {
        id: "rotate",
        title: "Rotate the lighting",
        task: "Rotate the HDRI at least 45° to move the highlights around the products.",
        hint: "Drag the Rotation slider to the left or right.",
        target: "#w-rotation",
        done: (p) => Math.abs(p.world.rotation) >= 45,
      },
      {
        id: "bright",
        title: "Brighter",
        task: "Raise Strength to 1.6 or more.",
        hint: "Strength scales the HDRI's light and the background together.",
        target: "#w-strength",
        done: (p) => p.world.strength >= 1.6,
      },
      {
        id: "dim",
        title: "Moodier",
        task: "Now drop Strength to 0.6 or below for a dramatic look.",
        hint: "Drag the same slider to the left.",
        target: "#w-strength",
        done: (p) => p.world.strength <= 0.6,
      },
      {
        id: "background",
        title: "Cut it out",
        task: "Set the Background to Transparent, the setting for a PNG cut-out.",
        hint: "The Show dropdown under Background.",
        target: "#w-bg",
        done: (p) => p.world.background === "transparent",
      },
      {
        id: "floor",
        title: "Lose the floor",
        task: "Switch off Floor and contact shadow.",
        hint: "Untick the box under Floor.",
        target: "#w-floor",
        done: (p) => !p.world.floor,
      },
    ],
    speed: {
      title: "Light the shot",
      intro: "Match each lighting brief as fast as you can.",
      par: 22,
      pool: ["warm", "dim", "bright", "spin", "overcast", "warehouse"],
      count: 3,
      round: (key) => ROUNDS_WORLD[key],
    },
  },
  {
    id: "academy-object",
    title: "Move, turn and size",
    blurb: "Orient objects with the tools, and set exact values.",
    icon: "✥",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select" },
    missions: [
      {
        id: "select",
        title: "Pick an object",
        task: "Click a product to select it.",
        hint: "A click in the viewport, or a name in the outliner.",
        target: "#studio-viewport",
        done: (p) => Boolean(sel(p)),
      },
      {
        id: "move-tool",
        title: "Move tool",
        task: "Choose the Move tool (G) and drag an arrow of its gizmo to slide the object.",
        hint: "Press G or click the cross-arrow tool, then drag the red, green or blue arrow. The object must move at least a little.",
        target: '.studio-tool[data-tool="translate"]',
        setup: (p) => ({ position: sel(p)?.position ?? [0, 0, 0], id: sel(p)?.id }),
        done: (p, b) => p.tool === "translate" && Boolean(sel(p)) && sel(p).id === b.id && moved(sel(p).position, b.position, 0.04),
      },
      {
        id: "rotate-tool",
        title: "Rotate tool",
        task: "Press R and drag a ring of the gizmo to turn the object by 15° or more.",
        hint: "Drag along the coloured ring. The Object tab shows the exact angle.",
        target: '.studio-tool[data-tool="rotate"]',
        setup: (p) => ({ rotation: sel(p)?.rotation ?? [0, 0, 0], id: sel(p)?.id }),
        done: (p, b) => p.tool === "rotate" && Boolean(sel(p)) && sel(p).id === b.id && moved(sel(p).rotation, b.rotation, 15),
      },
      {
        id: "scale-tool",
        title: "Scale tool",
        task: "Press S and drag a handle to resize the object by 10% or more.",
        hint: "Drag the centre handle to scale evenly, or a single axis handle to stretch it.",
        target: '.studio-tool[data-tool="scale"]',
        setup: (p) => ({ scale: sel(p)?.scale ?? [1, 1, 1], id: sel(p)?.id }),
        done: (p, b) => p.tool === "scale" && Boolean(sel(p)) && sel(p).id === b.id && moved(sel(p).scale, b.scale, 0.1 * Math.max(0.01, len(b.scale) / 1.73)),
      },
      {
        id: "tab",
        title: "Open the Object tab",
        task: "Open the Object tab (the cube icon) to see the exact numbers.",
        hint: "Switch back to the Select tool first (W) so you don't nudge anything.",
        target: tabTarget("object"),
        done: (p) => p.tab === "object" && Boolean(sel(p)),
      },
      {
        id: "type",
        title: "Type a location",
        task: "Click into Location X and type a value that is 0.5 more than the current one, then press Enter.",
        hint: "1 unit in the scene is 100 mm. The fields apply when you press Enter or leave the box.",
        target: "#o-pos",
        setup: (p) => ({ x: sel(p)?.position[0] ?? 0, id: sel(p)?.id }),
        done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && near(sel(p).position[0], b.x + 0.5, 0.06),
      },
      {
        id: "rename",
        title: "Rename",
        task: "Give the object a new name in the Name field.",
        hint: "Type a name and press Enter. The outliner shows it straight away.",
        target: "#o-name",
        setup: (p) => ({ name: sel(p)?.name, id: sel(p)?.id }),
        done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && sel(p).name !== b.name,
      },
    ],
    speed: {
      title: "Park it",
      intro: "Place the object exactly where each card says, using the Object tab.",
      par: 40,
      pool: ["x+1", "x-1", "z+1", "turn90", "turn-90", "big"],
      count: 3,
      round: (key) => ROUNDS_OBJECT[key],
    },
  },
  {
    id: "academy-material",
    title: "Finishes and materials",
    blurb: "Put a finish on a part and tune its surface.",
    icon: "◍",
    prepare: { shading: "material", view: "home", tab: "product", select: null, tool: "select" },
    missions: [
      {
        id: "select",
        title: "Select a part",
        task: "Click one part of a product (a body, a lid or a straw).",
        hint: "Selecting the whole product finishes every part at once, so click a single part, or pick it in the outliner.",
        target: "#studio-viewport",
        done: (p) => Boolean(sel(p)),
      },
      {
        id: "tab",
        title: "Open the Material tab",
        task: "Open the Material tab (the sphere icon).",
        hint: "Last in the strip beside the properties.",
        target: tabTarget("material"),
        done: (p) => p.tab === "material" && Boolean(sel(p)),
      },
      {
        id: "finish",
        title: "Pick a finish",
        task: "Choose any Core Home finish from the list and see it land on the part.",
        hint: "Pick a material (Ceramic, Glass, S. Steel, Plastic) then click a finish below it.",
        target: "#m-finishes",
        setup: (p) => ({ finish: sel(p)?.finish ?? null, id: sel(p)?.id }),
        done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && Boolean(sel(p).finish) && sel(p).finish !== b.finish,
      },
      {
        id: "glass",
        title: "Make real glass",
        task: "Open the Glass section and pick Clear glass or any glass preset.",
        hint: "Then switch to Rendered to see true refraction through the walls.",
        target: "[data-preset]",
        done: (p) => Boolean(sel(p)?.preset),
      },
      {
        id: "roughness",
        title: "Tune the surface",
        task: "Drag the Roughness slider under Surface to change how sharp the reflections are.",
        hint: "Low roughness is a mirror, high roughness is matte. Open Surface if it is collapsed.",
        target: "#s-roughness",
        setup: (p) => ({ roughness: sel(p)?.roughness, id: sel(p)?.id }),
        done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && sel(p).overrides?.roughness !== undefined && Math.abs((sel(p).roughness ?? 0) - (b.roughness ?? 0)) > 0.1,
      },
      {
        id: "rendered",
        title: "See it for real",
        task: "Switch to Rendered to judge the finish the way it will look in a render.",
        hint: "Rendered is in the header, or press Z.",
        target: '.studio-shade[data-shading="rendered"]',
        done: (p) => p.shading === "rendered",
      },
    ],
    speed: {
      title: "Finish match",
      intro: "Tune the selected part to match each brief using the Surface sliders.",
      par: 40,
      pool: ["mirror", "matte", "glassy", "metal"],
      count: 3,
      round: (key) => ROUNDS_MATERIAL[key],
    },
  },
  {
    id: "academy-report",
    title: "Snapshots and render reports",
    blurb: "Frame a view, snapshot it, and start a render request.",
    icon: "▣",
    prepare: { shading: "material", view: "front", tab: "product", select: null, tool: "select" },
    missions: [
      {
        id: "material",
        title: "Pick a material",
        task: "Click a material tab (Ceramic, Glass, S. Steel or Plastic) to bring that product forward.",
        hint: "The pill of tabs at the top of the viewport.",
        target: "#material-row",
        setup: (p) => ({ n: p.events.materialTab }),
        done: (p, b) => p.events.materialTab > b.n,
      },
      {
        id: "finish",
        title: "Choose a finish",
        task: "Scroll the finish wheel, or click a swatch, to put a finish on it.",
        hint: "The arc of swatches on the right. The ↑ and ↓ buttons or arrow keys also work.",
        target: "#wheel-viewport",
        setup: (p) => ({ n: p.events.wheel }),
        done: (p, b) => p.events.wheel > b.n,
      },
      {
        id: "logo",
        title: "Add a logo application",
        task: "Click one of the logo applications on the shelf at the bottom (Silkscreen, Laser Etch…).",
        hint: "Each one shows the logo applied the way it would really be made.",
        target: "#carousel-track",
        setup: (p) => ({ n: p.events.graphic }),
        done: (p, b) => p.events.graphic > b.n,
      },
      {
        id: "angle",
        title: "Frame the angle",
        task: "Frame the three-quarter view that ID should see: press 0 or use View ▸ Three-quarter.",
        hint: "A snapshot records exactly the view you framed, labelled with its angle.",
        target: ".studio-menu-btn",
        setup: (p) => ({ view: viewName(p) }),
        done: (p) => viewName(p) === "home",
      },
      {
        id: "snapshot",
        title: "Take the snapshot",
        task: "Click Snapshot (or press P) to capture the view for a render request.",
        hint: "It opens a small dialog to add the shot to a request item or download it. Cancel is fine for practice.",
        target: "#snapshot-to-request",
        setup: (p) => ({ n: p.events.snapshot }),
        done: (p, b) => p.events.snapshot > b.n || p.dialogs.snapshot,
      },
    ],
    finale: {
      id: "request",
      title: "Start the render request",
      task: "Press Create render request in the Finish tab. Practice mode opens a private [Training] draft, so nothing is sent to ID.",
      hint: "The Finish tab is the first one in the strip. The request opens with this look already filled in.",
      target: "#create-render-request",
      setup: (p) => ({ n: p.events.request }),
      done: (p, b) => p.events.request > b.n,
    },
    speed: {
      title: "Shot list",
      intro: "Rebuild the shot list for a render request. Each step is called out.",
      par: 30,
      pool: ["material", "finish", "home", "top", "snapshot"],
      count: 5,
      ordered: true,
      round: (key) => ROUNDS_REPORT[key],
    },
  },
];

const ROUNDS_RENDER = {
  solid: { label: () => "Switch to Solid", hint: "Click Solid, or press Z.", target: '.studio-shade[data-shading="solid"]', done: (p) => p.shading === "solid" },
  material: { label: () => "Switch to Material", hint: "Click Material, or press Z.", target: '.studio-shade[data-shading="material"]', done: (p) => p.shading === "material" },
  rendered: { label: () => "Switch to Rendered", hint: "Click Rendered, or press Z.", target: '.studio-shade[data-shading="rendered"]', done: (p) => p.shading === "rendered" },
  agx: { label: () => "View transform: AgX", hint: "Render tab ▸ Color management.", target: "#r-tone", done: (p) => p.render.toneMapping === "agx" },
  neutral: { label: () => "View transform: Khronos PBR Neutral", hint: "Render tab ▸ Color management.", target: "#r-tone", done: (p) => p.render.toneMapping === "neutral" },
  bounces: { label: () => "Bounces: 4 or fewer", hint: "Render tab ▸ Light paths.", target: "#r-bounces", done: (p) => p.tab === "render" && p.render.bounces <= 4 },
  exposure: { label: () => "Exposure: -0.5 EV or lower", hint: "Render tab ▸ Color management.", target: "#r-exposure", done: (p) => p.tab === "render" && p.render.exposure <= -0.5 },
};

const ROUNDS_WORLD = {
  warm: { label: () => "Use the Warm studio lighting", hint: "World tab ▸ Lighting (HDRI).", target: ".studio-hdris", done: (p) => p.world.hdri === "brown_photostudio_02" },
  overcast: { label: () => "Use the Overcast lighting", hint: "World tab ▸ Lighting (HDRI).", target: ".studio-hdris", done: (p) => p.world.hdri === "kloppenheim_06" },
  warehouse: { label: () => "Use the Warehouse lighting", hint: "World tab ▸ Lighting (HDRI).", target: ".studio-hdris", done: (p) => p.world.hdri === "empty_warehouse_01" },
  dim: { label: () => "Strength between 0.3 and 0.5", hint: "World tab ▸ Strength slider.", target: "#w-strength", done: (p) => p.world.strength >= 0.3 && p.world.strength <= 0.5 },
  bright: { label: () => "Strength between 2.0 and 2.5", hint: "World tab ▸ Strength slider.", target: "#w-strength", done: (p) => p.world.strength >= 2 && p.world.strength <= 2.5 },
  spin: { label: () => "Rotation between 80° and 100°", hint: "World tab ▸ Rotation slider.", target: "#w-rotation", done: (p) => p.world.rotation >= 80 && p.world.rotation <= 100 },
};

const ROUNDS_OBJECT = {
  "x+1": { label: () => "Move the object 1 unit along X", hint: "Object tab ▸ Location X: type the current value plus 1.", target: "#o-pos", setup: (p) => ({ id: sel(p)?.id, v: sel(p)?.position[0] ?? 0 }), done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && near(sel(p).position[0], b.v + 1, 0.06) },
  "x-1": { label: () => "Move the object 1 unit back along X", hint: "Object tab ▸ Location X: type the current value minus 1.", target: "#o-pos", setup: (p) => ({ id: sel(p)?.id, v: sel(p)?.position[0] ?? 0 }), done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && near(sel(p).position[0], b.v - 1, 0.06) },
  "z+1": { label: () => "Move the object 1 unit along Z", hint: "Object tab ▸ Location Z: type the current value plus 1.", target: "#o-pos", setup: (p) => ({ id: sel(p)?.id, v: sel(p)?.position[2] ?? 0 }), done: (p, b) => Boolean(sel(p)) && sel(p).id === b.id && near(sel(p).position[2], b.v + 1, 0.06) },
  turn90: { label: () => "Turn the object to 90° about Y", hint: "Object tab ▸ Rotation Y.", target: "#o-rot", done: (p) => Boolean(sel(p)) && near(sel(p).rotation[1], 90, 2) },
  "turn-90": { label: () => "Turn the object to -90° about Y", hint: "Object tab ▸ Rotation Y.", target: "#o-rot", done: (p) => Boolean(sel(p)) && near(sel(p).rotation[1], -90, 2) },
  big: { label: () => "Scale the object to 1.5 on every axis", hint: "Object tab ▸ Scale X, Y and Z.", target: "#o-scale", done: (p) => Boolean(sel(p)) && sel(p).scale.every((v) => near(v, 1.5, 0.05)) },
};

const ROUNDS_MATERIAL = {
  mirror: { label: () => "A mirror: metalness 0.9+ and roughness 0.15 or less", hint: "Material tab ▸ Surface sliders on the selected part.", target: "#s-metalness", done: (p) => Boolean(sel(p)) && (sel(p).metalness ?? 0) >= 0.9 && (sel(p).roughness ?? 1) <= 0.15 },
  matte: { label: () => "Fully matte: roughness 0.9 or more", hint: "Material tab ▸ Surface ▸ Roughness.", target: "#s-roughness", done: (p) => Boolean(sel(p)) && (sel(p).roughness ?? 0) >= 0.9 },
  glassy: { label: () => "See-through: transmission 0.8 or more", hint: "Material tab ▸ Surface ▸ Transmission.", target: "#s-transmission", done: (p) => Boolean(sel(p)) && (sel(p).transmission ?? 0) >= 0.8 },
  metal: { label: () => "Raw metal: metalness 1 and roughness between 0.3 and 0.5", hint: "Material tab ▸ Surface sliders.", target: "#s-metalness", done: (p) => Boolean(sel(p)) && (sel(p).metalness ?? 0) >= 0.98 && (sel(p).roughness ?? 0) >= 0.3 && (sel(p).roughness ?? 0) <= 0.5 },
};

const ROUNDS_REPORT = {
  material: { label: () => "Bring a different material forward", hint: "Click a material tab at the top of the viewport.", target: "#material-row", setup: (p) => ({ n: p.events.materialTab }), done: (p, b) => p.events.materialTab > b.n },
  finish: { label: () => "Pick a finish on the wheel", hint: "Scroll the wheel or click a swatch.", target: "#wheel-viewport", setup: (p) => ({ n: p.events.wheel }), done: (p, b) => p.events.wheel > b.n },
  home: { label: () => "Frame the three-quarter view", hint: "Press 0.", target: ".studio-menu-btn", done: (p) => viewName(p) === "home" },
  top: { label: () => "Frame the top view", hint: "Press 7.", target: ".studio-gizmo, #studio-viewport", done: (p) => viewName(p) === "top" },
  snapshot: { label: () => "Take a snapshot", hint: "Click Snapshot, or press P.", target: "#snapshot-to-request", setup: (p) => ({ n: p.events.snapshot }), done: (p, b) => p.events.snapshot > b.n || p.dialogs.snapshot },
};

function pickN(list, n, rand = Math.random) {
  const pool = [...list];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
}

/**
 * Rounds for a lesson's speed round, in the order they will be called out. Rounds the Studio already satisfies
 * (given the probe `p`) are left out, so the clock never starts with a task that is already done.
 */
export function speedRounds(lesson, rand = Math.random, p = null) {
  const { pool, count, ordered, round } = lesson.speed;
  const keys = ordered ? [...pool] : pickN(pool, pool.length, rand);
  const rounds = keys.map((key) => round(key));
  const open = p ? rounds.filter((r) => !r.done(p, r.setup ? { ...p, ...r.setup(p) } : p)) : rounds;
  return open.slice(0, count);
}

export const lessonById = (id) => LESSONS.find((l) => l.id === id) ?? null;

/** XP for finishing a mission: more for later ones, so a whole lesson is worth about 100. */
export const missionXp = (lesson) => Math.max(5, Math.round(70 / lesson.missions.length / 5) * 5);

/** Stars for a speed round: 3 at the par time or faster, 2 up to 1.6× par, 1 for finishing. Hints cost a star above 1. */
export function starsFor(seconds, par, hints = 0) {
  const base = seconds <= par ? 3 : seconds <= par * 1.6 ? 2 : 1;
  return Math.max(1, base - Math.min(hints, 2) * (base > 1 ? 1 : 0));
}

export const RANKS = [
  { name: "Newcomer", xp: 0 },
  { name: "Operator", xp: 100 },
  { name: "Technician", xp: 250 },
  { name: "Studio pro", xp: 450 },
];

export function rankFor(xp) {
  let rank = RANKS[0];
  for (const r of RANKS) if (xp >= r.xp) rank = r;
  const next = RANKS[RANKS.indexOf(rank) + 1] ?? null;
  return { rank, next, toNext: next ? next.xp - xp : 0 };
}

/** Total XP: every finished mission, plus 10 per star in each lesson's speed round. */
export function totalXp(progress, lessons = LESSONS) {
  return lessons.reduce((sum, lesson) => {
    const p = progress.lessons?.[lesson.id];
    if (!p) return sum;
    return sum + (p.missions ?? 0) * missionXp(lesson) + (p.stars ?? 0) * 10;
  }, 0);
}

/** "m:ss" for a time in seconds. */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
