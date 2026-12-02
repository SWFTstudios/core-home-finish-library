# Chapter 15 — Render request v2: from the PowerPoint deck to a structured request

[← 14 — Visualize parity](14-solidworks-visualize-parity.md) · [Project book](README.md)

**Plain language summary:** Today PD asks ID for renders with a PowerPoint deck: a cover slide, an optional packaging brief, then one slide per item with the same 13 labels. This chapter maps every field in that deck into a structured model, records what the app already has, and sets the data model and build phases for replacing the deck with a request inside the Finish Library: a PD request form, a mobile-first read view for ID, status tracking per item and a PDF export.

**Status:** Phases 0 to 5 are built: the spec, the data model and API, images and files, the PD request form (`/requests/new`), the read view (`/requests/:id`) and item statuses, assignment and comments. Phases 11 (sending to people, notifications and invites), 12 (the inbox, `/inbox/`), 13 (3D snapshots) and 6 (the PDF export, first version) are built too. Still open: a server-made PDF through Cloudflare Browser Rendering (Phase 6, second step), importing old decks (Phase 7), monday.com (Phase 8), and folder sharing and share links (Phases 9 and 10).

**Source:** two real render-request decks that use the identical slide template (a 56-slide cleaning and organization program and a 43-slide gadgets line review template). Because both use the same template, these fields are the standard, not one person's habit. No customer names, real decks or server paths are stored in this repository; fixtures use made-up programs.

---

## What the deck looks like today

1. **Cover slide:** four boxes for due date, meeting or program name, account and meeting date.
2. **Packaging brief:** only in some decks. Packaging style, a stock example, packaging brand, packaging language and a color story.
3. **Item slides:** one per item (55 and 42 in the two decks), each showing all 13 labels whether they apply or not.
4. **Footer:** a date and slide number on every slide.

## Field map

