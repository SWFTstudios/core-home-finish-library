# Chapter 18 — SWFT operating model

SWFT is the software-factory loop: turn a clear intent into a checked release, then use the evidence from that release to improve the next run. For the Finish Library, this is a lightweight operating model—not a requirement to split the app into microservices.

## The loop

| Responsibility | Finish Library implementation | Required evidence |
|---|---|---|
| Intent | A request to add or change a finish, model, brand rule, team workflow, or report | A short issue with owner, audience, and acceptance criteria |
| Context | Repository docs, D1 schema/migrations, catalog data, Figma references, Cloudflare bindings, and the current workbook | Links to the source files and the affected records |
| Orchestration | GitHub issue/PR, migration order, release plan, and the hourly cron | A plan that names what can stop the run and who handles exceptions |
| Execution | Cloudflare Worker + Static Assets, D1, R2, browser UI, and the Sheets mirror | A reproducible branch or commit; no manual production-only data edits |
| Verification | Typecheck, lint, tests, deploy dry-run, route checks, screenshot review, D1 reconciliation, and workbook checks | CI result plus a human-readable “what changed / what to do if it fails” note |
| Delivery | Reviewed PR merged to `main`, Worker deployment, migration record, and release note | A commit SHA, deployment result, and migration status |
| Learning | `operations_snapshots`, developer issues, email alerts, Sheets charts, and a follow-up issue | One next action or an explicit “no action needed” decision |

## Scaling rules

1. **D1 is the source of truth.** The Google Sheet is a readable reporting mirror and may be rebuilt from D1 snapshots. Never edit the Sheet to repair catalog or request data.
2. **One migration per durable schema change.** Apply local first, run the focused tests, then apply the numbered migration remotely before deploying code that depends on it.
3. **Every new entity gets an owner and an identifier.** Finishes, models, brands, teams, and reporting measures must have stable IDs/slugs so imports and snapshots are upsert-safe.
4. **Every scheduled job is idempotent.** The hourly snapshot upserts by UTC hour. A retry must not duplicate rows or send a second source-of-truth write.
5. **People see action before technical detail.** `/dev/` starts with overall health, issues, plain-language fixes, and readable totals. Technical tables are opt-in.
6. **Add capacity only when evidence asks for it.** Keep the modular monolith while the current Worker/D1/R2 boundaries are sufficient. Introduce Queues or Workflows when a measured job needs buffering, retries, or multi-step durability.

## Reporting path

```text
Worker cron (hourly)
  -> issue checks and email alerts
  -> D1 operations_snapshots (authoritative history)
  -> optional Apps Script webhook
  -> Google Sheet Current + Snapshots + charts
  -> human review / next action
```

The Worker catches reporting failures so a Sheet outage never interrupts the Finish Library. D1 retains the snapshot for replay and backfill.

## Secure setup checklist

1. Apply migration 015 (`npm run db:migrate:operations`) and deploy the Worker.
2. Open the imported Google Sheet **Core Finish Library Operations** and bind `scripts/google-sheets-report.gs` as an Apps Script.
3. Set Apps Script properties `REPORT_WEBHOOK_TOKEN` and (when the script is not bound) `REPORT_SPREADSHEET_ID` to the Sheet ID.
4. Deploy the script as a Web App that executes as the owner. Keep access restricted to the intended company audience.
5. Store the Web App URL and the same token as Worker secrets:

   ```bash
   npx wrangler secret put REPORT_WEBHOOK_URL
   npx wrangler secret put REPORT_WEBHOOK_TOKEN
   ```

6. Run the Apps Script `installReportingWorkbook()` once, then verify the next hourly snapshot appears in `Snapshots` and updates `Current`.
7. If the webhook is unavailable, use `/api/dev/report.csv?days=30` to backfill the Sheet without changing D1.

## Ownership

- **Product / design:** finish definitions, models, brands, and visual acceptance.
- **Developer / IT:** migrations, Worker/R2/D1 bindings, cron, CI, and incident fixes.
- **All teams:** report the user-visible outcome, not just the implementation detail.

