# Chapter 14 — Matching SOLIDWORKS Visualize, and the Finish Library source folder

[← 13 — 3D preview pipeline](13-3d-preview-pipeline.md) · [Project book](README.md)

**Plain language summary:** The ID and IT teams render products in **SOLIDWORKS Visualize**. We want the configurator's 3D preview to look as close to those renders as possible, and to pull in the team's **Finish Library** folder of models, appearances and textures. The preview can get very close if it uses the *same* four ingredients Visualize uses: the same model, the same lighting, the same camera and the same material values. This chapter lists what to export from Visualize, how the source folder is organised and scanned, and the stages that follow.

**Status:** Stage A (organise and inventory) is in progress. Nothing here changes the live configurator yet.

---

## Why the preview does not match Visualize today

**For: Everyone**

| Ingredient | Visualize (what the team sees) | Configurator today | Fix |
|------------|-------------------------------|--------------------|-----|
| **Shape** | The real SOLIDWORKS part | Profiles traced from Figma images, spun into a cylinder ([`product-profiles.js`](../public/js/product-profiles.js)) | Load a **GLB** exported from the same part |
| **Lighting** | The project's HDRI environment, rotation and brightness | A generic built-in studio (`RoomEnvironment`) at 0.85 intensity | Load the **same HDRI** file and settings |
| **Camera** | Focal length, position and target saved in the project | Fixed 32° field of view, auto-framed | Use the project's **camera** values |
| **Materials** | Visualize appearances (Paint, Metallic, Glass, Plastic, Multi-layer, AxF scans…) with their texture maps | Rules from finish names + colours sampled from factory photos ([`finish-render-spec.js`](../public/js/finish-render-spec.js)) | Map each appearance's values and maps onto the web material |
| **Image pipeline** | Path-traced, the project's exposure and tone mapping | Real-time, ACES tone mapping at exposure 1.0 | Calibrate exposure / tone mapping against a reference render |

The first three are the biggest wins and are mostly file hand-offs, not new code.

### What "as close as possible" means

Visualize **path-traces** (it simulates light bouncing for seconds or minutes per image). The configurator renders **in real time** in a browser (60 frames a second). With the same model, HDRI, camera and material values, a real-time render looks very close at a glance for paint, powder coat, gloss, matte, metal and glaze. Where the two will still differ:

- **Glass and clear plastic:** refraction through thick walls, caustics and inner reflections are approximated.
- **Soft contact shadows and light bouncing between parts** are simpler in real time.
- **Multi-layer car-paint and AxF scans** have no exact web equivalent; we approximate with clearcoat, flakes and the scan's texture maps.

For pixel-level matches there are two options, both later stages:

1. **Show the Visualize render itself** when one exists for that product + finish (the catalog already has a `renderUrl` per finish).
2. **"Render HD still"** in the browser with a path tracer (`three-gpu-pathtracer`, already on the [INSTRUCTIONS](../INSTRUCTIONS.md) list), using the same scene.

---

## What to ask the Visualize team for

**For: ID, IT — one product first (the ceramic mug), then the rest**

Start with **one hero product** so we can calibrate before the whole library moves.

| # | Item | How | Why |
|---|------|-----|-----|
| 1 | **GLB of the product** | In Visualize, export the model as glTF / GLB (File › Export; if your version does not offer it, export from SOLIDWORKS to STEP or OBJ and we convert) | Real shape and UVs instead of the traced profile |
| 2 | **Part names** | Name the parts `Body`, `Handle`, `Lid`, `Logo`, `Straw`, `Liner` before exporting | Finishes go onto named parts ([11 — primer](11-3d-materials-primer.md), zone map in [13](13-3d-preview-pipeline.md)) |
| 3 | **HDRI environment** | The `.hdr` / `.exr` file the project uses + its rotation and brightness values | Same reflections and light direction |
| 4 | **Camera** | Focal length (mm), sensor / field of view, position, target; or the saved camera file | Same framing and perspective |
| 5 | **Exposure / tone mapping** | The camera's exposure and tone-mapping settings | Same brightness and contrast |
| 6 | **Appearances** | For each finish: appearance type, colour, roughness, metallic, clearcoat / IOR, and any texture maps (colour, roughness, normal, bump). The `.svap` files too | Material values instead of guessed rules |
| 7 | **Reference renders** | A PNG from Visualize at that camera for 3–5 finishes (one gloss, one matte, one metallic, one glass, one patterned) | Side-by-side QA on [`/render-qa.html`](../public/render-qa.html) |
| 8 | **Units** | Millimetres, Y-up | So sizes match [`product-profiles.js`](../public/js/product-profiles.js) |

Name files after the catalog finish they belong to (`Matte Glaze.svap`, `Matte Glaze_roughness.png`, `High Gloss.png`). The inventory below matches files to finishes by name.

### Visualize appearance → web material (starting map)

