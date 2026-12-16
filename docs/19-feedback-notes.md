# Chapter 19 — Feedback notes

[← 18 — SWFT operating model](18-swft-operating-model.md) · [Project book](README.md)

**Plain language summary:** Every page has a **Feedback** button. People write a note about the software, paste or drag in screenshots, and send it. The note is emailed to the Finish Library team, saved, and its screenshots are filed in storage so the notes can be reviewed later to see where features can improve.

---

## What people see

- A gold **Feedback** tab on the left edge of every signed-in page, halfway down, clear of the Studio panels and status bar. It never animates. Hover it and click the small – to minimize it to a quiet icon at the edge (remembered on that device); "Make the tab bigger again" in the note form restores it. Icon only on a narrow screen, hidden when printing.
- The note form: a type (Idea, Something's broken, Confusing, Other), a title, details, and screenshots.
- Screenshots can be **pasted** (Ctrl+V / Cmd+V while the note is open), **dragged and dropped** onto the note, or **chosen** from a file picker. PNG, JPG or WebP, up to 6 images of 10 MB each.
- The page the person was on, its title and the window size are added automatically.

`public/js/feedback.js` and `public/css/feedback.css` are added to every HTML page the Worker serves (`withFeedbackWidget` in `src/feedback.ts`), so a new page gets the button with no work. The sign-in page doesn't have it: notes need a signed-in person.

## What the team gets

An email to `FEEDBACK_EMAILS` (`wrangler.jsonc`, now `elombe.kisala@corehome.com`; empty turns emails off):

- **Subject:** `[Core Feedback] <note title> (<page title>)`. It deliberately does not start with `[Core Finish Library]`, which the issue alerts use, so notes aren't mixed into the issue review folder. Add an Outlook rule for `[Core Feedback]` to file them.
- **Body:** the title, type, who sent it (name, team, email), the page (with a link), the screen size, the time, what they wrote, and a link to each attached file.

Attached files are links, not email attachments. They open for signed-in developers.

## Where it is stored

- **Notes:** D1 tables `feedback_notes` and `feedback_files` (`migrations/016_feedback_notes.sql`, `npm run db:migrate:feedback`). The Worker also creates them on first use, so a deploy before the migration loses nothing.
- **Files:** R2, in the `render-portal-files` bucket, in a folder for reviews: `reviews/feedback/<year-month>/<note id>/<file id>.<ext>`.
- A failed email never loses a note; the note records `email_status` (`sent`, `failed`, `skipped`).

## Reviewing later

Developers open **/dev/feedback/** (also linked from the developer analytics window). Notes are listed newest first with their screenshots, and can be filtered by status and page. Each note has a status (New, Reviewed, Planned, Done, Won't do) and a review note. The link in each email opens that note.

## Rules

- Anyone signed in can send a note, up to 20 an hour.
- Files are checked by their first bytes, not the name the browser gives: only real PNG, JPG and WebP images are kept.
- Only developers (`DEVELOPER_EMAILS`) can list notes or open files; everyone else gets 404.

Routes are in the [API reference](08-api-reference.md#feedback-notes). Code: `src/feedback.ts`, `public/js/feedback.js`, `public/js/dev-feedback.js`. Tests: `test/feedback.test.ts`, `test/feedback-widget.test.mjs`.

---

[← 18 — SWFT operating model](18-swft-operating-model.md)
