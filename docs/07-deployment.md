# Chapter 7 — Deployment

[← 06 — Local setup](06-local-setup.md) · [Project book](README.md) · **Next:** [08 — API reference →](08-api-reference.md)

**Plain language summary:** The whole portal is one Cloudflare Worker. It serves the web pages, the API, the database (D1) and the file storage (R2). Pushing to `main` deploys it. There is no separate static site.

---

## Overview

**For: WD, IT**

| Piece | Where it lives |
|-------|----------------|
| Worker (API, page gating, sign-in) | [`src/index.ts`](../src/index.ts) and the modules it calls |
| Web pages and scripts | [`public/`](../public/), served by the Worker through the `STATIC_ASSETS` binding |
| Database | D1 `render-portal-db` (binding `DB`) |
| Files (request uploads, thumbnails, PDFs inputs) | R2 `render-portal-files` (binding `RENDERS`) |
| Sign-in email | Cloudflare Email Service (binding `EMAIL`) |
| Branch previews | Test database `render-portal-db-staging` and bucket `render-portal-files-staging`; see [20 — Preview environment](20-preview-environment.md) |
| Live URL | <https://core-home-finish-library.elombe.workers.dev> |

> **History:** an earlier phase hosted a static copy on Cloudflare Pages (`core-home-finish-library.pages.dev`). It was retired in December 2026; see [phased-deployment.md](phased-deployment.md). If that Pages project still exists in the Cloudflare dashboard, delete it.

---

## Deployment checklist

**For: WD, IT** — what a new environment needs, and what exists today.

### 1. Create the D1 database — **done**

```bash
npm run db:create
```

Copy the returned **database ID** into [`wrangler.jsonc`](../wrangler.jsonc) (`database_id`).

### 2. Create the tables

A **new** database needs only the full schema (it already includes every change made by the migrations):

```bash
npm run db:migrate
```

An **existing** database is upgraded by running the numbered files in [`migrations/`](../migrations/) once each, in order (`db:migrate:auth`, `db:migrate:access`, `db:migrate:folders`, `db:migrate:v2`, `db:migrate:files`, `db:migrate:status`, `db:migrate:people`, `db:migrate:snapshots`, `db:migrate:updates`, then `db:migrate:studio`, `db:migrate:usage` and `db:migrate:feedback`). Running one twice fails on a duplicate column or table; that is safe. The full script table is in [local setup](06-local-setup.md).

### 3. Seed the catalog — **done** (re-run after a factory import)

```bash
npm run import:finishes
npm run db:seed
```

### 4. Create the R2 bucket — **done**

```bash
npx wrangler r2 bucket create render-portal-files
```

### 5. Email sign-in

Sign-in uses one-time codes emailed through Cloudflare Email Service (see [API reference](08-api-reference.md#authentication)).

- The sender domain in `AUTH_EMAIL_FROM` must be onboarded for Email Sending (`npx wrangler email sending list`). Today it is `no-reply@core-home-finish-library.swftstudios.com`; to send from a Core Home address, onboard that domain and update `AUTH_EMAIL_FROM` and `allowed_sender_addresses` in `wrangler.jsonc`.
- `ALLOWED_EMAIL_DOMAIN` (`corehome.com`) decides who may sign in.

### 6. Profiles and Admins

Profiles are created on first sign-in; people add their name and team on `/welcome/`.

**Admin is granted, not chosen.** Two ways:

- **Bootstrap admins** are listed in `BOOTSTRAP_ADMIN_EMAILS` in [`src/auth-policy.ts`](../src/auth-policy.ts). Today that is `elombe.kisala@corehome.com`. Their profile is created as Admin, and it is set back to Admin on every sign-in, so they cannot be locked out. Their Admin cannot be revoked.
- **Other Admins** are granted by any Admin in **Settings → Admins** (or `POST /api/admin/people/:id/admin`). Revoking puts the person back on the team their department implies.

Adding a bootstrap admin is a code change (a short list, reviewed like any other change). Nothing in the app lets a person make themselves Admin: `PATCH /api/me` accepts only a department, and the team follows from it.

### 7. Deploy the Worker

```bash
npm run deploy
```

CI also deploys on every push to `main` ([`.github/workflows/deploy-worker.yml`](../.github/workflows/deploy-worker.yml)). The catalog `seed.sql` is **not** applied on every push; run the workflow by hand with **seed_catalog** ticked, or `npm run db:seed` locally. The seed only upserts catalog rows (`INSERT … ON CONFLICT DO UPDATE`), so render requests, folders and snapshots that point at a finish keep their links. A finish dropped from a factory sheet stays in D1; the catalog JSON no longer lists it.

**GitHub secrets the deploy needs** (Repository → Settings → Secrets and variables → Actions):

| Secret | Where to get it |
|--------|-----------------|
| `CLOUDFLARE_API_TOKEN` | Cloudflare dashboard → My Profile → API Tokens → custom token with **Account → Workers Scripts → Edit**, **D1 → Edit** and account read |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → Workers & Pages → right sidebar **Account ID** |

### 8. Verify

- `GET /api/health` → `{ "ok": true, "database": true }`
- `/configurator/` signed out → redirects to `/login/`
- `GET /api/me` (signed in) → profile JSON
- `GET /api/catalog?material=stainless_steel` (signed in) → finishes from D1

---

## Wrangler configuration

Key settings in [`wrangler.jsonc`](../wrangler.jsonc):

| Setting | Value |
|---------|--------|
| `name` | `core-home-finish-library` |
| `main` | `src/index.ts` |
| `assets.directory` | `./public` |
| `assets.binding` | **`STATIC_ASSETS`** (not `ASSETS`) |
| `assets.run_worker_first` | `true`: every request goes through the Worker first, so it can require sign-in |
| `assets.html_handling` | `none`: the Worker maps trailing-slash paths to `index.html` itself |
| D1 binding | `DB` → `render-portal-db` |
| R2 binding | `RENDERS` → `render-portal-files` |
| Email binding | `EMAIL` (send only) |

After changing bindings, run `npm run types` to refresh TypeScript definitions.

---

## Secrets

- Do **not** commit API keys, D1 IDs from other environments, or `.cursor/mcp.json` with real tokens.
- Use the Cloudflare dashboard or `wrangler secret` for production secrets if any are added later.

---

## Post-deploy operations

| Task | Approach |
|------|----------|
| UI-only change | Push to `main`; the Worker redeploys with the new `public/` files |
| Schema change | Update `schema.sql`, add a numbered migration, run it remotely, deploy the Worker |
| Finish catalog | `import:finishes` regenerates `seed.sql` and `public/api/catalog.json`; then `db:seed` |
| Logs | `wrangler tail` |
| Rollback | Redeploy the previous commit from Git |

---

## Related chapters

- [08 — API reference](08-api-reference.md) — routes and sign-in
- [05 — Data model](05-data-model.md) — tables and catalog
- [10 — Roadmap and status](10-roadmap-and-status.md) — remaining gaps

---

[← 06 — Local setup](06-local-setup.md) · **Next:** [08 — API reference →](08-api-reference.md)
