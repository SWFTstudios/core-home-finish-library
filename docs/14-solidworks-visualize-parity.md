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
| **Lighting** | The project's HDRI environment, rotation and brightness | A CC0 photo-studio HDRI (`photo_studio_01`, Dec 2026; previously a generic built-in room) | Load the **same HDRI** file and settings |
| **Camera** | Focal length, position and target saved in the project | Fixed 32° field of view, auto-framed | Use the project's **camera** values |
| **Materials** | Visualize appearances (Paint, Metallic, Glass, Plastic, Multi-layer, AxF scans…) with their texture maps | Rules from finish names + colours sampled from factory photos ([`finish-render-spec.js`](../public/js/finish-render-spec.js)) | Map each appearance's values and maps onto the web material |
| **Image pipeline** | Path-traced, the project's exposure and tone mapping | Real-time with an optional path-traced **Realistic** mode; Khronos PBR Neutral tone mapping at exposure 1.0 | Calibrate exposure / tone mapping against a reference render |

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

The factory dump (about 3.9 GB, 127 files, single files up to ~813 MB) holds factory sheets, client briefs and process videos. It **never goes in git**: this repository is public and GitHub rejects files over 100 MB.

| Kind | Home |
|------|------|
| The dump, as received | Private R2 bucket **`core-home-finish-source`**, prefix `Finish_Library/` (mirrors the folder on WD's Mac) |
| Reorganised copy (see below) | Same bucket, prefix `Finish_Library/v2/` |
| The manifest of what exists | `data/private/library-inventory.json` (**git-ignored**); share it by uploading to the bucket as `Finish_Library/_inventory.json` |
| Sheets the importer reads | `docs/factory/*` (git-ignored), downloaded from the bucket |
| Web-ready files the app loads (GLB, HDRI, compressed textures, finish photos) | Public bucket `core-home-finish-photos`, only after review |

**Uploading:** `wrangler r2 object put` handles one file at a time and only up to roughly 300 MB, so the process videos need a multipart client. Use `rclone copy` (or the AWS CLI) with an R2 S3 API token, from the folder that holds `Finish_Library`:

```bash
rclone copy ./Finish_Library r2:core-home-finish-source/Finish_Library --progress
```

### What is in the dump today (listed from R2, 2026-11-30)

124 files, about 4.0 GB, including Cursor's `CLAUDE_SESSION_HANDOFF.md`. The scanner skips 4 `Thumbs.db` files and the two manifests at the top (`_remote-manifest.json` from the upload, `_inventory.json` from the scanner). Figures from `npm run library:inventory -- --from-list`.

| Folder | Contents | Sensitivity |
|--------|----------|-------------|
| `Ceramic/` | `Finish_Library_Ceramic_260922.xlsx` (current); `Archived/` (4 older sheets, Aug–Sep 2026); `Support_documents/Factories_documents/` (2 factories); `Support_documents/<client>_pastbriefs_examples/` (14 past client briefs, ~1.9 GB, incl. three PDFs of 360–845 MB) | Sheets, factory docs: internal · briefs: **client** |
| `Glass/` | `Finish_Library_Glass_260923.xlsx` | internal |
| `Plastic/` | `Finish_Library_Plastic_261030.xlsx`; `OLD/Finish_Library_Plastic_261009.xlsx` | internal |
| `Silicone/` | Artwork application method (Box note) | internal |
| `Stainless_Steel/` | Two Chicago 2026 sheets (`…_May19` and `…_JC_Nov17_needsfactoryrevision`); `OLD_EXCEL/` (`…_JC_Oct27` and a copy of `…_May19`); `Support_documents/` (finishing note + 14 process videos / decks) | internal |
| `!!_Graphics_CheatSheet/` | Graphics cheat sheet for a client programme + 5 client brand / regulatory guides (the whole folder) | **client** |
| `!!_Innovation/` | 2 Coresun innovation decks (Tahoe finish) | internal |
| `!!_Supporting Resources/` | Factory catalogs (3 factories: PDFs, photos, colour charts, 2 STEP models, process videos), colour-change and glow-in-the-dark summaries, hydration material breakdowns, printable-area note, KeyShot export guide, 14 finish process videos / decks, water-decal edge examples | internal |
| `Supporting_Resources/` | One factory PDF (`In-material-textures.pdf`): renamed on upload and belongs in `!!_Supporting Resources/Factories_Catalogs/SoHome/` | internal |

**Sensitivity levels:** `client`: client briefs and client-named files; private bucket only, never in the app or repo. `internal`: factory sheets, catalogs and videos; private bucket and internal tools. `public-safe`: reviewed finish photos and renders; may go to the public swatch bucket. The scanner tags `client` from client names and words like *brief*, and tags a whole folder `client` when most of its files are.

### Findings from the real listing

- **About 883 MB is stored twice (16 files).** All 14 process videos / decks in `Stainless_Steel/Support_documents/` are identical to `!!_Supporting Resources/Product_Finish_Video_Ref/`, and so is the hydration finishing note. `Stainless_Steel/OLD_EXCEL/…_May19 1.xlsx` is an exact copy of `…_May19.xlsx`.
- **Which stainless sheet is current is unclear.** The top-level `…_May19` sheet is *older* than the archived `…_JC_Oct27`, and `…_JC_Nov17_needsfactoryrevision` is the newest. The importer uses the 17 Nov sheet (`pending_factory_review`). GD to confirm which file is the master.
- **No 3D or render assets yet:** no SOLIDWORKS parts, Visualize projects, GLB or HDRI files. The two STEP files are factory sample models (glass figurines), not the hero products. Coverage against catalog finishes is near zero (one glass factory photo, "Metal Plating", matches by name), so the Visualize exports in the checklist above are still needed.
- The team also has a **KeyShot** asset export guide (`!!_Supporting Resources/KEYSHOT_exportguide/`). Some renders may come from KeyShot rather than Visualize; the checklist applies to either.

### Which sheets the app uses vs. the newest in the dump

| Material | Importer reads ([template](../data/factory-library-template.json)) | Newest in the dump | Status |
|----------|--------------------------------------------------|--------------------|--------|
| Ceramic | `Finish_Library_Ceramic_260922` (text export) | `Finish_Library_Ceramic_260922.xlsx` | Same sheet: no change |
| Glass | **`Finish_Library_Glass_260923.xlsx`**, tab `Glass` | same | **Imported 2026-11-30** as factory-confirmed (for now; revert if GD sends an update). The factory sheet says "Pending price", so the earlier internal `$`–`$$$$` bands stay, labelled *Internal estimate; factory price pending* (`keepEstimatesWhenPending`). Graphic compatibility matches the draft exactly |
| Plastic | `Finish_Library_Plastic_261009` | `Finish_Library_Plastic_261030.xlsx` | **Imported 2026-11-30** (PD/GD approved via Cursor). Email `factoryUpdates` for High-Gloss / Dull/Textured / Pearlescent still apply for cost bands; sheet now carries the mould-finish wording for High-Gloss and Dull/Textured |
| Stainless steel | `Finish_Library_Stainless_Steel_261117_pending_factory_review` | Chicago 2026 (`…_JC_Nov17_needsfactoryrevision`) | Keep `pending_factory_review` until the factory answers; GD to confirm the master file (see findings) |
| Silicone | none | no sheet | Stays "coming soon" |

### Proposed clean layout (`Finish_Library/v2/`)

Folder names use the app's material slugs, so the importer and scanner match without guesswork. Client material sits in its own folder per material, so it can be locked down separately.

```
Finish_Library/v2/
  ceramic/
    sheets/current/          Finish_Library_Ceramic_260922.xlsx
    sheets/archive/          (from Archived/)
    factory-docs/            (factory info from Support_documents/)
    client/                  (past client briefs)                    client
  glass/
    sheets/current/          Finish_Library_Glass_260923.xlsx
  plastic/
    sheets/current/          Finish_Library_Plastic_261030.xlsx
    sheets/archive/          Finish_Library_Plastic_261009.xlsx
  stainless_steel/
    sheets/current/          Chicago 2026 (current)
    sheets/needs-factory-revision/
    sheets/archive/          (from OLD_EXCEL/; drop the exact "May19 1" copy)
    (process videos: keep one copy, in shared/process-videos/)
  silicone/
    artwork/                 Artwork application note
  shared/
    graphics/client/         Graphics cheat sheet                     client
    innovation/              Coresun, Tahoe decks
    factory-catalogs/
    rendering/               KeyShot guide
    printable-areas/
    process-videos/
    effects-reference/       glow, colour-change
  _inventory.json
```

Rules: one copy of each file (the duplicates above go to `shared/`); one `current/` sheet per material (older ones move to `archive/`); sheet names keep the `Finish_Library_<Material>_<YYMMDD>` pattern; nothing is deleted, only moved. Copy into `v2/` and leave `Finish_Library/` as received until the team signs off.

### Step 1 — inventory (read-only)

From the bucket listing (no download; names and sizes are enough):

```bash
# rclone (same remote as the upload)
rclone lsjson -R r2:core-home-finish-source/Finish_Library > /tmp/listing.json
npm run library:inventory -- --from-list /tmp/listing.json

# or the Cloudflare API (wrangler has object get / put / delete, but no list)
curl -s "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/r2/buckets/core-home-finish-source/objects?prefix=Finish_Library/&per_page=1000" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" > /tmp/listing.json
npm run library:inventory -- --from-list /tmp/listing.json --prefix Finish_Library/
```

From a local copy:

```bash
npm run library:inventory -- "/path/to/Finish_Library"
```

[`scripts/inventory-library.mjs`](../scripts/inventory-library.mjs) never moves, renames or uploads anything. It prints a summary and writes `data/private/library-inventory.json`:

- every file sorted into a type: SOLIDWORKS CAD, SOLIDWORKS appearances, Visualize, material scans, web 3D models, HDRI lighting, texture maps (with the channel: base colour, roughness, normal…), renders and photos, documents, spreadsheets, video;
- the material each file belongs to (or `unsorted`);
- a sensitivity tag (`client` / `internal`), with known client names replaced by `[client]`;
- the catalog finish it matches, by exact name;
- **coverage:** how many of each material's catalog finishes have at least one file, and which are missing;
- appearance files whose names do not match any finish (to rename or add to the catalog).

Matching rules live in [`scripts/lib/library-inventory.mjs`](../scripts/lib/library-inventory.mjs) and are unit-tested in [`test/library-inventory.test.mjs`](../test/library-inventory.test.mjs). A render named exactly like a finish ("High Gloss.png", "Semi-Matte Metallic.png") stays a render, not a texture map.

## Stages

| Stage | What | Status |
|-------|------|--------|
| **A — Organise** | Inventory script, dump map + sensitivity, duplicates, `v2/` layout, sheet supersession, Visualize export checklist | Inventory done on the R2 dump; `v2/` waits on GD sign-off |
| **B — Connect** | Glass sheet imported; Plastic `261030` imported; upload web-ready files to R2 (`library/<material>/…`); record them per finish (new `finish_assets` table or catalog fields); convert `.svap` values to overrides | Next — Visualize / KeyShot hero package + GD `v2/` sign-off |
| **C — Match the studio** | Vendor `GLTFLoader` + `HDRLoader` / `EXRLoader`; load the team's HDRI, camera and tone mapping into [`product-stage-3d.js`](../public/js/product-stage-3d.js); swap the traced mug for its GLB ([13 — Stage 2](13-3d-preview-pipeline.md)) | After B for one product |
| **D — Calibrate** | Visualize reference render beside the web render on `/render-qa.html`; tune exposure and per-finish overrides until they match | With C |
| **E — Roll out** | Remaining products and materials; optional path-traced "HD still" | After D signs off |

---

## Related chapters

- [11 — 3D and materials primer](11-3d-materials-primer.md): meshes, zones, PBR
- [13 — 3D preview pipeline](13-3d-preview-pipeline.md): how finishes become materials today; GLB stages
- [12 — Database and multi-material](12-database-multi-material.md): where per-finish asset rows will live

[← 13 — 3D preview pipeline](13-3d-preview-pipeline.md) · [Project book](README.md)
