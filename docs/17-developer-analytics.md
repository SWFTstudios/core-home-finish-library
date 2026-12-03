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

## Hover explanations

Hover (or tab to) any tile, allowance, bar, column heading, row or section heading for a plain explanation written from the numbers on screen: what the route or table is for, what its numbers mean per request, and anything unusual. A row with an open issue shows a **!** and its hover card adds the issue and the suggested fix. Text: `public/js/dev-explain.js`.

## Issue checker and email alerts

The **Issues** card at the top lists what the checker finds, worst first, each with a suggested fix. Code: [`src/dev-issues.ts`](../src/dev-issues.ts).

| Check | Flags |
|-------|-------|
| Server errors | Any 5xx on a route in 24 hours (high at 5% or 5 errors); a spike in the last hour |
| Slow routes | Average server time 1.5 s or more (high at 5 s), 3+ requests |
| Heavy reads | 2,000+ database rows read per request (usually a full table scan) |
| Rejected calls | The same 4xx (not 401 or 404) on an API call 5+ times a day |
| Reads that write | A GET that wrote more than the session's last-seen row |
| Missing pages | 20+ 404s a day |
| The meter | Tables missing, switched off, saving nothing while people are active, or writing 80%+ of all rows |
| Silent failures | Request emails failed or skipped, sign-in codes expiring unused, empty catalog tables |
| Files | Orphaned files in `requests/` or `studio-models/` with no database row; database rows whose file is gone |
| Allowances | 75% or more of a monthly Workers Paid allowance, or of database storage |
| Piling rows | 200+ expired sessions |

An hourly cron (`triggers` in `wrangler.jsonc`) runs the same checks and emails `ISSUE_ALERT_EMAILS` through the `EMAIL` binding. Each issue is emailed once, again if it clears and comes back, and again daily while a high one stays open. Subjects start with **[Core Finish Library]**, so a mail rule can file them; each issue carries an `Issue id:` line. Opening the window never emails; **Email me these now** sends every open issue.

Set up: run migration 014 (`npm run db:migrate:issues`) so issues are remembered, then deploy. Without it the window still lists issues but the cron doesn't email. Empty `ISSUE_ALERT_EMAILS` turns emails off.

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
