# Phased deployment — how the portal got to one Worker

[← Project book](README.md) · [07 — Deployment](07-deployment.md)

**Plain language summary:** The project first shipped as a static website on Cloudflare Pages, then moved to a single Cloudflare Worker that also serves the database-backed API and sign-in. The Pages copy was retired in December 2026. This page is kept as history; the current setup is in [07 — Deployment](07-deployment.md).

---

## What happened

| Phase | What shipped | Status |
|-------|--------------|--------|
| **1** | Static UI (`public/`) on Cloudflare Pages with a static catalog JSON file | Retired Dec 2026 (the Pages deploy workflow, script and duplicate catalog file were removed) |
| **2** | Worker with D1, R2 and email-code sign-in; the Worker serves `public/` through the `STATIC_ASSETS` binding | **Live**: the only deployment |
| **3** | Same domain for UI and API | Done by Phase 2: one Worker origin |
| **4** | Product rollout: render requests, people, notifications, PDF export | **Live**; see [15 — Render request v2](15-render-request-v2.md) |

## What is deployed now

- One Worker, `core-home-finish-library`, deployed by [`.github/workflows/deploy-worker.yml`](../.github/workflows/deploy-worker.yml) on every push to `main`.
- Pages are served from `public/`; every page and API route except sign-in, health and static brand files needs a session.
- `public/api/catalog.json` is the offline copy of the catalog. The Worker uses it when D1 is not bound (branch previews) or a query fails.

## Manual follow-up (not code)

If the Cloudflare Pages project `core-home-finish-library` still exists in the Cloudflare dashboard, delete it. The GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` must stay: the Worker deploy uses them.

## Local development

```bash
npm run db:migrate:local && npm run db:seed:local
npm run dev
```

Open <http://localhost:8787/>. Details are in [06 — Local setup](06-local-setup.md).

Day-to-day items are tracked in [`INSTRUCTIONS.md`](../INSTRUCTIONS.md).