Type key: text, long text, date, select, multi-select, yes/no, image, file, user, color (Pantone code, palette color, Finish Library finish or material). "Implied" means the deck has no label for it but people write it in anyway. The **Column** field shows where each one lands in the [data model](#data-model).

### Request header (once per request)

| Field | Type | Required | Example (paraphrased) | Column | Notes |
| --- | --- | --- | --- | --- | --- |
| Program / meeting name | text | Yes | A cleaning and organization program; a gadgets line review | `render_requests.title` | Round is buried in the name today |
| Account | select + other | Yes | The retailer the program is for | `render_requests.account` | |
| Meeting date | date | Yes | Early April | `render_requests.meeting_date` | When renders are presented |
| Due date | date | Yes | Late March | `render_requests.deadline` | The template's footer date is an auto-updating PowerPoint field, so it can't be trusted |
| Round | number | No | 2 | `render_requests.round` | Implied, from the program name |
| Preparer (PD) | user | Auto | | `render_requests.requested_by` | Already stored |
| Default brand | select | No | Core Kitchen | `render_requests.default_brand` | Implied: every item repeats the same brand in Logo and Packaging Brand |
| Program palette | repeating: name, Pantone, hex | No | 5 to 7 named colors, like "Crepe 5035 C" | `request_palette` | Implied: items say "render in each pantone", which only works against a program palette. Today it's a server path to a JPEG |

### Packaging brief (once per request, optional)

| Field | Type | Required | Example (paraphrased) | Column | Notes |
| --- | --- | --- | --- | --- | --- |
| Packaging style / concept | long text | No | Printed items carry their artwork onto the packaging | `packaging_brief.style` | |
| Stock example | image | No | Photo of an existing pack in that style | `request_assets` kind `stock_example` | Pasted image |
| Packaging brand | select | No | Core Kitchen | `packaging_brief.brand` | Same as default brand |
| Packaging language | multi-select | No | French | `packaging_brief.languages` | |
| Color story | image or file | No | Server path to a JPEG | `request_assets` kind `color_story` | Fold into the program palette |
| Promised follow-ups | repeating: what, by when | No | Translation and dielines to follow next Wednesday | `request_followups` | Implied: written in free text, never tracked |

### Per item (repeats, 1 to 60 per request)

| Field | Type | Required | Example (paraphrased) | Column | Notes |
| --- | --- | --- | --- | --- | --- |
| Item name | text | Yes | 4-pack mini push LED lights | `name` | Slide title, all caps today |
| Option label | text | No | Option 1, Option 2 | `option_label` | Implied: options are whole duplicated slides |
| Item number | text | No | A 5-digit item number | `item_number` | Implied: unlabeled numbers in spare boxes |
| Stock image ID | text | No | A 9 to 10 digit number on pattern slides | `stock_image_id` | Implied; likely a stock-art reference, confirm with PD |
| Category / segment | select | No | Baking, healthy eating, ecom | `category` | Template only, written in Notes |
| New item | yes/no | No | "NEW" | `is_new` | In Notes |
| Vendor / factory | text | No | The factory name | `vendor` | In Notes; internal (see open questions) |
| Dimensions | text (per component) | No | About 6 x 3.4 x 1.8 in | `dimensions` | In Notes, often several parts |
| Render at 1:1 | yes/no | No | "Will need to be rendered 1:1" | `render_1to1` | In Notes |
| Logo on product | select | No | Brand name or n/a | `product_logo` | |
| Finish for all renders | text + library finish | No | Clear glass with a colored PP top; bamboo; stainless | `finish_text`, `material_slug`, `finish_id`, `logo_finish_id`, `graphic_id` | Where the Finish Library plugs in |
| Layout | multi-select | Yes | Single, lineup, nested, group, in and out of packaging | `arrangement` + `packaging_state` | Mixes two ideas today; split into arrangement and packed / unpacked |
| Item image | image (1 to 3) | Yes | "Paste item image here" | `request_assets` kind `item_image` | Most slides hold server paths to old renders instead (`legacy_path`) |
| Reference graphic | image | No | Pattern artwork | `request_assets` kind `reference_graphic` | Patterned items only |
| Notes / render instructions | long text | No | Render in each pantone; lid slightly open | `notes` | Holds most of the real instructions today |
| Packaging needed | yes / no / n/a | Yes | | `packaging_needed` | |
| Packaging type | select + peggable | If packaging | Belly band, backer card, trap blister, window box, header card, hang tag, shrink wrap with sticker | `packaging_type`, `peggable` | About 14 values seen; "(Peggable)" added as text today |
| Packaging brand | select | If packaging | | `packaging_brand` | Same as default brand |
| Dieline | select + reference | If packaging | Have it; need it; reuse from another item; reuse another program's; mock white pack | `dieline_status`, `dieline_item_id`, `dieline_note` | Answers are inconsistent today |
| Packaging arrangement | text | No | Lay the small skimmer on the large one | `packaging_arrangement` | In Notes |
| Reuse an existing render | yes/no + path | No | Already rendered, save a copy with this line review | `reuse_render_note` | Implied |

### Per colorway or set (repeats inside an item)

The box labeled "Duplicate information for multiple renders in a lineup" holds a variable list: Colorway 1, 2, 3 or Set 1, 2 or Basket 1, 2, each naming colors per part.

| Field | Type | Required | Example (paraphrased) | Column | Notes |
| --- | --- | --- | --- | --- | --- |
| Variant label | text | Yes | Colorway 1; Set 3; Basket 2 | `request_variants.label` | Often left as blank placeholders |
| Print / pattern name | text | No | Print: Wavecrest | `request_variants.print_name` | |
| Part | text | Yes | Handle, basket, base, stem, petals | `request_variant_parts.part` | |
| Color for the part | color | Yes | 4155 C; Warm Gray 7 C; white; bamboo; gold | `color_kind` + `pantone` / `hex` / `palette_id` / `finish_id` / `material_text` | |
| Needs help choosing | yes/no | No | "Need help selecting an accent pantone" | `request_variant_parts.needs_help` | Implied: ID is asked to pick |
| Quantity in render | number | No | 6 pieces, one in each palette color | `request_variants.quantity` | |
| Render in every palette color | yes/no | No | "Please render in each pantone" | `request_items.render_each_palette_color` | A shortcut that expands into one variant per palette color |

## Pain points the new layout fixes

- **Server paths instead of images:** most item slides list office server paths, not pictures. They don't open on a phone or off the network, and the PDF export breaks them across lines.
- **Same 13 labels on every slide:** many boxes are n/a or empty, so ID scans dozens of near-identical slides to find what changed.
- **Instructions hide in Notes:** colors, scale, vendor, dimensions and "help me pick" requests all sit in one free-text box. Colorway boxes are often blank placeholders.
- **Overflow slides:** some slides have no title, because a colorway list didn't fit on the item's slide.
- **Options as copies:** each option is a duplicated slide, so one change has to be made in every copy.
- **No tracking:** no status, owner or due date per item; promised follow-ups like dielines live in a sentence.
- **Unreliable dates and answers:** the template date updates itself, and yes/no answers vary (yes, Yes, n/a, N/a, "No - Need").

---

## What exists today

A request today is **one product with body and logo finishes**. The deck needs a request that holds many items, each with its own colorways, images and packaging.

### Tables a request touches

| Table | Defined in | What it holds | Notes for v2 |
| --- | --- | --- | --- |
| `render_requests` | [`schema.sql`](../schema.sql), [`005_folders.sql`](../migrations/005_folders.sql) | `id`, `title`, `product_type`, `requested_by`, `status`, `notes`, `deadline`, `material_slug`, `graphic_id`, timestamps | `status` has a `CHECK` limited to `Draft`, `Submitted`, `In Progress`, `Delivered`, `Revision Requested`. SQLite can't alter a `CHECK`; see [decision 3](#decisions-from-recon) |
| `request_finishes` | `schema.sql` | `request_id`, `finish_id`, `zone` (`body`, `logo`), `notes` | No `ON DELETE CASCADE`. Becomes legacy after the backfill |
| `renders` | `schema.sql` | Delivered files: `request_id`, `uploaded_by`, `file_url` (R2 key), `version` | Overlaps with `request_assets` kind `delivered_render` |
| `request_access` | [`004_request_access.sql`](../migrations/004_request_access.sql) | Per department `view` / `comment` / `edit` | Reused as-is for every v2 route |
| `profile_request_access_defaults` | `004_request_access.sql` | The preparer's saved access defaults | Reused as-is |
| `request_comments` | `004_request_access.sql` | `request_id`, `author_id`, `body` | Gets a nullable `item_id` in Phase 5 |
| `profiles` | `schema.sql`, [`003_auth.sql`](../migrations/003_auth.sql) | `team` (PD / ID / GD / Admin), `department` | Assignee and follow-up owner point here |
| `finishes`, `material_types`, `graphic_application_types` | `schema.sql` | The catalog | Items and colorway parts point here |
| `folders`, `folder_items` | `005_folders.sql` | Saved looks: material, body finish, logo finish, graphic | Source for "Request renders" from a folder |

### Routes a request touches

| Route | Code | Who | Notes |
| --- | --- | --- | --- |
| `GET /api/requests` (`?status=`) | [`src/requests.ts`](../src/requests.ts) | Signed in; only requests the viewer prepared, their department can see, or all for Admin | |
| `POST /api/requests` | `src/requests.ts` | Signed in | `Draft` or `Submitted` only; `finishes` as `{ finish_id, zone }`; access from the body or the preparer's defaults |
| `GET /api/requests/:id` | `src/requests.ts` | `view` | Returns request, finishes, comments, `my_access`, `can_manage_access`. **No page uses it yet** |
| `PATCH /api/requests/:id` | `src/requests.ts` | `edit` | Title, product type, notes, deadline, status, finishes |
| `POST /api/requests/:id/comments` | `src/requests.ts` | `comment` | |
| `PUT /api/requests/:id/access` | `src/requests.ts` | Preparer or Admin | |
| `GET`/`PUT /api/me/request-access` | `src/requests.ts` | Signed in | Saved defaults (settings page) |
| `/api/folders…` | [`src/folders.ts`](../src/folders.ts) | Owner only | No folder page or picker wiring yet |
| `POST /api/renders/upload` | [`src/index.ts`](../src/index.ts) | `team` ID or Admin | Writes R2 `RENDERS` at `renders/<requestId>/…`. **Does not check the request exists or that the uploader has access to it**, and nothing reads the files back |

Access rules live in [`src/request-access.ts`](../src/request-access.ts) (pure, unit tested in [`test/request-access.test.ts`](../test/request-access.test.ts)): the preparer and Admins have `edit`, everyone else gets their department's level, and a request the viewer can't see answers **404**.

### Pages

| Page | What it does | Gap |
| --- | --- | --- |
| [`/request.html`](../public/request.html) + `bindRequestPage` in [`app.js`](../public/js/app.js) | Pick finishes from a grid, title / product type / deadline / notes, access editor; submits straight as `Submitted` | One product only; no draft, no detail page |
| Configurator "Create render request" ([`configurator.js`](../public/js/studio/studio-look.js)) | Opens `/request.html?body=<id>&logo=<id>` | Material and graphic aren't carried over |
| [`/dashboard.html`](../public/dashboard.html) + [`dashboard-stats.js`](../public/js/dashboard-stats.js) | Request table, tiles (Open, In progress, Due soon, Delivered) | Rows don't link anywhere; "Due soon" is 7 calendar days |
| [`folder-picker.js`](../public/js/folder-picker.js) | Written, not wired | No `/folders/` page |

### Storage

- **D1** `render-portal-db` (binding `DB`).
- **R2** `render-portal-files` (binding `RENDERS`): delivered renders today.
- **R2** `core-home-finish-source`: the private factory Finish Library dump from [chapter 14](14-solidworks-visualize-parity.md). Not bound to the Worker, and it holds client-tagged files.

### The closed PR #10 branch (`feature/folders-and-requests`)

Checked for reuse:

- **PDF export** (`public/js/render-request-pdf.js`, `public/css/render-request-pdf.css`): builds an off-screen DOM and rasterizes it with **html2pdf.js loaded from a CDN**. Don't reuse the approach: it turns text into images (large, blurry, not searchable) and adds a third-party script to a signed-in page. The small helpers (`escapeHtml`, `formatDate`, `slugifyFilename`) and the header / finish-table layout are worth copying into the Phase 6 print stylesheet.
- **Request detail page** (`public/request-detail.html`): single-product layout, superseded by the Phase 4 read view.
- **Migrations clash:** its `004_render_request_spec.sql` and `005_user_folders.sql` reuse numbers that `main` already has (`004_request_access`, `005_folders`), and its `graphic_application_id` duplicates `main`'s `graphic_id`. Don't revive them. The next free migration number is **006**.

---

## Decisions from recon

These adjust the build plan where the code says something different. Phase 1 follows them unless PD / WD decide otherwise.

1. **Reuse columns that already exist instead of adding twins.** Program name is `title` (already `NOT NULL`), due date is `deadline`, preparer is `requested_by`, and `status` already exists. `product_type` moves to the item level (`request_items.category`) and stays on the request for old rows.
2. **Items point at finishes by id, not slug.** Finish slugs are only unique per material (`UNIQUE (material_slug, slug)`), and `folder_items` already uses ids. Items carry `material_slug`, `finish_id`, `logo_finish_id` and `graphic_id`, which is also what the backfill and "Request renders from a folder" need. Colorway parts with `color_kind = finish` use `finish_id`.
3. **Statuses keep the existing title-case values, and the request table isn't rebuilt.** The dashboard, `dashboard-stats.js` and the `status-pill` CSS key off `Draft`, `Submitted`, `In Progress`, `Delivered`, `Revision Requested`. Rebuilding `render_requests` to change its `CHECK` is risky on D1: with foreign keys on, dropping the old table cascades into `request_access` and `request_comments`. Phase 5 instead adds `archived_at` (archived is a flag, not a step) and works out "In review" from item statuses. If a real `In Review` request status is still wanted, it's a separate, tested table-rebuild migration.
4. **Files go in the existing `RENDERS` bucket** (`render-portal-files`) under `requests/<request_id>/…`. `core-home-finish-source` stays the factory dump: it isn't bound to the Worker and it holds client-tagged files.
5. **`renders` and `POST /api/renders/upload` fold into `request_assets`.** Phase 2 copies `renders` rows into `request_assets` as `delivered_render` and makes the old route check request access (or retires it). Every asset read goes through the request's access check.
6. **Drafts become private to the preparer.** Today a draft is visible to every department in `request_access` as soon as it's saved. v2 hides `Draft` requests from everyone but the preparer and Admins in `GET /api/requests` and `GET /api/requests/:id` until submitted. This changes current behavior, so it gets its own test.
7. **Item routes live in a new module** (`src/request-items.ts`) that `handleRequestsApi` calls after it has resolved the request and the viewer's level, so access is checked in one place.
8. **Page routes need a Worker rewrite.** Assets use `html_handling: "none"`, so `/requests/:id` and `/requests/:id/items/:itemId` must be rewritten in `src/index.ts` to one static shell (for example `public/requests/index.html`).
9. **"Due soon" changes** from 7 calendar days to 3 business days in Phase 5, as the build plan asks. `summarizeRequests` is pure and already tested, so the change is a test update.

### Settled while building phase 1

- **A draft leaves `Draft` only by being submitted**, so nobody can skip the submit check by jumping to `In Progress`. Only the preparer or an Admin can move a request back to `Draft`.
- **The one-product form still submits directly.** `/request.html` posts `status: "Submitted"` with `finishes`; that path keeps working, isn't checked against the v2 rules, and creates one item the way the backfill does. It goes away when phase 3 replaces the form.
- **Phase 1 records legacy server paths as files** (`POST /api/requests/:id/assets` with `legacy_path`), so a request can be submitted before uploads exist. Phase 2 adds uploads to the same route.
- **Follow-ups outlive their item:** deleting an item unlinks its follow-ups instead of deleting them.
- **Duplicates share files.** A duplicated item gets new file rows that point at the same stored file, so phase 2 must only delete a file from R2 when no row still points at it.
- **Route tests run on Node's built-in SQLite** ([`test/helpers/d1-sqlite.ts`](../test/helpers/d1-sqlite.ts)) with the real `schema.sql` and migrations, so `src/` imports use `.ts` extensions (`allowImportingTsExtensions` in `tsconfig.json`).

### Settled while building phase 2

- **Files use the existing `RENDERS` bucket** (`render-portal-files`) under `requests/<request id>/`; nothing new to set up.
- **Types are checked by their first bytes.** SVG is refused outright, because it can carry script.
- **`POST /api/renders/upload` is retired (410).** No page used it. Migration 007 copies its `renders` rows into `request_assets` as `delivered_render`. Those old files have no checked type, so they download instead of opening in the browser.
- **The browser re-encodes every image**, not only large ones, so phone photos lose their location data. Images that may be transparent stay WebP (PNG where the browser can't write WebP); photos become JPEG. Pasted images and camera shots, which arrive named "image", get a dated name.
- **Thumbnails are what lists load.** The full file only loads when someone opens it.
- **Not tested on a real phone.** The camera and photo picker were checked in a 360px touch emulation, not on a device.

### Settled while building phase 3

- **One page, five steps:** `/requests/new` and `/requests/:id/edit` serve `public/requests/edit.html` (a Worker rewrite). The URL hash keeps the step, the open item and the section (`#step=items&item=…&section=packaging`), so reloading, sharing a link to it, or following a review problem lands in the right place.
- **The draft is created once it has a name**, and every later change autosaves after a 0.6 s pause. Saves to the same target go one at a time, and failed saves retry on their own; anything still waiting is sent with `keepalive` as the page closes. The logic is in `public/js/request-form-model.js` (tested).
- **Requests can only be created as drafts.** `POST /api/requests` with `status: "Submitted"` now answers 400. The old one-product form (`/request.html`) is gone and redirects to `/requests/new`, keeping its query.
- **`GET /api/requests/:id/check`** lists what submitting still needs, without submitting. The review step links each problem to its step, item and field.
- **Entry points:**
  - "New render request" on the dashboard.
  - "Create render request" in the configurator, which now carries the material, body and logo finish and graphic (`?material=&body=&logo=&graphic=`).
  - A folder of saved looks: in the Items step, or `?folder=<id>`.
  - "Add to Folder" in the configurator is wired (it was disabled). Its confirmation links to "Start a render request from it".
- **Dashboard:** rows the viewer can edit link to the form. The read view for everyone else is Phase 4.
- **`GET /api/finishes`** takes `material` and `limit`, and also searches categories, for the form's finish picker.
- **Not measured:** the "10 items in under 15 minutes" target needs a PD at the keyboard. In testing, quick add made 7 items in one paste and a folder import added 3.

### Settled while building phase 4

- **`/requests/:id` and `/requests/:id/items/:itemId`** serve `public/requests/view.html` (a Worker rewrite); anyone who can view the request can open them. Dashboard rows open the read view, drafts open the form, and editors get "Edit request" in the read view.
- **"Done" means Approved** for the progress count until Phase 5 settles item statuses.
- **Phones:** the item list and an item are separate screens. **From 960px:** the list sits on the left and the first item fills the detail pane until one is chosen. The due date and progress stay pinned under the navbar.
- **Thumbnails load first:** lists and the gallery use the 480px thumbnail, lazily after the first two; the full image loads only in the zoom view.
- **Colorways:** one card per colorway on phones and one table from 720px; swatches are 28–36px with the Pantone and hex spelled out.
- **Print** shows the open item (or the request summary) with the colorway table; the full PDF export is Phase 6.
- **Not run:** Lighthouse. Checked by hand at 375px with 30 items: the due date sits 321px down, nothing scrolls sideways, tap targets are 44px, every input has a label and every image has alt text, and the page loaded in about 0.1 s locally.

### Settled while building phase 5

- **Item flow:** Not Started → In Progress → (Needs Info) → Ready for Review → Approved, or → Changes Requested → In Progress. "Changes Requested" is an item status, checked in code like the others. The render team (anyone with `edit` who didn't prepare the request) moves items up to Ready for Review. The preparer approves them or asks for changes, and Admins can do anything. The rules are in `src/request-status.ts` (tested).
- **The request's status follows its items** once submitted: all approved → Delivered; any change requested → Revision Requested; any started → In Progress; otherwise Submitted. People only submit or take a request back to a draft; setting any other status by hand is a 400. "In Review" (everything open waits on PD) and "Archived" (`archived_at`, set by the preparer) are shown on screen, not stored, so `render_requests` keeps its old `CHECK`.
- **Assignment:** the render team takes an item for themselves or lets it go, but can't take someone else's. The preparer can hand an item to anyone with `edit` access.
- **Questions for PD:** comments can belong to an item (`request_comments.item_id`) and can ask for information (`needs_info`) until marked answered (`resolved_at`). The read view lists everything waiting on PD; the dashboard row shows "N need info".
- **Delivered renders** are request files of kind `delivered_render` on the item; the render team and the preparer add them in the read view.
- **Dashboard:** archived requests are left out of the tiles and hidden behind "Show archived"; "Due soon" means overdue or due within 3 business days.

### Settled while building phase 11

- **People are kept by email** in `request_people` (with a level: view, comment or edit), so someone who has never signed in can be added. When they first sign in with that address, the request is in their list. A person's own level and their department's combine, and the higher one wins.
- **Only the preparer chooses people.** Anyone who can see the request sees who it went to. Only @corehome.com addresses (`ALLOWED_EMAIL_DOMAIN`) can be added.
- **Emails** go through the same Cloudflare `EMAIL` binding and sender as the sign-in codes (`src/notify.ts`):
  - On submit, everyone named gets one email; people who haven't signed in get an invite that links to sign-in and then to the request.
  - People added after submitting get one email.
  - Someone given an item by someone else gets "assigned".
  - The preparer gets an email for each question ID asks.
  - Whoever has an item gets "changes requested".
- **Nobody is emailed about their own action. "Sent" and "added" go once per person per request** (a unique key); a failed email frees its key so the next save tries again.
- **Every notification is also a row in `notifications`** (`GET /api/notifications`, `POST /api/notifications/read`) for the inbox (Phase 12).
- **From localhost nothing is emailed unless `NOTIFY_LOCAL=1`.** Even then, Wrangler only simulates the send and writes the email to a temp file.
- **Demo people for local testing** are in `scripts/seed-demo-users.sql` (`npm run db:seed:demo-users:local`). They're made-up @corehome.com addresses, so don't run it on production.

### Settled while building phase 12

- **`/inbox/`** answers from one call (`GET /api/inbox`) and shows four things:
  - **Needs you:** questions to answer and items to review on requests you prepared, plus items assigned to you, with changes asked of you first. Most urgent first.
  - **Coming up:** due dates and meeting dates of your requests, grouped as Overdue, Today, This week and Later (up to 60 days). Delivered work has nothing due.
  - **Notifications:** opening one marks it read; "Mark all read" clears them.
  - **Your requests:** ones you prepared or that were sent to you first, then soonest due.
- **Only what you can open:** the inbox reuses the request list's access rules. An item assigned to you on a request you can no longer open isn't listed, and an old notification about one stays but can't be opened. Archived requests drop out.
- **The navbar** has an Inbox link and icon with the unread count (`GET /api/notifications?count=1`).
- **Checked with 50 requests at 375px:** the API answered in about 30 ms, the page loaded in about 0.13 s locally, nothing scrolled sideways, and tap targets were 44px.

### Settled while building phase 13

- **A snapshot is a request file of kind `snapshot`**, with the details it was taken with in `request_assets.meta` (migration 010):
  - the view (3D or 2D), product and material;
  - the body finish, logo finish and graphic;
  - the camera angle: degrees around from the product's front (the logo side), degrees up, and zoom.

  The server keeps only known keys, up to 2 KB. Snapshots count as item images for submitting.
- **Taking one:**
  - From the request form's item editor, "Take a 3D snapshot" opens the configurator on that item's material, finishes and graphic. There, "Add snapshot to <item>" saves the view straight to that item and links back.
  - From the configurator on its own, "Snapshot for a request" opens a dialog: choose a request you can edit, then one of its items or "A new item from this look".
- **Labels everywhere:** each snapshot reads like "Front-right, slightly above (32° right, 18° up)", then "Body: … · Logo: … · Graphic: …", then the product, material and view (`public/js/snapshot-labels.js`, tested). They show in the form's file list, under the read view's gallery, in the zoom view, and in the screen-reader label.
- **Capture:** `stage.snapshot()` renders a frame and reads it straight away, so it works without `preserveDrawingBuffer`. The image is resized like any other upload: 2400px, a 480px thumbnail, WebP or JPEG. 2D snapshots are always the front.

### Settled while building phase 6

- **`/requests/:id/export`** (`?items=a,b` for some items) shows a cover page, then one landscape-letter page per item laid out like the old deck:
  - **Cover:** due date, program, account, meeting date, round, palette swatches, packaging brief, PD's follow-ups and an item index.
  - **Item pages:** the item name in capitals, then number, option, category and "New"; up to four full-size images (snapshots and item images first, with snapshot labels); the deck's labels with only the ones that have something to say; and the colorway table.
  - **Footer:** the program, due date and page number.
- **"Download PDF"** waits until every image has loaded, then opens the browser's print dialog ("Save as PDF"). The page title becomes the file name, e.g. "Spring line review - round 2".
- **No item is cut off:** every page is exactly one sheet (sizes in container units, `@page` landscape letter). When an item has more than about ten colorway rows, or long notes, they move to a "(continued)" page for the same item instead.
- **Links:** the read view has "Export PDF" for the request and "Export this item as a PDF" on each item. A "Choose items" list on the export page picks a subset.
- **Server-made PDF (second step, not built):** it needs Cloudflare Browser Rendering, a `browser` binding in `wrangler.jsonc`, enabled on the account. That hasn't been checked; check it in the Cloudflare dashboard before building. The plan is to render `/requests/:id/export` with a service session and cache the PDF in R2 under `requests/<id>/export-v<version>.pdf`.

### Settled while making the form easier to follow

- **The submit check drives the form's guidance.** `GET /api/requests/:id/check` runs when the form opens and again shortly after each save, and the results feed:
  - **The stepper:** a count on Program and Items while something is missing there, and a tick on steps with nothing left. Palette gets a tick once it has a color; the packaging brief is optional and never gets one.
  - **A "What's left" list:** grouped under Program and each item's name, where each line goes straight to its field. It sits in a side column from 1100px wide and is a closed row above the step on smaller screens. It says "Ready to submit" when the list is empty.
  - **Item cards:** each card has a "Ready" or "N to fix" badge.
- **Finish photos:** the finish picker shows each Finish Library photo, and the chosen body and logo finishes show theirs. Items now return `logo_finish_image_url` as well as `finish_image_url`.
- **Phones (640px and narrower):** Back and Next stay pinned to the bottom of the screen. Below 400px they read "Back" and "Next", and screen readers still hear the step name.

### Settled while building phase 14

- **Edits after sending save for everyone right away,** as before: there's one shared request, not copies. What was missing was telling people, so a sent request now keeps a change log.
- **The change log is a diff, not per-route bookkeeping:** before and after each write to the request, an item, a colorway or a file, the request is described as labelled values (`src/request-changes.ts`) and the difference is recorded in `request_changes`. A second edit to the same field before an update keeps the first "before" and takes the latest "after"; changing it back removes it. An added or removed item is one change, not one per field. Status, assignment, comments and people aren't recorded (they notify on their own).
- **Updates are sent on purpose, not on every keystroke:** autosave would otherwise email people every few seconds. The form and the request page show "This request has been sent. Edits save for everyone right away" with how many changes nobody has been told about, and a **Send update** button. The dialog lists the changes, who it goes to, and takes an optional note; with no changes it sends just a note.
- **Who hears:** the preparer, everyone the request was sent to by name, and anyone assigned an item, once each, never the sender. They get an email listing the first eight changes and the note, and an inbox notification ("Pat sent an update to …").
- **Everyone with access sees the history** on the request page: the latest update (who, when, note, "What changed") and earlier updates folded away.

---

## Data model

New migration: `migrations/006_render_request_v2.sql`, plus `db:migrate:v2` / `db:migrate:v2:local` scripts. All new tables use `ON DELETE CASCADE` back to their parent.

### `render_requests`: new columns

| Column | Type | Notes |
| --- | --- | --- |
| `account` | TEXT | Free text until the account list is confirmed |
| `meeting_date` | TEXT (date) | |
| `round` | INTEGER | |
| `default_brand` | TEXT | Fills product logo and packaging brand until changed |
| `packaging_brief` | TEXT (JSON) | `{ style, languages[], brand, stock_example_asset_id }` |
| `submitted_at` | TEXT | Set on first submit |
| `archived_at` | TEXT | Phase 5 |
| `version` | INTEGER DEFAULT 1 | Bumped on each change, used to cache the server PDF (Phase 6) |

### `request_palette`

`id`, `request_id`, `sort`, `name`, `pantone` (text code, no bundled Pantone library), `hex` (entered or picked), `finish_id` (nullable).

### `request_items`

`id`, `request_id`, `sort`, `name`, `option_label`, `item_number`, `stock_image_id`, `category`, `is_new`, `vendor`, `dimensions`, `render_1to1`, `product_logo`, `finish_text`, `material_slug`, `finish_id`, `logo_finish_id`, `graphic_id`, `arrangement` (`single` | `lineup` | `nested` | `group`), `packaging_state` (`out` | `in` | `in_and_out`), `notes`, `render_each_palette_color`, `packaging_needed` (`yes` | `no` | `na`), `packaging_type`, `peggable`, `packaging_brand`, `dieline_status` (`have` | `need` | `reuse_item` | `reuse_other` | `mock_white`), `dieline_item_id`, `dieline_note`, `packaging_arrangement`, `reuse_render_note`, `status` (`Not Started` | `In Progress` | `Needs Info` | `Ready for Review` | `Approved`), `assignee_id` → `profiles`, `created_at`, `updated_at`.

### `request_variants`

`id`, `item_id`, `sort`, `label`, `print_name`, `quantity`, `notes`.

### `request_variant_parts`

`id`, `variant_id`, `sort`, `part`, `color_kind` (`pantone` | `palette` | `finish` | `material`), `pantone`, `hex`, `palette_id`, `finish_id`, `material_text`, `needs_help`.

### `request_assets`

`id`, `request_id`, `item_id` (nullable), `kind` (`item_image` | `reference_render` | `reference_graphic` | `stock_example` | `color_story` | `dieline` | `translation` | `delivered_render`), `r2_key`, `thumb_key`, `filename`, `mime`, `bytes`, `width`, `height`, `legacy_path` (text only, never a link), `uploaded_by`, `created_at`. An asset with only a `legacy_path` has no `r2_key`.

### `request_followups`

`id`, `request_id`, `item_id` (nullable), `what`, `owner_id` → `profiles`, `due_date`, `done_at`.

### `request_comments`: new column (Phase 5)

`item_id` (nullable).

### `request_updates` and `request_changes` (Phase 14, migration 011)

`request_updates`: `id`, `request_id`, `sent_by` → `profiles`, `note`, `change_count`, `notified`, `sent_at`. `request_changes`: `id`, `request_id`, `change_key` (e.g. `request:deadline`, `item:<id>:finish`, `item:<id>`), `item_id` and `item_name` (no foreign key, so removed items keep their name), `label`, `old_value`, `new_value`, `changed_by`, `changed_at`, `update_id` (NULL until sent).

### Backfill (in migration 006)

Each existing request becomes one item named after its `product_type` (or its title), carrying the request's `material_slug` and `graphic_id`, its `body` finish as `finish_id` and its `logo` finish as `logo_finish_id`. Old requests keep opening, and `request_finishes` stays read-only for history.

### Entity relationship

```mermaid
erDiagram
  render_requests ||--o{ request_palette : palette
  render_requests ||--o{ request_items : items
  render_requests ||--o{ request_assets : files
  render_requests ||--o{ request_followups : followups
  render_requests ||--o{ request_access : access
  render_requests ||--o{ request_comments : comments
  request_items ||--o{ request_variants : colorways
  request_variants ||--o{ request_variant_parts : parts
  request_items ||--o{ request_assets : images
  request_items ||--o{ request_comments : comments
  request_palette ||--o{ request_variant_parts : color
  finishes ||--o{ request_items : finish
  finishes ||--o{ request_variant_parts : finish
  profiles ||--o{ request_items : assignee
```

---

## Build phases

One branch and one draft PR per phase; nothing is merged, deployed or migrated remotely without a person doing it. Each PR lists its migration under "Before deploying". Every pure module gets unit tests, and `npm test` and `npm run check` pass in every PR. Every new page works at 360px wide with no sideways scroll, tap targets of at least 44px, and follows the app's light / dark theme and reduced-motion rules.

| Phase | What | Accept when |
| --- | --- | --- |
| **0 — Recon and spec** | This chapter | Every table and route a request touches is listed; no app code changed |
| **1 — Data model and API** | Migration 006 + backfill; `GET`/`PATCH` request header, packaging brief and palette; items create / update / delete / reorder / duplicate / add option; variants and parts; `POST …/items/:id/expand-palette`; follow-ups; validation in pure `src/render-request-schema.ts` (drafts allow blanks; submit needs the header and, per item, a name, an arrangement, an image or legacy path, and packaging fields when packaging is yes) | Tests cover validation, duplicate, add option, expand-palette and access (view can't `PATCH`, no access gets 404, drafts hidden from others); a `wrangler dev` smoke test creates a 3-item request with a 4-colorway lineup; an existing request opens with its one backfilled item |
| **2 — Images and files** | `POST /api/requests/:id/assets` (multipart, 20 MB max; png, jpg, webp, pdf, ai, eps) into `RENDERS` `requests/<id>/…`; `GET /api/assets/:id` streams after the access check with private caching; browser resize to 2400px + 480px thumbnail; paste, drag and drop, camera; legacy paths as text with Copy and an "office network only" label; fold `renders` in | Pasting on desktop and a phone photo both work; no access gets 404 on the asset; thumbnails load first |
| **3 — PD request form** | Entry from the dashboard, the configurator and a folder; steps Program → Palette → Packaging brief → Items → Review; item cards with add / duplicate / option / reorder / quick add; item editor; colorway editor with palette, Finish Library, Pantone and material tabs and "help me pick"; default brand carry-through; debounced autosave | A 10-item request with two 4-colorway lineups takes under 15 minutes on desktop; works at 360px and by keyboard alone; a reload loses nothing |
| **4 — ID read view** | `/requests/:id` sticky summary, palette, brief, follow-ups; filterable item cards; item detail with gallery, facts, colorways (table on desktop, cards on phones), legacy paths; list + detail split on desktop; deep links; print styles | On a 375px phone the due date shows without scrolling and nothing scrolls sideways; Lighthouse accessibility 90+ and performance 80+ on a 30-item request |
| **5 — Status, assignment, comments** | Item statuses rolling up to the request; assign, status and delivered renders by ID; approve / revisions by PD; comments per item with a "needs info" flag; dashboard tiles from the new statuses, Due soon = 3 business days | Status changes respect `request_access`; PD sees which items need info; dashboard counts match the requests list |
| **6 — PDF export** | `/requests/:id/export` cover page then one landscape-letter page per item in the deck's order and labels; print stylesheet + "Download PDF" first; server PDF via Cloudflare Browser Rendering (if the account has it) cached in R2 per request `version`; all items or a selection | A 20-item request exports as one file under 20 MB, no item splits across pages, images are sharp, it opens cleanly in Acrobat and on a phone |
| **7 — Import a legacy deck** (optional) | Read a `.pptx` by its fixed labels into a draft; unknown text to notes; images to assets; PD checks before anything saves | The standard template imports with item names, layout, packaging type, brand and dieline for every slide |
| **8 — monday.com** (later) | Store the monday.com item link; posting status back needs an API token and IT's OK | Not built without both |
| **11 — Send to people, with notifications** | When submitting, PD picks who gets the request: named @corehome.com people as well as departments (a `request_people` table: person, role, added by, when). Each person gets an email through Cloudflare Email Routing (the `EMAIL` binding the sign-in codes already use) saying a request was sent to them, they were added to one, an item was assigned to them, or ID needs their answer; plus an in-app notification. People who have never signed in get an invite email saying they were added to a render request and can sign in with their @corehome.com address at the site; on first sign-in it's waiting for them. Demo @corehome.com users (seeded, local and preview only) for testing | Choosing people works by name or email; everyone chosen can open the request and no one else gains access; each event sends one email per person (no repeats on retries); invites reach people with no profile yet; emails link straight to the request; nothing is sent from local development unless it's turned on |
| **12 — Inbox** | A home for each person: requests sent to them, items assigned to them, questions waiting on them, due dates and meeting dates on a timeline, with unread notifications | It shows only what the person can open; it's mobile first and loads fast with 50 requests |
| **13 — 3D snapshots** | From the configurator's 3D view (or an item's 3D preview), capture the product at the current angle with the current finishes and parts as an image attached to the item, labelled with the camera angle, finish and part names, so the colors, parts and angle PD means are exact | A snapshot saves as an item image with its finish, parts and angle, from desktop and phone; the read view shows it with its labels |
| **14 — Updates after sending** | Edit a sent request and tell everyone on it what changed: a change log of each field's before and after, a "Send update" step with an optional note, emails and inbox notifications to everyone linked, and the update history on the request page | Saving alone emails nobody; an update lists exactly what changed since the last one; everyone linked hears once, the sender doesn't; works at 360px |
| **9 — Folder sharing and uploads** | Folders hold your own images and files (same upload rules and storage as request files) beside configurator looks. A folder owner shares it with named people or a department at `view` or `edit`, like `request_access`; shared folders show up in the form's folder import and finish picker | The owner can share and unshare; someone it isn't shared with gets 404; uploads follow the Phase 2 rules |
| **10 — Share links** | A link to one request or one item for a named Core Home person, on top of department access. Then, **only after a security decision**, links for people without a corehome.com sign-in (a retailer or factory): read-only, limited to what's chosen (renders only, or the whole request), expiring, revocable, logged, with vendor names left out | Inside links respect sign-in; outside links can't reach anything not chosen, stop working when revoked or expired, and every open is logged |

---

## Open questions for PD and ID

- [ ] Is one request per program right, or does ID want one request per item?
- [ ] Who sets the due date, and is the slide footer date meant to be it?
- [ ] What are the 9 to 10 digit numbers on pattern slides, and are the 5-digit numbers item numbers?
- [ ] Should vendor and factory names be visible to everyone with view access?
- [ ] Does ID still need server paths once images are uploaded?
- [ ] What's the full list of accounts and packaging types?
- [ ] Is "In review" needed as a request status, or is it enough to see it from the items ([decision 3](#decisions-from-recon))?
- [ ] Sharing outside Core Home (Phase 10): who may create an outside link, what it may show (renders only?), how long it lasts, and whether IT needs to approve it.

## Related chapters

- [05 — Data model](05-data-model.md) and [08 — API reference](08-api-reference.md): both still miss `request_access`, comments, folders and the `/api/requests/:id` routes; Phase 1 brings them up to date
- [13 — 3D preview pipeline](13-3d-preview-pipeline.md): body and logo zones
- [14 — Visualize parity](14-solidworks-visualize-parity.md): the private source bucket

[← 14 — Visualize parity](14-solidworks-visualize-parity.md) · [Project book](README.md)
