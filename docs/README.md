# Core Home Render Portal — Project Book

**In plain language:** This is the full story of Core Home's Finish Library — why it exists, how teams use it, how it was built, and what comes next. Read it like a book; you do not need to be technical to understand the first chapters.

Internal documentation for the **Render Portal / Finish Library**: why it exists, how it works, how to run it, and how the team builds on it.

**Repository:** https://github.com/SWFTstudios/core-home-finish-library  
**Company:** Core Home (NYC housewares)  
**Live configurator:** https://core-home-finish-library.elombe.workers.dev/  
**Last updated:** May 2026

---

## Table of contents

| Ch. | Title | For |
|-----|--------|-----|
| [01](01-purpose.md) | Purpose | C-Suite, stakeholders, new teammates — *why we built this* |
| [02](02-how-it-works.md) | How it works | PD, ID, Sales, GD — *day-to-day workflow and on-screen tour* |
| [03](03-design-and-figma.md) | Design and Figma | GD, WD — *UI source of truth and what's live vs. planned* |
| [04](04-architecture.md) | Architecture | WD, IT — *system diagram, Pages vs. Worker, 3D preview* |
| [05](05-data-model.md) | Data model | WD — *D1 tables, catalog JSON, relationships* |
| [06](06-local-setup.md) | Local setup | WD — *run on your machine in minutes* |
| [07](07-deployment.md) | Deployment | WD, IT — *Cloudflare Pages (live) and Worker (Phase 2)* |
| [08](08-api-reference.md) | API reference | WD, IT — *routes, auth, catalog response* |
| [09](09-development-workflow.md) | Development workflow | Everyone — *Git bible, design handoff, sprint narrative* |
| [10](10-roadmap-and-status.md) | Roadmap and status | Everyone — *what's done, what's next, who owns it* |
| [11](11-3d-materials-primer.md) | 3D and materials primer | Everyone — *meshes, zones, PBR, glossary* |
| [12](12-database-multi-material.md) | Database and multi-material catalog | WD, IT, PD — *xlsx tabs, D1 phases, schema* |
| [13](13-3d-preview-pipeline.md) | 3D preview and model upload | WD, ID — *GLTF stages, zone map, R2* |
| [14](14-solidworks-visualize-parity.md) | Matching SOLIDWORKS Visualize | ID, IT, WD — *Visualize export checklist, Finish Library source folder, inventory* |
| [15](15-render-request-v2.md) | Render request v2 | PD, ID, WD — *the PowerPoint render request mapped into a structured request; data model and build phases* |
| [16](16-studio.md) | Studio | ID, GD, PD, WD — *Blender-style render view: open GLB / glTF and other models, Core Home finishes on any part, path-traced renders, shared model library* |
| [17](17-developer-analytics.md) | Developer analytics | WD, IT — *developer-only window for data usage: traffic, database, file storage, plan allowances* |\n| [18](18-swft-operating-model.md) | SWFT operating model | Everyone — *the repeatable loop for new finishes, models, brands, teams, releases, and reporting* |
| [19](19-feedback-notes.md) | Feedback notes | Everyone — *the Feedback button on every page: notes and screenshots emailed to the team and filed for later review* |
| [20](20-preview-environment.md) | Preview environment | Everyone — *branch previews run on a test database with test accounts; how to sign in and how to set up preview builds* |
| [21](21-appearance.md) | Appearance | Everyone — *theme presets, your own colours and compact spacing in Settings, saved to your profile* |
| [phased-deployment](phased-deployment.md) | Phased deployment | WD, IT — *Pages → Worker → production* |

**Supplementary guides**

| Doc | For |
|-----|-----|
| [finish-catalog-import.md](finish-catalog-import.md) | WD — factory spreadsheet → D1 |
| [11](11-3d-materials-primer.md) · [12](12-database-multi-material.md) · [13](13-3d-preview-pipeline.md) | Catalog + 3D deep dives |
| [stitch-reference.md](stitch-reference.md) | WD — Stitch MCP in Cursor |

---

## Quick links

- **Figma prototype:** [InteractiveFinishLibrary_COPY](https://www.figma.com/design/XY8ZVNYLrbK6OMVWNNqSBt/InteractiveFinishLibrary_COPY)
- **UI inspiration (viewport HUD):** [`inspiration/`](../inspiration/) — before/after screenshots for layout QA
- **Configurator code:** [`public/studio/`](../public/studio/), [`public/css/studio.css`](../public/css/studio.css), [`public/js/studio/studio-look.js`](../public/js/studio/studio-look.js)
- **Schema:** [`schema.sql`](../schema.sql)
- **Worker API:** [`src/index.ts`](../src/index.ts)
- **Active todos:** [`INSTRUCTIONS.md`](../INSTRUCTIONS.md)
- **Pages site:** [core-home-finish-library.elombe.workers.dev](https://core-home-finish-library.elombe.workers.dev/)

---

## Read in order (by role)

| Role | Start here | Then |
|------|------------|------|
| **C-Suite / leadership** | [01 — Purpose](01-purpose.md) | [10 — Roadmap](10-roadmap-and-status.md) |
| **Product Development / Industrial Design** | [01 — Purpose](01-purpose.md) → [02 — How it works](02-how-it-works.md) | [11 — 3D primer](11-3d-materials-primer.md) → [13 — 3D pipeline](13-3d-preview-pipeline.md) (mesh naming) |
| **Graphic Design** | [02 — How it works](02-how-it-works.md) → [03 — Design and Figma](03-design-and-figma.md) | [11 — 3D primer](11-3d-materials-primer.md) → [12 — Multi-material](12-database-multi-material.md) (xlsx tabs) |
| **Sales / customer-facing** | [01 — Purpose](01-purpose.md) → [02 — How it works](02-how-it-works.md) | Finish names and filters in the configurator |
| **Web Development** | [05 — Data model](05-data-model.md) → [12 — Multi-material](12-database-multi-material.md) → [13 — 3D pipeline](13-3d-preview-pipeline.md) | [06 — Local setup](06-local-setup.md) → [07 — Deployment](07-deployment.md) |
| **IT / DevOps** | [07 — Deployment](07-deployment.md) → [phased-deployment](phased-deployment.md) | [INSTRUCTIONS.md](../INSTRUCTIONS.md) for open infra todos |

**Default path for new teammates:** **01 → 02 → 06**. Shipping to production? **06 → 07 → 08**. Implementing UI from design? **03** then **06**.
