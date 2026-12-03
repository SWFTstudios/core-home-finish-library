# Stitch design reference

Vendored export from Google Stitch (`stitch_core_home_finish_library`), aligned with the Figma Finish Library prototype.

**Location:** [`reference/stitch-core-home-finish-library/`](../reference/stitch-core-home-finish-library/)

## Lumina design systems

| Folder | Theme | Used in configurator |
|--------|--------|----------------------|
| `lumina_finish_system/` | Light — Hanken Grotesk, `#f9f9ff` | `data-lumina-theme="light"` |
| `lumina_finish/` | Dark — Geist, `#051424` | `data-lumina-theme="dark"` |

Tokens are implemented in [`public/css/lumina-finish.css`](../public/css/lumina-finish.css).

**Nov 2026 — Core Home "gallery" palette.** The token *names* still follow the Stitch export, but the *values* were restyled for a high-end internal look that matches [corehome.com](https://www.corehome.com/):

| Theme | Surfaces | Ink / accent | Type |
|-------|----------|--------------|------|
| Light | Ivory / stone (`#f4f1eb`) | Charcoal ink, bronze accent (`#7a5a2f`) | Newsreader (headings), Geist (UI), JetBrains Mono (codes / ratings) |
| Dark | Graphite (`#131210`) | Champagne accent (`#d6b88a`) | Same |

New tokens on top of the Stitch set: `--lumina-action` / `--lumina-on-action` / `--lumina-action-hover` (solid call-to-action buttons), `--lumina-font-mono`, `--lumina-tracking-label` (letter-spacing for uppercase labels), `--lumina-shadow-pop`, `--lumina-error*`, `--lumina-success`. The 3D stage background in `public/js/product-stage-3d.js` mirrors `--lumina-background`.

## Layout reference screens

| File | Purpose |
|------|---------|
| `finish_library_dashboard/screen.png` | Light desktop layout QA |
| `finish_library_dashboard_dark_mode/screen.png` | Dark desktop layout QA |
| `finish_library_mobile/screen.png` | Mobile stack |
| `finish_library_mobile_dark_mode/screen.png` | Mobile dark |

## Stitch MCP (Cursor)

Use the **HTTP** Stitch server with an API key (not OAuth-only), so agents get tools like `list_projects`, `get_screen`, and `export_frontend`.

1. Create a key at [Stitch settings](https://stitch.withgoogle.com/settings) → API Keys.
2. Copy [`.cursor/mcp.json.example`](../.cursor/mcp.json.example) to `.cursor/mcp.json` (gitignored) and set `X-Goog-Api-Key`.
3. In **Cursor → Settings → MCP**, enable **stitch** and run **Reload MCP** (or restart Cursor).
4. Confirm tools appear (not “No tools, prompts, or resources”).

Expected Stitch project: **Core Home Finish Library** (`projects/13547050496274311906`).

**MCP export cache:** [`reference/stitch-mcp-specs/`](../reference/stitch-mcp-specs/) — `screens.json`, HTML from `list_screens` / `htmlCode.downloadUrl`. Refresh with `npm run fetch:stitch-specs`.

**UI parity:** The original `configurator.html` layout (since replaced by the [Studio](../public/studio/index.html)) matched Stitch *Finish Library Dashboard* (12-col grid, app bar, finish dial, graphic shelf). Tokens in [`public/css/lumina-finish.css`](../public/css/lumina-finish.css) are copied from the Stitch HTML `tailwind.config` export.

## Sync

Re-copy from Stitch when GD publishes an updated export. Do not edit `DESIGN.md` in place — replace the folder and re-diff tokens in `lumina-finish.css` if colors change. Re-copying the raw Stitch values would revert the gallery palette above, so diff by intent rather than pasting the export over the file.
