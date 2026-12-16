# Chapter 21 — Appearance

[← 20 — Preview environment](20-preview-environment.md) · [Project book](README.md)

**Plain language summary:** In **Settings → Appearance** each person picks a look for the whole Finish Library from a set of presets, or chooses their own three colours. They can also switch to compact spacing. The choice shows at once, is kept in the browser so pages paint right away, and is saved to the person's profile so it follows them to other browsers.

---

## What people see

- **Theme presets:** Gallery (the default light look), Charcoal (the default dark look), Midnight, Forest, Ocean, Rose and High contrast. Clicking one applies it everywhere.
- **Make your own:** three colour pickers (with a hex box each): **Background**, **Text** and **Accent**. Cards, borders, raised surfaces and buttons are worked out from those three, so any combination gives a complete, consistent theme. Light or dark mode follows from how dark the background is.
- **Readability:** an accent that is hard to read on the chosen background is darkened or lightened wherever it is used as text, and a note appears when text and background are too close.
- **Spacing:** Comfortable (default) or Compact (smaller page margins and gutters).
- **Reset to default** forgets the saved look.
- The Light / Dark switch in the navbar still works. Using it leaves any preset and returns to the Gallery or Charcoal look for that mode.

## How it works

- `public/js/theme-prefs.js` holds the presets and applies a look: it sets `--pal-bg`, `--pal-ink`, `--pal-accent` (plus a readable accent text colour) on `<html>`, and `lumina-finish.css` derives every Lumina token from them with `color-mix()`. Gallery and Charcoal use the stock tokens unchanged.
- The navbar (`public/js/components/core-home-navbar.js`) applies the saved look on every page, and once per browser session pulls the profile's copy in case it was changed on another device.
- `src/appearance.ts` serves `/api/me/appearance` ([API reference](08-api-reference.md)). The settings are one JSON row per person in `profile_appearance` (migration `migrations/017_appearance.sql`; the table is also created on first use, so the migration is optional). Colours are validated as `#rrggbb` before they are stored.

## Adding a preset

Add an entry to `PRESETS` in `public/js/theme-prefs.js` with an id, name, note and the three colours. The test in `test/theme-prefs.test.mjs` checks that every preset's text and accent stay readable.
