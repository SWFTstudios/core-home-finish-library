# Chapter 4 — Architecture

[← 03 — Design and Figma](03-design-and-figma.md) · [Project book](README.md) · **Next:** [05 — Data model →](05-data-model.md)

**Plain language summary:** One Cloudflare Worker serves everything. It checks who you are, hands out the web pages from `public/`, and answers `/api/*` calls using a database (D1) and file storage (R2). There is no separate static site and no build step for the front end.

---

## Stack overview

**For: WD, IT**

| Layer | Technology | Location |
|-------|------------|----------|
| Frontend | HTML, CSS, vanilla JavaScript (ES modules, no bundler) | `public/` |
| 3D preview | Three.js (vendored, loaded through an import map) | `public/js/configurator-preview-3d.js`, `public/js/product-stage-3d.js` |
| Dashboard motion | GSAP + SplitText, Lenis smooth scroll (vendored in `public/vendor/`); off under `prefers-reduced-motion` | `public/js/dashboard-motion.js` |
| API and page gating | Cloudflare Worker (TypeScript) | `src/index.ts` and the modules it calls |
| Database | Cloudflare D1 (SQLite) | `schema.sql`, `migrations/`, binding `DB` |
| File storage | Cloudflare R2 | binding `RENDERS` |
| Sign-in | Emailed one-time code, 30-day session cookie | `src/auth.ts`, `src/auth-policy.ts` |
| Email | Cloudflare Email Service | binding `EMAIL` |
| Offline catalog copy | JSON file used when D1 is unavailable | `public/api/catalog.json` |
| Checks | ESLint, TypeScript, Node test runner | `npm run verify` ([code guide](code-guide/06-checks.md)) |
| Design | Figma + optional MCP | [03 — Design and Figma](03-design-and-figma.md) |

---

## Request path

```mermaid
flowchart LR
  subgraph client [Browser]
    UI[public HTML CSS JS]
  end
  subgraph worker [Cloudflare Worker]
    Index[src/index.ts]
    Auth[auth.ts sign-in and sessions]
    Api[requests.ts, request-items.ts, folders.ts]
    Assets[STATIC_ASSETS binding]
  end
  D1[(D1 database)]
  R2[(R2 files)]
  Mail[EMAIL binding]
  UI -->|every request| Index
  Index --> Auth
  Index -->|"/api/*"| Api
  Index -->|pages and scripts| Assets
  Auth --> D1
  Auth --> Mail
  Api --> D1
  Api --> R2
  Api --> Mail
```

1. Every request reaches the Worker first (`run_worker_first: true`).
2. The Worker reads the `ch_session` cookie and loads the profile from D1. Public paths (login, health, sign-in API, CSS, JS, vendor, brand images) skip this.
3. Signed-out page requests redirect to `/login/?next=…`; signed-out API requests get **401**.
4. `/api/*` goes to the route modules, which check the viewer's role and access level and read or write D1 and R2.
5. Everything else is fetched from `STATIC_ASSETS` (the `public/` folder), with `Cache-Control: private, no-store`.

---

## Worker entry behavior

[`src/index.ts`](../src/index.ts):

- Public paths are served without a session (`isPublicPath` in [`src/auth-policy.ts`](../src/auth-policy.ts)).
- Page redirects: `/` to `/configurator/`, first sign-in to `/welcome/`, old `/request.html` to `/requests/new`.
- Request pages are rewritten: `/requests/new` and `/requests/:id/edit` serve `public/requests/edit.html`; `/requests/:id` and `/requests/:id/items/:itemId` serve `view.html`; `/requests/:id/export` serves `export.html`.
- `/api/*` goes to `handleApi`, which routes to the auth, requests, folders and catalog handlers.
- Trailing-slash paths map to `index.html` (the Worker does this itself because `html_handling` is `none`).
- Before D1 queries, the Worker runs `PRAGMA foreign_keys = ON`.

---

## `STATIC_ASSETS` binding (not `ASSETS`)

**For: WD, IT**

In [`wrangler.jsonc`](../wrangler.jsonc), the assets binding is named **`STATIC_ASSETS`**. Cloudflare reserves the name `ASSETS` in some contexts, and `wrangler dev` fails if it is used there, so the project avoids it.

---

## Authentication flow

| Step | What happens |
|------|--------------|
| Ask for a code | `POST /api/auth/request-code` with an `@corehome.com` address; a 6-digit code is emailed |
| Check the code | `POST /api/auth/verify`; a correct code starts a 30-day session and sets the `ch_session` cookie (HttpOnly) |
| Each request | The Worker looks up the session, then the profile; no session means redirect (pages) or 401 (API) |
| First sign-in | The profile has no name yet, so pages redirect to `/welcome/` |
| Local development | With `DEV_SHOW_CODES=1` in `.dev.vars`, the code is returned in the response instead of emailed (localhost only) |

Roles (PD, ID, GD, Admin) come from `profiles.team`. Admin is granted, not chosen: bootstrap admins (listed in `src/auth-policy.ts`) are always Admin, and other Admins are granted in Settings → Admins. Per-request access (view, comment, edit) is in [`src/request-access.ts`](../src/request-access.ts).

---

## Configurator modules

| Piece | File | Role |
|-------|------|------|
| Page shell | `public/configurator/index.html` | HUD markup, import map for Three.js |
| Layout / theme | `public/css/configurator.css` | Viewport HUD, wheel, shelf, search card |
| App logic | `public/js/configurator.js` | Wheel, browse filters, theme, API fetch |
| 3D scene | `public/js/configurator-preview-3d.js` | WebGL preview (code-built products and body/logo zones); scene in `product-stage-3d.js`. See [11](11-3d-materials-primer.md), [13](13-3d-preview-pipeline.md) |
| Filters | `public/js/finish-wheel-filters.js` | Sort, color group, style, process |
| Grouping | `public/js/library-grouping.js` | Style families for filters and the library |
| Navbar | `public/js/components/core-home-navbar.js` | Navigation, theme toggle, `lumina-theme-change` |

---

## Configuration

[`wrangler.jsonc`](../wrangler.jsonc):

| Setting | Value |
|---------|--------|
| `name` | `core-home-finish-library` |
| `main` | `src/index.ts` |
| `assets.directory` | `./public` |
| `assets.binding` | `STATIC_ASSETS` |
| `assets.html_handling` / `run_worker_first` | `none` / `true` |
| D1 | `DB` → `render-portal-db` |
| R2 | `RENDERS` → `render-portal-files` |
| Email | `EMAIL`, with `AUTH_EMAIL_FROM` and `ALLOWED_EMAIL_DOMAIN` as variables |

---

## Repository layout

The full tree and what each file does is in the [code guide](code-guide/README.md). In short:

```text
core-home-finish-library/
├── src/             # Worker (TypeScript): routing, sign-in, request API, pure rule modules
├── public/          # Pages, scripts, styles, vendored libraries, brand and finish images
├── migrations/      # One-time upgrades for an existing database
├── scripts/         # Catalog import and checks (verify, dead-code, docs)
├── test/            # Node tests, with a SQLite stand-in for D1
├── docs/            # This book; docs/portal describes each page, docs/code-guide the code
├── schema.sql       # Full database for a new install
├── seed.sql         # Generated finish catalog
└── wrangler.jsonc   # Worker, bindings and variables
```

---

[← 03 — Design and Figma](03-design-and-figma.md) · **Next:** [05 — Data model →](05-data-model.md)