| Visualize appearance type | Web material (Three.js `MeshPhysicalMaterial`) |
|---------------------------|-----------------------------------------------|
| Generic / Plastic | `color`, `roughness`, `metalness: 0`, optional `clearcoat` |
| Paint (incl. powder coat) | `color`, `roughness`, `clearcoat` + `clearcoatRoughness` for gloss coats |
| Metallic | `metalness: 1`, `color`, `roughness`; brushed = anisotropy / roughness map |
| Multi-layer (car paint) | base colour + flake normal map + `clearcoat` (already used for metallic paints) |
| Glass | `transmission`, `ior`, `thickness`, `attenuationColor` for tint |
| Thin film | `iridescence`, `iridescenceIOR`, `iridescenceThicknessRange` |
| Emissive | `emissive`, `emissiveIntensity` |
| AxF scan | its exported colour / normal / roughness maps |

The finish rules in [`finish-render-spec.js`](../public/js/finish-render-spec.js) already produce these fields, so appearance values become **overrides** ([`finish-render-overrides.json`](../public/data/finish-render-overrides.json)) without a rewrite.

---

## The Finish Library source folder

**For: WD, ID, IT**

### Where it lives

Large source files (SOLIDWORKS parts, Visualize projects, HDRIs, 4K textures) **do not go in git**: the repo has to stay small enough to clone and deploy. The split:

| Kind | Home |
|------|------|
| Original source folder (CAD, `.svpj`, `.svap`, raw textures) | Shared drive (SharePoint / OneDrive), as today |
| Local working copy for scanning | `finish-library-source/` at the repo root (**git-ignored**) |
| Web-ready files the app loads (GLB, HDRI, compressed textures) | **R2** bucket, under `library/<material>/…` (Stage B) |
| The manifest of what exists | `data/library-inventory.json` (committed, small) |

### Recommended folder layout

The scanner works on any layout, but this one matches the catalog and makes everything easy to find:

```
Finish Library/
  Ceramic/
    Models/        Mug.SLDPRT, Mug.glb
    Appearances/   Matte Glaze.svap, …
    Textures/      Matte Glaze_basecolor.png, Matte Glaze_roughness.png, …
    Renders/       Matte Glaze.png (Visualize reference renders)
  Glass/  …
  Stainless Steel/  …
  Plastic/  …
  Lighting/        studio.hdr, studio.svenv
  Visualize/       Mug Studio.svpj, cameras, packaged projects
```

Material is read from the deepest folder name that names one (Ceramic, Glass, Stainless Steel / S. Steel / SS, Plastic / Tritan / Acrylic), then from the file name.

### Step 1 — inventory (read-only)

```bash
# copy (or sync) the folder into the repo root, then:
npm run library:inventory

# or point at it wherever it is:
npm run library:inventory -- "/Users/you/OneDrive - Core Home/Finish Library"
```

[`scripts/inventory-library.mjs`](../scripts/inventory-library.mjs) never moves, renames or uploads anything. It prints a summary and writes `data/library-inventory.json`:

- every file sorted into a type — SOLIDWORKS CAD, SOLIDWORKS appearances, Visualize, material scans, web 3D models, HDRI lighting, texture maps (with the channel: base colour, roughness, normal…), renders and photos, documents, spreadsheets;
- the material each file belongs to (or `unsorted`);
- the catalog finish it matches, by exact name;
- **coverage:** how many of each material's catalog finishes have at least one file, and which are missing;
- appearance files whose names do not match any finish (to rename or add to the catalog).

Matching rules live in [`scripts/lib/library-inventory.mjs`](../scripts/lib/library-inventory.mjs) and are unit-tested in [`test/library-inventory.test.mjs`](../test/library-inventory.test.mjs). A render named exactly like a finish ("High Gloss.png", "Semi-Matte Metallic.png") stays a render, not a texture map.

---

## Stages

| Stage | What | Status |
|-------|------|--------|
| **A — Organise** | Inventory script, folder convention, this chapter, Visualize export checklist | In progress |
| **B — Connect** | Upload web-ready files to R2 (`library/<material>/…`); record them per finish (new `finish_assets` table or catalog fields); convert `.svap` values to overrides | Next — needs the real folder |
| **C — Match the studio** | Vendor `GLTFLoader` + `HDRLoader` / `EXRLoader`; load the team's HDRI, camera and tone mapping into [`product-stage-3d.js`](../public/js/product-stage-3d.js); swap the traced mug for its GLB ([13 — Stage 2](13-3d-preview-pipeline.md)) | After B for one product |
| **D — Calibrate** | Visualize reference render beside the web render on `/render-qa.html`; tune exposure and per-finish overrides until they match | With C |
| **E — Roll out** | Remaining products and materials; optional path-traced "HD still" | After D signs off |

---

## Related chapters

- [11 — 3D and materials primer](11-3d-materials-primer.md): meshes, zones, PBR
- [13 — 3D preview pipeline](13-3d-preview-pipeline.md): how finishes become materials today; GLB stages
- [12 — Database and multi-material](12-database-multi-material.md): where per-finish asset rows will live

[← 13 — 3D preview pipeline](13-3d-preview-pipeline.md) · [Project book](README.md)
