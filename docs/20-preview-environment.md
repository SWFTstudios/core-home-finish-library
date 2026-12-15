# Chapter 20 — Preview environment (test database)

[← 19 — Feedback notes](19-feedback-notes.md) · [Project book](README.md) · **See also:** [07 — Deployment](07-deployment.md)

**Plain language summary:** Every branch can get its own preview website. Previews now run against a separate **test database** and **test file bucket**, with made-up test accounts, so people can sign in and try new features without touching real requests, files, or people's inboxes. Production is unchanged.

---

## What exists

| Piece | Production | Previews (test) |
|-------|------------|-----------------|
| Database (binding `DB`) | `render-portal-db` | `render-portal-db-staging` (id `56214478-0b3d-4e33-bb38-b7fad483e994`) |
| Files (binding `RENDERS`) | `render-portal-files` | `render-portal-files-staging` |
| `ENVIRONMENT` setting | `production` | `preview` |
| Who gets email | Staff, as designed | Only the address in `PREVIEW_EMAIL_TO` |
| Hourly issue-check emails and cron | On | Off (crons never run on previews) |

The test settings live in the `previews` block of [`wrangler.jsonc`](../wrangler.jsonc). A Preview does **not** inherit production settings, so that block repeats what a Preview needs and points it at the test resources. [`test/preview.test.ts`](../test/preview.test.ts) fails if that block is ever pointed at the production database or bucket.

## Safety rules (built in)

1. **No production data.** Previews bind only the staging database and bucket. The setup script talks to the staging database only, through [`wrangler.staging-db.jsonc`](../wrangler.staging-db.jsonc).
2. **Email is fenced.** On a preview, [`src/preview.ts`](../src/preview.ts) wraps the email binding so only `PREVIEW_EMAIL_TO` (currently the project owner) is ever emailed. Everyone else is skipped without an error, so a notification to a real colleague can't leave a preview. Feedback-note emails still reach the owner. Issue-alert emails are off.
3. **Test sign-in needs no inbox.** On a preview, `test.*` and `demo.*` addresses see their 6-digit code on the sign-in page instead of an email. Real colleague addresses get nothing on a preview (their email is skipped), so they can't sign in there by accident.

## Test accounts

All are made-up `@corehome.com` addresses that exist only in the test database.

| Address | Team | Use it to |
|---------|------|-----------|
| `test.admin@corehome.com` | Admin | Manage people, see everything |
| `test.developer@corehome.com` | Admin, developer | Open `/dev/` (usage, issues, feedback review) |
| `demo.pd1@corehome.com`, `demo.pd2@corehome.com` | PD | Send render requests |
| `demo.id1@corehome.com`, `demo.id2@corehome.com` | ID | Pick up and assign requests |
| `demo.gd1@corehome.com` | GD | Graphic design side |
| `demo.viz1@corehome.com`, `demo.sales1@corehome.com` | none | Other departments |

**To sign in:** open the preview URL, enter one of the addresses, press send. The code shows under the form ("Test sign-in … your code is 123456"). Enter it. Use a second browser profile to play two people at once.

The project owner's real address can also sign in on a preview: the code is emailed because `PREVIEW_EMAIL_TO` allows it.

## Setting up or refreshing the test database

Already done once (schema, migrations 004 to 016, the 160-finish catalog, and the test accounts). To rebuild or reload:

```bash
npx wrangler login               # or set CLOUDFLARE_API_TOKEN
npm run db:staging:reseed        # reload catalog + test accounts (safe to repeat)
npm run db:staging:setup         # empty database only: schema, migrations, seed
```

The schema file already contains migrations 002 and 003, so the script applies 004 onward. **When you add a new migration**, add it to the loop in [`scripts/setup-staging-db.sh`](../scripts/setup-staging-db.sh) and apply it to the staging database before previewing a branch that needs it:

```bash
npx wrangler d1 execute render-portal-db-staging -c wrangler.staging-db.jsonc --remote --file=migrations/017_something.sql
```

To start over, delete the database in the dashboard (Storage & databases, D1), create `render-portal-db-staging` again, put the new id in both `wrangler.jsonc` (`previews.d1_databases`) and `wrangler.staging-db.jsonc`, then run `db:staging:setup`.

## Dashboard steps for preview builds (owner only)

These are Cloudflare dashboard settings, so they are yours to change. Labels can shift slightly as Cloudflare updates the dashboard.

1. Open **Workers & Pages**, then **core-home-finish-library**, then **Settings** and **Builds**.
2. Under **Branch control** (Previews Base), make sure **Builds for non-production branches** (preview builds) is **on**.
3. Set the **Preview command** to `npx wrangler preview`. If it says `npx wrangler versions upload`, change it: that command makes a Version URL that uses the *production* resources and ignores the `previews` block, which is why previews showed no database. Leave the **Deploy command** (production) as `npx wrangler deploy`.
4. Save. Don't add bindings or variables in the dashboard's Preview settings; the `previews` block in `wrangler.jsonc` is the single source of truth, and Wrangler uses the file from the branch being previewed.
5. Push a branch (or a commit to this one). Open the build under **View build history**, then find the URL in the Worker's **Previews** list. Sign in with a test account.
6. **Recommended:** require sign-in on preview URLs with Cloudflare Access (Zero Trust, Access, Applications; protect `*-core-home-finish-library.<your-subdomain>.workers.dev` or just this Worker's Previews; allow your company addresses). Preview URLs are public by default, and the test sign-in page shows codes to anyone who types a `test.*` address. There is no real data behind it, but it's still better closed.

Because a Preview reads `previews` from the branch it builds, a branch only gets the test database once it contains this configuration. Branches cut from this one have it; `main` gets it when this work is merged up.

## Merge order

This work sits on top of the feedback widget branch: feature branch, then the feedback branch (PR #49), then `main`. Nothing here changes production until that last merge, and even then production keeps its own top-level bindings.

## Known limits

- A real colleague's address can't sign in on a preview, by design.
- Files uploaded on a preview go to the staging bucket and are not cleaned up automatically.
- Links inside emails sent from a preview use `APP_ORIGIN`, which is not overridden for previews, so they point at production.
- The Preview command and Access rule live in the dashboard, not in this repository.
