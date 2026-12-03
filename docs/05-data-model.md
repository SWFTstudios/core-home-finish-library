# Chapter 5 — Data model

[← 04 — Architecture](04-architecture.md) · [Project book](README.md) · **Next:** [06 — Local setup →](06-local-setup.md)

**Plain language summary:** Finish names, colors, and graphic options are stored in a database design; today the live website reads a snapshot JSON file until the production database is connected.

---

## What powers the live configurator today

**For: Everyone · detail for WD**

| Source | Location | When used |
|--------|----------|-----------|
| **Static catalog (bundled)** | [`public/api/catalog.json`](../public/api/catalog.json) | Fallback when D1 is not bound or a query fails |
| **D1 via Worker** | `GET /api/catalog` in [`src/index.ts`](../src/index.ts) | After Phase 2 deploy + remote seed |

The static file is generated from the same seed data (~108 finishes for stainless steel). The configurator does not hardcode finish lists in the browser — it always fetches `/api/catalog?material=…`.

D1 is the source of truth; the static file is only the fallback, so keep it in step with the seed.

**Planned expansion:** multi-material finishes (`material_slug` per row), optional PBR metadata, and `product_models` / `product_model_zones` for GLB assets — see [12 — Database and multi-material](12-database-multi-material.md).

---

## D1 conventions

- **SQLite syntax only** — no PostgreSQL `gen_random_uuid()`, `SERIAL`, or array types.
- **IDs** — stable text IDs for factory imports (`fin-{slug}`, `gfx-001`); UUIDs for requests/renders.
- **Foreign keys** — enabled per request: `PRAGMA foreign_keys = ON` in [`src/index.ts`](../src/index.ts).

Canonical schema: [`schema.sql`](../schema.sql). Factory import: [finish-catalog-import.md](finish-catalog-import.md).

---

## Entity relationship

```mermaid
erDiagram
  profiles ||--o{ render_requests : requests
  profiles ||--o{ renders : uploads
  render_requests ||--o{ request_finishes : selections
  finishes ||--o{ request_finishes : selected
  finishes ||--o{ finish_graphic_compat : supports
  graphic_application_types ||--o{ finish_graphic_compat : defines
  render_requests ||--o{ renders : deliverables
  render_requests ||--o{ request_access : access
  render_requests ||--o{ request_comments : comments
  render_requests ||--o{ request_palette : palette
  render_requests ||--o{ request_items : items
  render_requests ||--o{ request_assets : files
  render_requests ||--o{ request_followups : followups
  request_items ||--o{ request_variants : colorways
  request_variants ||--o{ request_variant_parts : parts
  profiles ||--o{ folders : owns
  folders ||--o{ folder_items : looks

  material_types {
    text id PK
    text slug UK
    int enabled
  }
  graphic_application_types {
    text id PK
    text template_key UK
    text ui_label
  }
  finishes {
    text id PK
    text slug UK
    int durability_score
    text price_band
  }
  finish_graphic_compat {
    text finish_id FK
    text graphic_id FK
    int compatible
  }
```

---

## Factory capability tables

### `material_types`

UI material chips (Figma zone 1). `enabled = 1` only for stainless steel in v1.

### `graphic_application_types`

One row per spreadsheet boolean column (Water Decal, Laser Engraved, etc.). `template_key` matches [`factory-library-template.json`](../data/factory-library-template.json).

### `finishes`

Factory capability rows — one per spreadsheet line on sheet `Library` (stainless steel today). Future: one tab per material with `material_slug` on each row — [12 — Database and multi-material](12-database-multi-material.md).

| Column | Source column |
|--------|----------------|
| `slug` | Derived from finish name |
| `name` | Finish Name |
| `durability_score` | Durability Score |
| `durability_notes` | Durability / Finish Notes |
| `price_band` | Price (`$` … `$$$$$`) |
| `cost_tier` | Derived from price band length |
| `finish_process` | Finish Process |
| `process_steps` | # of Steps (numeric when possible) |
| `description` | Combined notes |
| `hex_color` | Generated swatch placeholder |
| `template_id` | `finish_library_ak` |

### `finish_graphic_compat`

Junction: which graphic applications each finish supports (`compatible = 1`).

---

## Workflow tables

### `profiles`

Team membership tied to signed-in `@corehome.com` email (`PD`, `ID`, `GD`, `Admin`).

### `render_requests` and what hangs off it

A render request is one program (a line review, a meeting) with many items. Full model, field map and phases: [15 — Render request v2](15-render-request-v2.md). Migrations: [`004_request_access.sql`](../migrations/004_request_access.sql), [`005_folders.sql`](../migrations/005_folders.sql), [`006_render_request_v2.sql`](../migrations/006_render_request_v2.sql), [`007_request_files.sql`](../migrations/007_request_files.sql).

| Table | Holds |
|-------|-------|
| `render_requests` | The header: `title` (program name), `account`, `meeting_date`, `deadline` (due date), `round`, `default_brand`, `packaging_brief` (JSON), `status`, `submitted_at`, `archived_at`, `version`, plus `product_type`, `material_slug`, `graphic_id` from one-product requests |
| `request_palette` | The program palette: name, Pantone code (text), hex, optional finish |
| `request_items` | One per item: names and numbers, finish and material, arrangement, packaging and dieline, notes, status, assignee |
| `request_variants` / `request_variant_parts` | Colorways or sets inside an item, and the color of each part (Pantone, palette color, finish or material) |
| `request_assets` | Item images, references, dielines and delivered renders; uploads (R2 key) or legacy server paths (text only) |
| `request_followups` | Promised follow-ups such as dielines and translations, with owner and due date |
| `request_access` | Per department `view` / `comment` / `edit`; `profile_request_access_defaults` holds each preparer's defaults |
| `request_comments` | Comments on a request |
| `request_finishes` | The one-product finish selection by zone (`body`, `logo`, `accent`); history only since v2 |
| `renders` | Delivered files from the retired `POST /api/renders/upload`; history only, copied into `request_assets` by migration 007 |

Allowed values (arrangement, statuses, color kinds) are checked in [`src/render-request-schema.ts`](../src/render-request-schema.ts) rather than with `CHECK` constraints, because SQLite can't change a `CHECK` without rebuilding the table.

### `folders` / `folder_items`

Each person's private saved looks from the configurator (material, body finish, logo finish, graphic), a starting point for render requests.

### `product_models` / `product_model_zones` (planned)

Not in [`schema.sql`](../schema.sql) yet. Will store GLB keys in R2 and mesh-name → zone mappings. Spec in [12 — Database and multi-material](12-database-multi-material.md).

---

## Seed data

[`seed.sql`](../seed.sql) is **generated** by `npm run import:finishes` from the factory xlsx:

```bash
npm run import:finishes
npm run db:migrate:local
npm run db:seed:local
```

---

## Implementation notes

- Configurator boot: **`GET /api/catalog`** returns materials, graphic types, and finishes with `compatibleGraphics`.
- **Browse UI** filters and sorts on the client via [`public/js/finish-wheel-filters.js`](../public/js/finish-wheel-filters.js) after the catalog loads.
- Finish **search** (API): `GET /api/finishes?q=` when Worker + D1 are live; configurator uses client-side filter today.
- Re-import when the factory sends an updated spreadsheet (same template structure) — see [finish-catalog-import.md](finish-catalog-import.md).

---

[← 04 — Architecture](04-architecture.md) · **Next:** [06 — Local setup →](06-local-setup.md)
