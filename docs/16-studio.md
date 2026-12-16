# Chapter 16 — Studio

[← 15 — Render request v2](15-render-request-v2.md) · [Project book](README.md)

**Plain language summary:** The Studio (`/studio/`) is the Finish Library's render view set up like Blender. Anyone signed in can open a product model (GLB, glTF and other 3D formats), put any Core Home finish on any part of it, light it with a real photo-studio HDRI and render it with a path tracer, so finishes look as close to the real product as a browser allows. Models can be saved to a shared library so the team can open them with their finishes, lighting and camera.

---

## Where it fits

The Studio is the Finish Library's **main interface** (home page, and where you land after signing in). The old configurator was folded into it in December 2026; `/configurator/…` links redirect here with their parameters.

| Page | For |
|------|-----|
| **Studio** (`/studio/`) | Working with products: the four hero products in their looks, the finish wheel, Body / Logo, graphic applications, finish details, 3D / 2D, snapshots for render requests, Add to Folder, Create render request, plus model import, real glass, path-traced renders and the model library. |
| Library (`/library.html`) | The finish catalog, set up like the old Standards page: material → type → finish, every detail. **View in the Studio** opens a finish on its product. |

## Looks: the configurator's controls, in the Studio

[`public/js/studio/studio-look.js`](../public/js/studio/studio-look.js). A *look* is a hero product's material, body finish, logo finish and graphic application. Each of the four products in the scene keeps its own look, so switching away and back finds it as it was.

| Control | Where | What it does |
|---------|-------|--------------|
| Editing chip | Top of the viewport | Names what the wheel, the tabs and the Finish panel change right now, e.g. **Editing Lid · 24 oz cold cup tumbler**. The Finish panel's title says the same. |
| Material tabs | Under the chip | Ceramic, Glass, S. Steel, Plastic: brings that product forward (selects and frames it) and loads its finishes. Clicking a product in the viewport or outliner does the same. While a part is edited on its own, the tabs change that part's material instead (it takes the material's default finish). |
| Body / Logo | Under the tabs | Which part the wheel finishes. Logo is available once a graphic application is picked; **Reset logo** puts the application's own ink back. While a part is edited on its own, Body shows the part's name and Logo is off. |
| Finish wheel | Right edge of the viewport | Scroll, drag or click a swatch; ↑ / ↓ buttons or arrow keys. The tab on its edge slides it off screen and back (tap it, or swipe it right / left); the choice is remembered, and phones start with it tucked away. |
| Graphic application shelf | Bottom of the viewport | The product in the current finish wearing each application (or **No logo**). |
| 3D / 2D | Bottom left | 2D shows the front / back shells (the same 2D pipeline as before, [13](13-3d-preview-pipeline.md)). |
| Finish tab | Properties, first tab | Finish details (durability, cost, process, price band, steps, matte / glossy, printing limits, microwave / dishwasher, adhesion, notes), **Find a finish** (search, sort, colour, style, process: these narrow the wheel), **Create render request**, **Add to folder**. |
| Snapshot | Header (or `P`) | Takes the view exactly as you framed it with the camera, in any shading mode, labelled with its angle around the product's front and its finishes, and adds it to an item of a render request you can edit (or a new item from the look), or downloads it. Opened from the request form (`?request=&item=`), it goes straight to that item. |
| Finish wheel and shelf | View menu | Hide the whole look HUD for a clean Blender-style viewport. |

**The selection is the edit target.** Click a part in the viewport or the outliner and the wheel, the material tabs and the Finish panel change that part:

| Selected | What the controls edit |
|----------|------------------------|
| A hero product (the whole object) | Its look, on the zone already chosen (Body or Logo) |
| Its **Body** (or handle) | Its look, Body zone |
| Its **Logo** | Its look, Logo zone (once a graphic application is picked) |
| Any other part (Lid, Straw, Liner) | That part on its own: the wheel puts a finish on it, the tabs change its material. It can't take a logo, so Logo is off and the graphic shelf says logos go on the Body |
| An imported model, or one of its parts | The same, on every surface inside it (the chip says how many) |
| Nothing | Back to the last hero product's look |

