# Chapter 8 — API reference

[← 07 — Deployment](07-deployment.md) · [Project book](README.md) · **Next:** [09 — Development workflow →](09-development-workflow.md)

**Plain language summary:** The configurator loads finish data from `/api/catalog`; on the live website that is a JSON file; after Phase 2 it will come from the database through the Worker.

---

## Base URL

| Environment | Base |
|-------------|------|
| Local | `http://localhost:8787` (Wrangler dev) |
| Production | Your deployed Worker URL |

All API routes are under **`/api/`**. Non-API paths serve static files from `public/`.

---

## Authentication

Everyone signs in with their **@corehome.com** email ([`src/auth.ts`](../src/auth.ts), rules in [`src/auth-policy.ts`](../src/auth-policy.ts)):

1. `/login/` posts the address to `POST /api/auth/request-code`. Only addresses ending exactly in `@corehome.com` (`ALLOWED_EMAIL_DOMAIN`) get a code.
2. A 6-digit code is emailed through the Cloudflare Email Service `EMAIL` binding, sent from `AUTH_EMAIL_FROM`. Codes expire after 10 minutes and allow 5 tries; one address can ask for 5 codes an hour, at least 30 seconds apart. Only a hash of the code is stored.
3. `POST /api/auth/verify` checks the code, creates the profile on first sign-in, and sets the `ch_session` cookie (`HttpOnly; Secure; SameSite=Lax`, 30 days). Only a hash of the session token is stored (`sessions` table).
4. New profiles go to `/welcome/` to enter their name and team, then to the Finish Library, where the walkthrough starts automatically once.

Every page, data file and API route needs a session except `/login/`, `/css/`, `/js/`, `/vendor/`, `/assets/brand/`, `/api/auth/*` and `/api/health`. Signed-out page requests redirect to `/login/?next=…`; API and data requests get **401**.

---

## Routes

### `GET /api/dev/summary` · `GET /api/dev/live` · `GET /api/dev/storage`

Developers only (`DEVELOPER_EMAILS`); everyone else gets **404**. `summary` takes `?range=24h|7d|30d`. `GET /api/me` includes `is_developer`. See [17 — Developer analytics](17-developer-analytics.md).

### `GET /api/dev/issues` · `POST /api/dev/issues/email`

Developers only. `GET` returns what the issue checker sees now (`issues` with `severity`, `title`, `detail`, `fix`, `where`, `firstSeen`) and never emails. `POST …/email` emails every open issue to `ISSUE_ALERT_EMAILS` now.

---

### `GET /api/health`

No auth required.

**Response:** `{ "ok": true, "service": "render-portal", "database": true }`

---

### `POST /api/auth/request-code` · `POST /api/auth/verify` · `POST /api/auth/sign-out`

No session required. Bodies: `{ "email" }`, `{ "email", "code" }`, none.

| Status | Meaning |
|--------|---------|
| 403 `code: "domain"` | Not an @corehome.com address |
| 429 | Too many codes or wrong tries (`retryAfter` seconds when waiting helps) |
| 400 `code: "wrong" \| "expired" \| "locked"` | Code problems |

`verify` returns `{ "profile", "needsProfile" }` and the session cookie.

---

### `GET /api/me` · `PATCH /api/me`

**Response:** `{ "profile": { "id", "email", "full_name", "team", "department", "job_title", "onboarding_completed_at", "created_at" } }`

`PATCH` accepts `full_name`, `department` (one of the listed teams) and `job_title`. Product Development, Industrial Design and Graphic Design also set `team` (PD / ID / GD), which controls who can create requests and upload renders.

### `GET /api/admin/people` · `POST /api/admin/people/:id/admin`

**Admins only** (other teams get **403**). Used by Settings → Admins.

- `GET` returns `{ "people": [{ "id", "email", "full_name", "team", "department", "last_sign_in_at", "locked" }] }`. `locked` is `true` for bootstrap admins.
- `POST` with `{ "admin": true }` grants the Admin team; `{ "admin": false }` revokes it and puts the person back on the team their department implies (or no team). Bootstrap admins cannot be revoked (**403**). Unknown ids get **404**.

