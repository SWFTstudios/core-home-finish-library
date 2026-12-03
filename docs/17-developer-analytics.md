# Chapter 17 — Developer analytics

[← 16 — Studio](16-studio.md) · [Project book](README.md)

**Plain language summary:** A window only the developer can open that shows how much data the Finish Library uses: what it serves, what people upload, what the database reads and writes, and what is stored.

---

## Open it

- **Shift+Alt+D** (Shift+Option+D on a Mac) on any page with the top bar, or **account menu → Developer analytics**. It opens in its own pop-out window.
- Or go to `/dev/`.

Only the addresses in `DEVELOPER_EMAILS` (`wrangler.jsonc`) can open it. Everyone else, Admins included, gets 404.

## Set up

Run the migration `migrations/013_usage_analytics.sql`, then deploy:

```bash
npm run db:migrate:usage:local   # local
npm run db:migrate:usage         # remote
```

Without the tables the app works as before and the window says the tables are missing. To stop metering, set `USAGE_METER` to `off`.

## What is measured

| Number | Source |
|--------|--------|
| Requests, server errors, wait time | The Worker (every request passes through it: `run_worker_first`) |
| Data served | `Content-Length`, or the bytes counted as they stream; before network compression |
| Data uploaded | The request's `Content-Length` |
| Database queries, rows read and written | D1's result `meta` |
| File operations (Class A / B), bytes stored by uploads | The R2 calls the Worker makes |
| Stored data | Counted on demand: table row counts, database size, and a listing of the `render-portal-files` bucket |

Code: [`src/usage-meter.ts`](../src/usage-meter.ts) (measuring), [`src/dev-analytics.ts`](../src/dev-analytics.ts) (the data), `public/dev/index.html` (the window). Plan allowances live in `public/js/dev-analytics-model.js`.

## What the meter costs

Requests within two seconds of each other are saved together: about one written row per route and person in each save, plus one per live-log entry. The meter's own writes appear under `(analytics meter)`, and the window's own requests under `/api/dev/…`. An open window reads the live log every 10 seconds and the totals every 5 minutes, pauses when hidden, and stops after 30 minutes without a click.

The account is on Workers Paid (the window's default), which includes 50 million written rows a month. The Free plan toggle shows the much tighter daily limits.

## Not covered

- Files the browser serves from its own cache.
- Other buckets (such as the factory source bucket), the Pages mirror and other apps on the account.
- Worker CPU time. Cloudflare's dashboard remains the billing record.
- Totals older than 90 days; the live log keeps the latest 500 entries.
