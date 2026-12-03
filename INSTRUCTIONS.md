# Instructions — active work

> **Project book:** [docs/README.md](docs/README.md) — purpose, setup, API, and workflow.  
> Read [01 — Purpose](docs/01-purpose.md) before substantive changes.

---

## Active to-do items

### Done (May 2026)

- [x] Project scaffold (Worker, D1 schema, static UI)
- [x] Project book documentation (`docs/`)
- [x] Rebuild UI to match Figma `SS` screen — `/configurator/` + factory xlsx import ([finish-catalog-import.md](docs/finish-catalog-import.md))
- [x] **Phase 1 Pages:** configurator live at [core-home-finish-library.elombe.workers.dev](https://core-home-finish-library.elombe.workers.dev/)
- [x] Static catalog fallback (`public/api/catalog.json`) for when remote D1 is not bound
- [x] HUD layout: specs card, finish wheel, search/filters, graphic shelf, 3D preview
- [x] `STATIC_ASSETS` binding rename (Pages reserves `ASSETS`)
- [x] `_redirects` (`/` → `/configurator/`), `_headers` for `/api/catalog` JSON

### Open — infrastructure (WD / IT)

Rollout branches: `chore/infra-01-api-token` → `…-07-ci` (merge to `main` in order).

- [x] GitHub secret `CLOUDFLARE_ACCOUNT_ID` (set via `gh` — May 2026)
- [x] GitHub secret `CLOUDFLARE_API_TOKEN` (set Nov 2026 — verified present for Pages/Worker Actions)
- [x] Re-run **Deploy Finish Library (Pages)** workflow (workflow_dispatch Nov 2026 — secrets OK)
- [x] Remote D1 `render-portal-db` (`database_id` in `wrangler.jsonc`) — live; 160 finishes / 4 materials
- [x] Remote schema applied (`schema.sql` + auth / request-access migrations)
- [x] R2 bucket `render-portal-files` created; `RENDERS` binding enabled in `wrangler.jsonc`
- [x] Auth + profiles: email OTP (`ALLOWED_EMAIL_DOMAIN=corehome.com`); first sign-in creates profile — see `scripts/seed-team-profiles.example.sql` for role seeding
- [x] **Phase 2 Worker:** live at [core-home-finish-library.elombe.workers.dev](https://core-home-finish-library.elombe.workers.dev/) — CI deploy on `main` + R2 binding deploy
- [x] CI: `.github/workflows/ci.yml` — `tsc --noEmit` + `wrangler deploy --dry-run` on PR/`main`

### Open — design & data (GD / WD)

- [ ] Connect Figma MCP (`.cursor/mcp.json`) and sync finishes from the GD team's Figma library
- [ ] Render request builder wired to production D1
- [ ] **Premium internal UI** (committed as `bce121f`; folders work branches off it): gallery palette (ivory / charcoal / bronze, graphite dark mode), Newsreader + Geist type, "Finish Library · Internal" navbar mark — see [stitch-reference.md](docs/stitch-reference.md). GD to review light + dark, then commit / PR
- [ ] **Render request v2** ([15](docs/15-render-request-v2.md)): stacked draft PRs: spec (#20) → data model and API (#21) → files (#22) → PD form, entry points and Add to Folder (Phase 3). Still to do: the ID read view (Phase 4), statuses (5), PDF export (6), folder sharing and uploads (9), share links (10). Remote, in order: `npm run db:migrate:v2`, then `npm run db:migrate:files`, before deploying. A `/folders/` page is still open
- [ ] **Animated Projects dashboard** (same branch, draft PR): GSAP + SplitText entrance, count-up summary tiles, staggered rows, Lenis smooth scroll; respects reduced motion. GD to review feel / timing
- [ ] Library page (formerly Standards) on narrow screens (< ~600px): the horizontal type list widens the grid so finish sections overflow right (pre-existing; `library.css` `.library-layout`)

### Open — SOLIDWORKS Visualize parity + Finish Library folder (branch `claude/determined-brown-lqo2ve`)

See [14 — Visualize parity](docs/14-solidworks-visualize-parity.md).

- [x] Stage A: `npm run library:inventory` — read-only scan of the Finish Library dump, from a folder or an R2 listing (types, materials, sensitivity, finish matches, coverage) → `data/private/library-inventory.json` (git-ignored; client names redacted)
- [x] Factory dump uploaded to private R2 `core-home-finish-source/Finish_Library/` (Cursor, via rclone); Box access removed from the cloud environment
- [x] Inventory run on the R2 listing (124 files, ~4.0 GB, 20 client-tagged, 16 duplicated); manifest in `data/private/` + uploaded to the bucket as `Finish_Library/_inventory.json`
- [x] Glass `260923` imported as factory-confirmed (revert if GD sends an update); internal price bands kept as estimates until the factory prices glass
- [x] Plastic `261030` imported (replaces `261009`); email cost-band `factoryUpdates` kept
- [ ] GD: which stainless Chicago sheet is the master (`May19` sits at the top level but is older than the archived `Oct27`; `Nov17_needsfactoryrevision` is newest)
- [ ] GD (Jacinta / Maria): sign off the `Finish_Library/v2/` layout (ch. 14), then copy, don't move; keep one copy of the 16 duplicated files (~883 MB)
- [ ] ID / IT: export one hero product from Visualize per the chapter 14 checklist (GLB with named parts, HDRI + settings, camera, exposure, appearances, 3–5 reference renders)
- [ ] Stage B: upload web-ready files to R2 `library/<material>/…`; per-finish asset records
- [ ] Stage C/D: load the team's GLB, HDRI and camera in `product-stage-3d.js`; calibrate against reference renders on `/render-qa.html`

### Open — Developer analytics (branch `feature/developer-analytics`)

See [17 — Developer analytics](docs/17-developer-analytics.md). Developer-only `/dev/` window: data served and uploaded, D1 rows, R2 operations, stored data, plan allowances, live activity.

- [ ] Remote: `npm run db:migrate:usage` (migration `013_usage_analytics.sql`), then deploy
- [ ] Remote: `npm run db:migrate:issues` (migration `014_dev_issues.sql`) for the hourly issue emails (hover explanations and the Issues card work without it)
- [ ] WD: compare the first week with Cloudflare's dashboard (account is on Workers Paid)

### Open — Studio render view (branch `feature/studio-render-view`)

See [16 — Studio](docs/16-studio.md). Blender-style `/studio/`: GLB / glTF / USDZ / FBX / OBJ / STL / PLY import, Core Home finishes on any part, Solid / Material / Rendered (path-traced) shading, studio HDRIs, F12 renders, shared model library in R2.

- [ ] Remote: `npm run db:migrate:studio` (migration `012_studio_models.sql`) **before** deploying the branch
- [ ] ID: open one real hero product GLB (Visualize / SOLIDWORKS export) with its HDRI; compare a Rendered still with the Visualize render
- [ ] GD / PD: check finishes on real models in Rendered mode; record corrections in `public/data/finish-render-overrides.json`
- [ ] Later: mesh → zone map per saved model so a Studio model can be the configurator's hero product; logo badge in the Studio; denoiser

### Open — Studio is the main interface; Library is the catalog (branch `feature/library-catalog-realistic-3d`)

See [16 — Studio](docs/16-studio.md).

- [x] Library = the finish catalog (Standards page replaced), each finish: **View in the Studio**
- [x] Studio = home and sign-in landing; navbar: Studio · Library · Projects · Inbox
- [x] Configurator folded into the Studio: material tabs, finish wheel (slides away to the right), Body / Logo, graphic shelf, finish details, filters, 3D / 2D, Snapshot (camera-framed) for render requests, Add to folder, Create render request; `/configurator/` redirects with its parameters; walkthrough runs in the Studio
- [x] 2D shells re-exported with the Studio's lighting and tone curve
- [x] Fixed: an unclosed `@media` block hid the folder picker, snapshot dialog and secondary-button styles on desktop (styles now in `public/css/finish-tools.css`)
- [ ] PD / ID: try the snapshot flow from a request item ("Take a 3D snapshot") end to end
- [ ] GD / PD: re-check `/render-qa.html` per material under the new lighting; record corrections in `public/data/finish-render-overrides.json`

### Catalog + 3D milestones (see project book ch. 11–13)

| ID | Task | Chapter |
|----|------|---------|
| **M2a** | Remote D1 live; `GET /api/catalog?material=` filters finishes by material | [12 — Database](docs/12-database-multi-material.md) Phase 0–1 |
| **M2b** | Multi-tab xlsx import (`Library_Ceramic`, …); enable material tabs in seed | [12](docs/12-database-multi-material.md) Phase 1 |
| **M3** | ~~Replace cube~~ Done as code-built products (Stage 1b); GLB swap when CAD exists | [13 — 3D pipeline](docs/13-3d-preview-pipeline.md) Stage 1b · Stage 2 |
| **M4** | Zone map (`body`, `logo`) + per-zone finishes — preview done; persist to `request_finishes.zone` open | [13](docs/13-3d-preview-pipeline.md) Stage 3 · [12](docs/12-database-multi-material.md) Phase 3 |
| **M5** | R2 GLB upload + admin mesh→zone assignment | [13](docs/13-3d-preview-pipeline.md) Stage 4 |
| **M6** | ~~Graphic decals~~ Done: Core Home badge per graphic application in 2D, 3D and shelf thumbnails; official logo vector + per-account artwork upload open | [13](docs/13-3d-preview-pipeline.md) · [10 — Roadmap](docs/10-roadmap-and-status.md) |

**Concepts for PD/ID/GD:** [11 — 3D and materials primer](docs/11-3d-materials-primer.md)

### Open — 2D / 3D view toggle (branch `feature/2d-3d-view-toggle`)

Worktree: `../CORE HOME FINISH LIBRARY-3d` (from `feature/3d-product-render`).

- [ ] PD: confirm real height / top and bottom diameter for each hero product → update `PROFILES` in `public/js/product-profiles.js` (then re-run `npm run shells:export`)
- [x] Authentic finishes on the product: 2D paints the finish onto the shells with the 3D studio's lighting passes (no more stretched photos); 3D and 2D share one de-lit, seamless photo colour map (branch `claude/finish-library-improvements-836hk0`)
- [ ] GD / PD: review `/render-qa.html` per material; record corrections in `public/data/finish-render-overrides.json`
- [ ] GD / PD: set `reviewStatus` in `data/ai-photos.json` (`approved` / `rejected`) for the 28 AI photos; regenerate rejected ones
- [ ] Re-run `npm run render:colors` whenever factory photos or AI images change
- [ ] Optional: "Render HD still" button (`three-gpu-pathtracer`) for render requests
- [x] M6: logo graphic applications on the product (2D, 3D, shelf thumbnails)
- [x] Official Core Home wordmark (`public/assets/brand/webflow/`) in the navbar, sign-in pages and logo graphic applications; traced `core-home-logo.svg` removed. Favicon + apple-touch-icon on every page
- [ ] GD / PD: check badge size / height per product (`badge` in `public/js/product-profiles.js`) and the look of each application (`public/js/graphic-application-spec.js`)

### Related PRs

- Folders / PDF / request detail: [PR #10](https://github.com/SWFTstudios/core-home-finish-library/pull/10) (`feature/folders-and-requests`)
- 3D product render: [PR #9](https://github.com/SWFTstudios/core-home-finish-library/pull/9) (`feature/3d-product-render`) — prefer merging before or with the view-toggle PR

---

## Workflow (summary)

| Topic | Chapter · section |
|-------|-------------------|
| Version-control bible (Git, teams, golden rules) | [09 — Development workflow](docs/09-development-workflow.md) |
| What shipped in the configurator sprint | [09 — Sprint narrative](docs/09-development-workflow.md#configurator-sprint--what-shipped-may-2026) |
| Replay guide (how this repo should be branched/PR'd) | [09 — Replay guide](docs/09-development-workflow.md#replay-guide--how-this-repo-should-have-been-versioned) |
| PRs with Figma + screenshots | [09 — Pull requests](docs/09-development-workflow.md#pull-requests--engineering--design-contract) |
| Roadmap and Figma/code gap | [10 — Roadmap and status](docs/10-roadmap-and-status.md) |
| 3D concepts (meshes vs zones) | [11 — 3D and materials primer](docs/11-3d-materials-primer.md) |
| Multi-material D1 + xlsx tabs | [12 — Database and multi-material](docs/12-database-multi-material.md) |
| GLTF preview and upload stages | [13 — 3D preview pipeline](docs/13-3d-preview-pipeline.md) |

---

## Links

- Repository: https://github.com/SWFTstudios/core-home-finish-library
- Live configurator: https://core-home-finish-library.elombe.workers.dev/configurator/
- Figma: https://www.figma.com/design/XY8ZVNYLrbK6OMVWNNqSBt/InteractiveFinishLibrary_COPY