Admin is never set from a department; it comes only from a bootstrap admin (see [07 — Deployment](07-deployment.md#6-profiles)) or from another Admin here.

### `GET` · `PUT` · `DELETE /api/me/appearance`

The person's saved look (see [21 — Appearance](21-appearance.md)). `GET` returns `{ "appearance": { "preset", "custom", "density" } }`, or `{ "appearance": null }` when nothing is saved. `PUT` takes `{ "preset": "midnight" | … | "custom" | null, "custom": { "bg", "ink", "accent" }, "density": "comfortable" | "compact" }`; colours must be `#rrggbb` (**400** otherwise). `DELETE` forgets it. Each person only ever reaches their own row.

### `POST /api/me/onboarding`

`{ "completed": true }` marks the Finish Library walkthrough as seen (`false` resets it).

### `DELETE /api/me/sessions`

Signs the person out on every device.

---

### `GET /api/catalog`

Boot payload for [`/configurator/`](../public/studio/index.html). All UI options (materials, finishes, graphic types) come from this response.

#### Static fallback

If D1 is not bound or a query fails, the Worker answers from the bundled [`public/api/catalog.json`](../public/api/catalog.json) and sets `X-Catalog-Source`.

#### Phase 2 (Worker + D1)

| Item | Detail |
|------|--------|
| Source | Worker handler in [`src/index.ts`](../src/index.ts) |
| Auth | Required profile (see Authentication) |
| Update | `npm run import:finishes` + `db:seed` on remote D1 |

**Query parameters:**

| Param | Description |
|-------|-------------|
| `material` | Material slug (default `stainless_steel`) |

**Today:** the Worker echoes `material` but returns **all** finishes regardless of param. **Planned (M2a):** filter finishes by `material_slug` after schema migration — [12 — Database and multi-material](12-database-multi-material.md).

**Response:**

```json
{
  "templateId": "finish_library_ak",
  "material": "stainless_steel",
  "materials": [{ "id", "slug", "label", "enabled", "sortOrder" }],
  "graphicApplicationTypes": [{ "id", "templateKey", "label", "uiLabel", "sortOrder" }],
  "finishes": [{
    "id", "slug", "name", "durabilityScore", "durabilityNotes",
    "priceBand", "costTier", "finishProcess", "hexColor",
    "compatibleGraphics": ["gfx-005", "..."]
  }]
}
```

---

### `GET /api/finishes`

**Auth:** required profile.

**Query parameters:**

| Param | Description |
|-------|-------------|
| `category` | Exact match on `finishes.category` |
| `q` | Search `name` and `description` (LIKE) |

**Response:** `{ "finishes": [ ... ] }` (full row including factory columns)

---

### Render requests

Code: [`src/requests.ts`](../src/requests.ts) (requests, comments, access), [`src/request-items.ts`](../src/request-items.ts) (items, colorways, files, follow-ups), rules in [`src/render-request-schema.ts`](../src/render-request-schema.ts) and [`src/request-access.ts`](../src/request-access.ts). The model is in [15 — Render request v2](15-render-request-v2.md).

**Access.** The preparer (`requested_by`) and Admins have `edit`; everyone else gets their department's level from `request_access` (`view` < `comment` < `edit`), or nothing. A **draft** is private to its preparer and Admins until it is submitted. A request (or anything under it) the viewer can't see answers **404**, so its existence isn't revealed. Reads need `view`, comments need `comment`, every other write needs `edit` (**403** otherwise).

**Validation.** Unknown fields, wrong types and values outside the allowed lists are **400** with a readable `error`. Drafts may leave anything blank. Every change bumps `render_requests.version` and `updated_at`.

#### `GET /api/requests`

Requests the viewer prepared, their department can see, or all for Admin; other people's drafts are left out. `?status=` filters by status. Newest change first.

**Response:** `{ "requests": [ { id, title, product_type, status, deadline, account, meeting_date, round, item_count, requested_by, access, created_at, updated_at } ] }`

#### `POST /api/requests`

Creates a request, always as a `Draft` (`status: "Submitted"` is a 400); submit with `PATCH`.

| Field | Notes |
|-------|-------|
| `title` | Required. The program or meeting name |
| `account`, `meeting_date`, `deadline`, `round`, `default_brand`, `product_type`, `notes` | Optional header fields; dates are `YYYY-MM-DD` |
| `packaging_brief` | `{ style, languages: [], brand }` |
| `status` | `Draft` only |
| `access` | `{ department: level }`; defaults to the preparer's saved defaults |
| `finishes`, `material_slug`, `graphic_id` | Optional: `finishes` is `[{ finish_id, zone }]` (`body`, `logo`), and the request gets its first item from them |

**Response:** `201` — `{ id, status, access }`

#### `GET /api/requests/:id`

**Response:** `{ request, palette, items, assets, followups, finishes, comments, my_access, can_manage_access, access? }`

- `request.packaging_brief` is an object (or `null`).
- `items` are in order, each with `variants` (each with `parts`) and `assets`; booleans are `true` / `false`; joined names such as `finish_name`, `assignee_name`, `palette_name`.
- `assets` here are the request-level files (stock example, color story); item files sit on their item. Files show `has_file` and `legacy_path`, never storage keys.
- `finishes` is the old one-product selection, kept as history.
- `access` is only returned to the preparer and Admins.

#### `GET /api/requests/:id/check`

Needs `edit`. Runs the submit check without submitting: `{ problems: [ { field, message, item_id?, variant_id? } ] }`, an empty list when it's ready. The form's review step uses it.

#### `PATCH /api/requests/:id`

Any of the header fields above, `status`, `packaging_brief`, and:

- `palette`: the whole list, in order, as `[{ id?, name, pantone, hex, finish_id }]`. Entries that keep their `id` are updated, so colorway parts that use them keep the link; entries without one are added; entries left out are deleted (their parts lose the link). The response returns the saved `palette`.
- `finishes`: replaces the old one-product selection.

Status rules: a draft leaves `Draft` only by becoming `Submitted`; only the preparer or an Admin can move a request back to `Draft`. Submitting runs the submit check on the request as it will be after the change; if it fails, nothing is saved and the answer is **422** `{ error, problems: [ { field, message, item_id?, variant_id? } ] }`.

The submit check needs the program name, account, meeting date, due date and at least one item. Each item needs a name, an arrangement, an item image or reference render (uploaded or a legacy path), and a packaging answer. When packaging is `yes` it also needs a packaging type, a packaging brand (or the request's default brand) and a dieline answer (`reuse_item` names another item, `reuse_other` says which program). Colorways need a label, and each part needs a name and a color unless `needs_help` is on. "Render in every palette color" needs a palette.

#### Items

| Route | What |
|-------|------|
| `GET /api/requests/:id/items` | All items (same shape as in the request) |
| `POST /api/requests/:id/items` | Create at the end. Any item field, plus optional `variants: [{ label, print_name, quantity, notes, parts: [...] }]`. **201** `{ item }` |
| `GET` · `PATCH` · `DELETE /api/requests/:id/items/:itemId` | Read, change any fields, delete (with its colorways and files; follow-ups stay, unlinked) |
| `POST /api/requests/:id/items/reorder` | `{ ids }` listing every item once |
| `POST /api/requests/:id/items/:itemId/duplicate` | Copy with colorways, parts and file links, named "… (copy)", placed right after. **201** `{ item, source }` |
| `POST /api/requests/:id/items/:itemId/option` | Same, kept under the same name as the next "Option N"; an unlabeled source becomes "Option 1" |
| `POST /api/requests/:id/items/:itemId/expand-palette` | `{ part? }` (default "All"): one colorway per palette color the item doesn't have yet. `{ added, item }` |

Item fields: `name`, `option_label`, `item_number`, `stock_image_id`, `category`, `is_new`, `vendor`, `dimensions`, `render_1to1`, `product_logo`, `finish_text`, `material_slug`, `finish_id`, `logo_finish_id`, `graphic_id`, `arrangement` (`single` · `lineup` · `nested` · `group`), `packaging_state` (`out` · `in` · `in_and_out`), `notes`, `render_each_palette_color`, `packaging_needed` (`yes` · `no` · `na`), `packaging_type`, `peggable`, `packaging_brand`, `dieline_status` (`have` · `need` · `reuse_item` · `reuse_other` · `mock_white`), `dieline_item_id` (another item in this request), `dieline_note`, `packaging_arrangement`, `reuse_render_note`, `status` (`Not Started` · `In Progress` · `Needs Info` · `Ready for Review` · `Approved`), `assignee_id`.

#### Colorways

| Route | What |
|-------|------|
| `POST /api/requests/:id/items/:itemId/variants` | `{ label, print_name, quantity, notes, parts }`. **201** `{ variant_id, item }` |
| `POST /api/requests/:id/items/:itemId/variants/reorder` | `{ ids }` |
| `PATCH` · `DELETE /api/requests/:id/variants/:variantId` | Change fields; `parts`, when sent, replaces the whole list in order. Returns `{ item }` |

Part fields: `part`, `color_kind` (`pantone` · `palette` · `finish` · `material`), `pantone`, `hex`, `palette_id` (this request's palette), `finish_id`, `material_text`, `needs_help`.

#### Files

| Route | What |
|-------|------|
| `GET /api/requests/:id/assets` | Request-level files (item files sit on their item) |
| `POST /api/requests/:id/assets` | **Upload:** `multipart/form-data` with `file`, `kind`, optional `item_id`, `thumb` (an image), `width`, `height`. **Server path:** JSON `{ item_id?, kind, legacy_path }`. **201** `{ id, asset }` |
| `DELETE /api/requests/:id/assets/:assetId` | Removes the file; the stored file is deleted once no duplicated item still uses it |
| `GET /api/assets/:assetId` | The file, after the same access check as its request (404 otherwise). `?size=thumb` for the thumbnail. `HEAD` and `If-None-Match` work |

Kinds: `item_image`, `reference_render`, `reference_graphic`, `stock_example`, `color_story`, `dieline`, `translation`, `delivered_render`, `snapshot`. A `snapshot` upload can send `meta`: JSON with `view`, `product`, `material`, `body`, `logo`, `graphic`, `camera` (`azimuth`, `elevation`, `zoom`) and `taken_at`. Unknown keys are dropped, it's limited to 2 KB, and files return it as `meta`.

Upload rules ([`src/request-files.ts`](../src/request-files.ts)):

- PNG, JPG, WebP, PDF, AI or EPS, **checked by the file's first bytes**, not its name or the browser's claim. SVG, HTML and anything else get **415**.
- Up to 20 MB (**413** over that); thumbnails up to 1 MB and must be images.
- Needs `edit`; the request's viewers can open files.
- Stored in R2 (`RENDERS`, `render-portal-files`) at `requests/<request id>/<asset id>.<ext>` and `…-thumb.<ext>`.
- Served with `Cache-Control: private, max-age=31536000, immutable`, `nosniff` and a sandboxing CSP. Images and PDF open inline; AI, EPS and files without a checked type download.

The browser side, [`public/js/request-files.js`](../public/js/request-files.js), takes drag and drop, paste, the file picker and the phone camera. It resizes images to 2400px with a 480px thumbnail before upload (re-encoding also drops phone location data) and shows legacy server paths as text with a Copy button.

#### Follow-ups

| Route | What |
|-------|------|
| `GET` · `POST /api/requests/:id/followups` | `{ what, item_id?, owner_id?, due_date? }`; `what` is required |
| `PATCH` · `DELETE /api/requests/:id/followups/:followupId` | Any field, plus `done: true / false` (sets `done_at`) |

#### Status and assignment (phase 5)

`PATCH /api/requests/:id/items/:itemId` with `status` or `assignee_id` follows the rules in `src/request-status.ts`; a change the viewer may not make is a **403** with the reason. The response includes `request_status` when the request's status changed with it. `GET /api/requests/:id` adds `my_role` (`preparer`, `renderer`, `commenter` or `viewer`) and `request.display_status` (`In Review`, `Archived`, or the stored status). `PATCH /api/requests/:id` with `{ archived: true | false }` (preparer only) archives a request. The list adds `archived_at`, `approved_count`, `ready_count` and `needs_info_count`.

#### People and notifications (phase 11)

| Route | Who | What |
|-------|-----|------|
| `GET /api/requests/:id/people` | `view` | Who the request was sent to by name: `[{ email, level, full_name, department, has_signed_in }]` (also in `GET /api/requests/:id` as `people`) |
| `PUT /api/requests/:id/people` | Preparer or Admin | `{ people: [{ email, level? }] }` replaces the list (level defaults to `edit`; only company addresses). On a submitted request, newly added people are emailed |
| `GET /api/people?q=` | Signed in | Find people by name or email (up to 20) for choosing who gets a request |
| `GET /api/notifications` | Signed in | Your latest 50 notifications and how many are unread (`?count=1` for just the count) |
| `GET /api/inbox` | Signed in | Your inbox in one call: `{ requests, assigned, questions, waiting, notifications, unread }`, limited to requests you can open (archived ones left out) |
| `POST /api/notifications/read` | Signed in | `{ ids: [...] }` or `{ all: true }` |

The request list adds `sent_to_me`, and its `access` is the higher of your department's and your own.

#### Updates after sending (phase 14)

Once a request is submitted, edits still save to the one shared request straight away. Each save to the request, its items, colorways or files records what changed (field, before, after) until someone sends an update. Status and assignment changes aren't recorded here; they have their own notifications.

| Route | Who | What |
|-------|-----|------|
| `GET /api/requests/:id/changes` | `view` | `{ pending, recipients, updates }`. `pending` (editors only): changes nobody has been told about, each with a `line` in words; changing something back drops it. `recipients`: how many people an update goes to. `updates`: the last 30 sent, newest first, each `{ id, note, sent_at, sent_by_name, change_count, notified, lines }` |
| `POST /api/requests/:id/updates` | `edit` | `{ note? }` (up to 1,000 characters). Stamps the pending changes and notifies everyone linked to the request (the preparer, the people it was sent to, and anyone assigned an item), except the sender, by email and in their inbox (kind `updated`). 400 on a draft, or with no changes and no note |

#### Comments and access

| Route | Who | What |
|-------|-----|------|
| `POST /api/requests/:id/comments` | `comment` | `{ body, item_id?, needs_info? }`, up to 2,000 characters; `needs_info` asks PD for an answer |
| `PATCH /api/requests/:id/comments/:commentId` | `comment` | `{ resolved: true \| false }` marks a question answered |
| `PUT /api/requests/:id/access` | Preparer or Admin | `{ access: { department: level } }` replaces it |
| `GET` · `PUT /api/me/request-access` | Signed in | The preparer's saved defaults for new requests |

---

### Feedback notes

`POST /api/feedback` (any signed-in person) takes a multipart form: `title`, `details`, `kind` (`bug`, `idea`, `confusing`, `other`), `page_path`, `page_title`, `viewport` and up to 6 `files` (PNG, JPG or WebP, 10 MB each). It saves the note, files the images in R2 under `reviews/feedback/` and emails `FEEDBACK_EMAILS`. Answers **201** `{ ok, id, files, emailed }`; **400** for a missing title, **413** / **415** for a file that is too large or not an image, **429** after 20 notes in an hour.

For developers only (404 for everyone else): `GET /api/dev/feedback?status=&page=` lists notes with their files and counts by status, `PATCH /api/dev/feedback/:id` sets `status` (`new`, `reviewed`, `planned`, `done`, `wontfix`) and `review_note`, and `GET /api/dev/feedback/files/:id` serves one attached file. See [Feedback notes](19-feedback-notes.md).

### Folders

`/api/folders` ([`src/folders.ts`](../src/folders.ts)) holds each person's saved configurator looks (material, body finish, logo finish, graphic). Folders are private to their owner; anyone else's folder answers 404.

| Route | What |
|-------|------|
| `GET` · `POST /api/folders` | List (with item count and cover) · create `{ name }` (up to 50 folders) |
| `GET` · `PATCH` · `DELETE /api/folders/:id` | Folder with its looks · rename · delete |
| `POST /api/folders/:id/items` | Save a look `{ material_slug, finish_id, logo_finish_id?, graphic_id?, notes? }`; saving the same look twice is a no-op |
| `DELETE /api/folders/:id/items/:itemId` | |

---

### Studio models

`/api/models` ([`src/models.ts`](../src/models.ts), file rules in [`src/model-files.ts`](../src/model-files.ts)) is the Studio's shared model library ([16 — Studio](16-studio.md)). Everyone signed in can open and save models; only the person who saved one, or an Admin, can rename it, save its scene, change its thumbnail or delete it (**403** otherwise). Files are stored in the `RENDERS` R2 bucket under `studio-models/<id>/`. Run migration `012_studio_models.sql` (`npm run db:migrate:studio`) before deploying.

| Route | What |
|-------|------|
| `GET /api/models` | Every saved model, newest first (no scenes): `id`, `name`, `format`, `entry`, `entry_url`, `files_base`, `files`, `total_bytes`, `thumb_url`, `created_by_name`, `can_edit` |
| `POST /api/models` | Save a model. Multipart: `file` × n, `paths` (JSON list, one relative path per file, e.g. `textures/base.png`), `name`, `entry` (the file to open), optional `scene` (JSON) and `thumb` (PNG / JPEG / WebP under 1 MB). Up to 64 files and 95 MB in all. Each file's type is checked by its bytes: GLB, glTF 2.0, USDZ, FBX, OBJ, STL, PLY and their `.bin`, `.mtl`, PNG, JPEG, WebP and KTX2 textures; anything else is **415** |
| `GET` · `PATCH` · `DELETE /api/models/:id` | One model with its saved `scene` · rename `{ name }` and / or save `{ scene }` (JSON object under 256 KB) · delete it and its files |
| `GET /api/models/:id/files/<path>` | A file of the model; only paths recorded for it. Relative URIs inside a glTF resolve here, so the browser's loader fetches buffers and textures directly. `private, immutable` cache, `ETag`, sandboxed |
| `GET` · `PUT /api/models/:id/thumb` | The thumbnail · replace it (raw image body) |

---

### `POST /api/renders/upload` (retired)

Answers **410**. It didn't check the request or the uploader's access. Delivered renders go through `POST /api/requests/:id/assets` with `kind=delivered_render`; renders uploaded the old way were copied into request files by migration `007_request_files.sql`.

---

## Planned routes (catalog + 3D)

**Not implemented yet** — documented for Phase 3+ in [12 — Database and multi-material](12-database-multi-material.md) and [13 — 3D preview pipeline](13-3d-preview-pipeline.md).

| Route | Purpose |
|-------|---------|
| Zone map per model | Mesh → zone (`body`, `logo`, …) assignment so the configurator can use a saved Studio model as a material's hero product |

Model upload and storage is live as [Studio models](#studio-models).

---

## Error format

JSON errors use `{ "error": "message" }` with appropriate HTTP status.

---

## Client usage

[`public/js/app.js`](../public/js/app.js) wraps `fetch("/api/...")` for the scaffold UI. New UI should reuse these endpoints until the API evolves.

---

[← 07 — Deployment](07-deployment.md) · **Next:** [09 — Development workflow →](09-development-workflow.md)
