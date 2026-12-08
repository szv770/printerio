# NOW - the live handoff (read this first, update it before you stop)

The owner switches between two Claude accounts when one runs out of usage, so any session may be picked up by a
fresh one with no memory. This file is the baton. Keep it short and current; history lives in git and the dated docs.

**Rules for every session**
1. Read this file, then `docs/STATE-2026-11-01.md` (how it runs: owner's PC, tunnel, printer facts), then only what the task needs.
2. Before you stop (or when usage is running low), update the three lists below and push. Put the branch name and the
   last commit on every in-progress item, so the next session can `git fetch` and continue.
3. Move finished items to `docs/FEATURES.md` / the dated docs. Do not let this file grow past about 100 lines.

Last updated: 2026-12-08 (session on branch `claude/pensive-mccarthy-0g9v76`).

## Live right now
- Site `https://beta.printio.app` runs on the owner's PC ("MLM Office"); default branch `claude/upcoming-large-project-3d2j9p`.
  Website changes need the PC update: `git pull origin claude/upcoming-large-project-3d2j9p` then
  `.\tools\self-host\setup-web.ps1 -Domain beta.printio.app` (the in-app "Update now" updates agent + gateway only).
- **Broken on the PC since ~2026-11-29 (fix written, not deployed):** every PDF with Type 3 fonts is held with "Printio did not
  print this PDF because it can crash the office printer" (6 jobs 2026-11-30 .. 12-04, web and phone; the picture copy had
  worked 9 times until 2026-11-29 01:20). Cause: `lib/pdf/pdfjs-server.ts` (commit 5efd5bf) ended the pdf.js wasm folder with
  `path.sep`, which is `\` on Windows; pdf.js rejects any folder not ending in `/`, so `getDocument` threw before drawing.
  Linux CI never saw it. Same bug silently disabled booklet-fill content measuring on the PC. Fixed by `toFactoryUrl()` +
  test. **After the PC update, re-check one Type 3 file prints** (a Chrome "Save as PDF" of any web page is one).

## In progress (branch, last commit, next step)
- Type 3 fix above: branch `claude/pensive-mccarthy-0g9v76`. Next: PR to the default branch, owner updates the PC.
- Plan for the owner's 2026-12-08 asks (nothing built yet): `docs/PLAN-2026-12-08.md`.

## Waiting on the owner
- Answers to the questions at the end of `docs/PLAN-2026-12-08.md`.
- Migration 0054 (tenant isolation) was merged but not applied as of 2026-11-15 - check `docs/STATE-2026-11-01.md` section 6.
- Weekly database backup script written 2026-11-29, not yet set up on the PC.