Parts finished on their own show their finish in the outliner and go with a snapshot (`parts` in its details).

URL parameters: `?material=&finish=` (slug or id) opens a product in a finish; `?body=&logo=&graphic=` (ids) opens a full look, as the request form does; `?view=2d`; `?request=&item=&item_name=` targets snapshots; `?model=<id>` opens a library model instead.

## Layout (Blender's, in the app's colours)

| Area | What it does |
|------|--------------|
| **Header** | File (Open, Open from library, Save to library, Export GLB, Render image, Save viewport as PNG, New scene), Add (Core Home hero products, model file), View (frame, front / back / side / top views, overlays). Tools: Select, Move, Rotate, Scale. Viewport shading: **Solid**, **Material**, **Rendered**. |
| **Viewport** | Blurred studio backdrop (grey gradient in Solid mode), floor grid with red X / green Y axes, axis gizmo (click an axis to look down it), orange selection outline. Drag to orbit, right-drag to pan, scroll to zoom, click to select, double-click to frame. Drop model files (or a whole glTF folder) or an `.hdr` / `.exr` anywhere on it. |
| **Outliner** | Scene Collection → models → their parts, with show / hide and the finish each part wears. Filter box. |
| **Properties** | **Render** (samples, light bounces, view transform, exposure), **Camera** (focal length in mm, depth of field), **World** (HDRI, strength, rotation, background, floor), **Object** (name, transform, size in mm, file units and up axis), **Material** (Core Home finish browser, mapping, surface values). |
| **Status bar** | Mouse hints, messages, scene statistics (objects, vertices, triangles). |

Keyboard: `Home` frame all · `F` frame selected · `1` / `3` / `7` front / right / top (`Ctrl` for the opposite side) · `0` three-quarter · `Z` next shading mode · `G` / `R` / `S` move / rotate / scale · `W` or `Esc` select · `X` or `Delete` delete · `H` hide · `Alt H` show all · `Ctrl O` open · `Ctrl S` save · `F12` render.

---

## Shading modes

| Mode | Technique | Use it for |
|------|-----------|------------|
| **Solid** | Grey clay (matcap), like Blender's Solid | Checking the shape and that the model imported the right size and way up |
| **Material** | Real-time PBR (`MeshPhysicalMaterial`) lit by the HDRI, soft contact shadow, no added lights | Choosing finishes interactively |
| **Rendered** | GPU path tracing ([three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer)), progressive | Judging finishes as they will really look: true reflections, refraction through glass and clear plastic, soft shadows, light bouncing between parts. Gets cleaner with each sample (counter top left). The same technique as Blender's Cycles and SOLIDWORKS Visualize |

**Render image** (`F12`) path-traces a still at 2048², 3000² (Amazon), 1920 × 1080, 2400 × 3000 or the viewport size, at 128 / 384 / 1024 samples, and offers it as a PNG. With **Background › Transparent** the PNG is a cut-out.

**Colour.** The default view transform is **Khronos PBR Neutral**, built for e-commerce product images: base colours come out as they were specified, not shifted by a filmic curve. AgX (Blender's default) and ACES (the old configurator look) are in the Render tab.

---

**Keeping the GPU safe.** The path tracer draws one tile at a time, and the operating system resets a GPU that stays busy for more than a second or two (the browser then reports `CONTEXT_LOST_WEBGL` and the view goes blank). So tiles are sized by measured GPU time, not by a fixed grid: a fence after each tile records how long it took, the next tile is sized to land near a budget (30 ms in the viewport, 120 ms in a final render), and a new tile is only queued once the last one has finished. Glass with many transmission bounces gets small tiles; matte finishes get big ones. The output size is clamped to the GPU's largest render target. If the context is lost anyway, the Studio rebuilds what lived only on the GPU (room environment, contact shadow, the path tracer's scene) when the browser restores it; a final render in progress stops with a message. The rules are in [`studio-render-budget.js`](../public/js/studio/studio-render-budget.js).

The viewport draws continuously only while something is happening (input, a moving view, path tracing). Left alone it redraws twice a second, and a finished path-traced image is not redrawn at all, so an open Studio tab does not keep the graphics chip busy. Code that changes the scene without input should call `sceneChanged` or `materialsChanged`.

## Opening models

| Format | Notes |
|--------|-------|
| **GLB / glTF 2.0** (preferred) | Draco, Meshopt and KTX2 compression; every KHR material extension three.js reads (transmission, volume, clearcoat, sheen, iridescence, specular, IOR, anisotropy, texture transform). A `.gltf` needs its `.bin` and textures: select them all, or drop the folder. |
| USDZ | Apple / Reality Composer exports |
| FBX | Binary or ASCII |
| OBJ (+ MTL) | Drop the `.mtl` and textures with it |
| STL, PLY | Geometry only; opened Z-up (CAD convention) |

Limit: 95 MB in all (the Worker's request limit), so a model that opens can also be saved. SOLIDWORKS parts and STEP files are not opened in the browser: export GLB (Visualize: File › Export) or STL / OBJ from SOLIDWORKS; see [14 — Visualize parity](14-solidworks-visualize-parity.md).

**Size and orientation.** 1 scene unit = 100 mm, the same as the hero products. The file's units are guessed from its size (housewares are 5–60 cm) and can be changed in **Object › Import › File units**, as can **Up axis**. The model is stood on the floor, centred; a second model is placed beside the first.

---

## Finishes on any part

Select a part (or a whole model to finish every part), open **Material**, pick a catalog material (S. Steel, Ceramic, Glass, Plastic) and click a finish. It becomes exactly the material the finish wheel puts on the hero products ([`public/js/finish-render-spec.js`](../public/js/finish-render-spec.js) → [`public/js/finish-material-3d.js`](../public/js/finish-material-3d.js)): de-lit factory-photo colour maps, ombré gradients, glitter flakes, coats, glass tint and the hand corrections in [`public/data/finish-render-overrides.json`](../public/data/finish-render-overrides.json).

| Setting | Meaning |
|---------|---------|
| **Mapping › Wrap around** | The finish photo / gradient wraps around the product's upright axis, seam at the back, base to lip, like the hero products. Default for finishes with a pattern on imported models, whose own UVs were not made for a finish photo. |
| **Mapping › Model UVs** | Use the model's own UV layout (when ID has unwrapped it for decoration). The built-in hero products always use their own (they already wrap). |
| **Surface** | Base colour (a tint over a photo map), metallic, roughness, IOR, specular, coat, coat roughness, sheen, thin film, transmission, thickness, emission, reflection strength: the Principled BSDF fields, as overrides on top of the finish. |
| **Use model material** | Back to the material that came in the file. |

Code: [`public/js/studio/studio-finishes.js`](../public/js/studio/studio-finishes.js).

---

## Glass

The glass catalog lists decorations and tints (frosted, bubble, ribbed, tinted…) but no plain clear glass, so the Studio has physically based glass of its own (**Material › Glass**): clear (soda-lime, IOR 1.52, a faint green through thick edges and the base, like a real tumbler), crystal (low-iron, IOR 1.54), frosted, smoke, amber and cobalt. Tints come from absorption through the glass, so thick parts look darker than thin walls, as in real glass. The Glass hero cold cup opens in clear glass.

**Rendered** mode traces real refraction through the 3 mm walls and the solid base, reflections, and absorption, so the straw bends where it enters the glass. Material Preview approximates it (screen-space refraction plus dispersion on edges). Glass on imported models works the same, provided the glass part is a closed solid with real wall thickness (a single-sided surface renders as a thin film).

Surface fields for glass: IOR, roughness (frost), thickness (Material Preview only), absorption distance, glass tint and dispersion.

## Lighting (World)

Six CC0 studio HDRIs from Poly Haven ship with the app ([`public/assets/hdri/README.md`](../public/assets/hdri/README.md)): photo studio (default: a neutral grey room with strip lights, so glass and metal read clearly), softbox studio, small studio, warm studio, warehouse, overcast, plus a built-in neutral room. **Upload .hdr / .exr** uses any other one, such as the Visualize project's own HDRI, which is the quickest way to match a Visualize render. Strength and rotation apply to lighting and background together.

Background: the HDRI itself, blurred (default, as in Blender's Material Preview; glass needs something to refract), a grey gradient, a plain colour, or transparent. In **Rendered** mode the floor is a matte surface that fades into the backdrop, so the product sits in a pool of light with a real contact shadow; its colour is in the World tab.

---

## Model library

**File › Save to library** uploads the model's files with its scene (finish per part, mapping and overrides, hidden parts, moved parts, lighting, render settings, lens) and a thumbnail. **File › Open from library** lists everyone's models; opening one restores its finishes and lighting and puts `?model=<id>` in the address, so the link can be shared. Saving again updates it (yours) or saves a copy (someone else's). The person who saved a model, or an Admin, can delete it.

Storage and routes: [Studio models](08-api-reference.md#studio-models) in the API reference. Table `studio_models` ([`migrations/012_studio_models.sql`](../migrations/012_studio_models.sql)); files in R2 under `studio-models/<id>/`. Every file's type is checked by its bytes, paths inside a model cannot leave it, and files are served sandboxed and only to signed-in people.

A new Studio opens with the four Core Home hero products side by side (S. Steel tumbler, ceramic mug, glass cold cup in clear glass, plastic tumbler) in plain finishes; **File › New scene** clears it. The hero products are built into the app, so they are not saved to the library; use **Export GLB** to share one (with its finish baked in as textures) as a file, e.g. for ID to open in Blender or Visualize.

---

## Studio Academy (learn by playing)

**Academy** in the Studio header (or the profile menu, or Settings › Learning center) opens a card at the top left of the viewport. Each lesson is a handful of **missions** you do for real in the Studio: the card names one action, puts an orange ring on the control to use, and moves on by itself when the Studio shows it happened (no "Next" button). **Show a hint** explains how; **Skip** moves on. The card can be dragged by its title bar or minimised.

Every lesson starts from the same bench (its `prepare`: shading, view, tab, lens, lighting) and ends with a timed **speed round**: random tasks from the lesson, no spotlight, against a par time. Within par and without hints earns three stars ("Fluent"); hints cost a star. Missions and stars give XP and a rank (Newcomer, Operator, Technician, Studio pro).

| Lesson | Missions | Speed round |
|--------|----------|-------------|
| Fly the camera | Orbit (drag), pan (right-drag), zoom (scroll), select (click), frame (double-click / F), snap to a view (1 / 3 / 7 / gizmo) | Match the shot: three named views |
| Shading and the renderer | Solid, Material, Rendered, fewer samples, let it clean up, bounces, AgX view transform, exposure, F12 render dialog | Look-dev dash: five settings |
| Camera and lenses | Camera tab, 85 mm, 35 mm or wider, depth of field, f/2 or lower, focus on a part | Lens match: three focal lengths ±3 mm |
| World and lighting | World tab, another HDRI, rotate 45°, brighter, moodier, transparent background, floor off | Light the shot: HDRI, strength or rotation briefs |
| Move, turn and size | Select, Move (G) gizmo, Rotate (R), Scale (S), Object tab, type a location, rename | Park it: exact location, rotation or scale |
| Finishes and materials | Select a part, Material tab, a Core Home finish, glass preset, roughness, Rendered | Finish match: mirror, matte, see-through, raw metal |
| Snapshots and render reports | Material tab, a finish on the wheel, a logo application, three-quarter view, Snapshot | Shot list; then the last step, **Create render request** |

**Practice is safe.** While a lesson runs, the page carries `data-academy`, and **Create render request** adds `training=1`, so it opens a private `[Training]` draft (see the request learning modules); nothing is sent to ID.

Progress is kept in the browser (`studioAcademy:v1`: missions, best time, stars) and sent to `/api/me/learning` as modules `academy-viewport`, `academy-render`, `academy-camera`, `academy-world`, `academy-object`, `academy-material` and `academy-report`, so the Settings learning center shows it on every device. A lesson finished while the page navigates away is sent on the next visit.

`?academy=1` opens the lesson list; `?academy=<lesson id>` starts a lesson.

**Adding a lesson or mission.** Lessons live in [`public/js/studio/studio-academy-model.js`](../public/js/studio/studio-academy-model.js): a mission is a task, a hint, a CSS selector to ring and a `done(probe, base)` rule over a plain snapshot of the Studio (camera, world, render settings, selection, open dialogs and counted clicks; the probe is built in [`public/js/studio/studio-academy.js`](../public/js/studio/studio-academy.js)). Add the lesson id to `LEARNING_MODULES` in [`src/auth.ts`](../src/auth.ts) and a card to Settings. [`test/studio-academy-model.test.mjs`](../test/studio-academy-model.test.mjs) checks that no mission or speed round is already done when its lesson starts.

---

## Code

| File | What |
|------|------|
| [`public/studio/index.html`](../public/studio/index.html), [`public/css/studio.css`](../public/css/studio.css) | Page and layout |
| [`public/js/studio/studio-engine.js`](../public/js/studio/studio-engine.js) | Renderer, shading modes, HDRI world, contact shadow, path tracer, selection outline, views, final render |
| [`public/js/studio/studio-render-budget.js`](../public/js/studio/studio-render-budget.js) | Path-tracing tile sizes from measured GPU time, output size limits, time-left estimate |
| [`public/js/studio/studio-import.js`](../public/js/studio/studio-import.js) | Loaders, multi-file glTF, units and up axis |
| [`public/js/studio/studio-finishes.js`](../public/js/studio/studio-finishes.js) | Catalog finishes on any mesh, wrap-around UVs, surface overrides, saved part state |
| [`public/js/studio/studio-app.js`](../public/js/studio/studio-app.js) | Header, outliner, properties, library, shortcuts |
| [`public/js/studio/studio-academy.js`](../public/js/studio/studio-academy.js), [`public/js/studio/studio-academy-model.js`](../public/js/studio/studio-academy-model.js) | Studio Academy: the lesson card and the lessons and rules |
| [`src/models.ts`](../src/models.ts), [`src/model-files.ts`](../src/model-files.ts) | Model library API and upload rules; tests in [`test/model-routes.test.ts`](../test/model-routes.test.ts) and [`test/model-files.test.ts`](../test/model-files.test.ts) |

Vendored libraries (no build step, loaded through the page's import map): Three.js r180 loaders, decoders (Draco, Basis/KTX2, Meshopt), exporters and post-processing in `public/vendor/three-0.180.0/`; `public/vendor/three-gpu-pathtracer-0.0.24/` and `public/vendor/three-mesh-bvh-0.9.1/` (MIT).

---

## Limits and next steps

- **Path tracing needs a real GPU.** On a laptop's integrated graphics, Rendered mode is usable but slow; a final 3000² image at 1024 samples can take minutes. There is no denoiser yet, so low sample counts look grainy.
- **Imported meshes keep their own normal / AO maps only with Model material**: a catalog finish replaces the whole material.
- **Wrap around** suits round drinkware. Boxes and odd shapes may want Model UVs.
- **Next:** a mesh → zone map per saved model (`body`, `logo`, …) so an uploaded model can take a material's place in the look (finish wheel, logo badge) instead of the code-built hero product ([13](13-3d-preview-pipeline.md) Stage 3); a denoiser for Rendered mode; STEP import (OpenCascade in WebAssembly) if ID needs it.
