# NOW - the live handoff (read this first, update it before you stop)

The owner switches between two Claude accounts when one runs out of usage, so any session may be picked up by a
fresh one with no memory. This file is the baton. Keep it short and current; history lives in git and the dated docs.

**Rules for every session**
1. Read this file, then `docs/STATE-2026-11-01.md` (how it runs: owner's PC, tunnel, printer facts), then only what the task needs.
2. Before you stop (or when usage is running low), update the three lists below and push. Put the branch name and the
   last commit on every in-progress item, so the next session can `git fetch` and continue.
3. Move finished items to `docs/FEATURES.md` / the dated docs. Do not let this file grow past about 100 lines.

Last updated: 2026-12-08 (session on branch `claude/pensive-mccarthy-0g9v76`).

## How the owner deploys (do not break this)
- Only the website's **Update server** button (pulls `claude/upcoming-large-project-3d2j9p`, installs, restarts, rebuilds the website).
  Merge finished green batches there and say "one update is ready". Remote Desktop only for installs, all in one script per batch.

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
- Type 3 behaviour the owner decided (PLAN section 1 + answers): **built** on the same branch (commit "Type 3: ask on the
  website, picture copy automatically from the print dialog"). Website: yellow card, Print stays off until "Print as a picture
  copy"; the server refuses a Type 3 web upload without that choice. Print dialog: picture copy automatically, job page says so
  in one line. Limit 30 -> 200 pages, time budget 10 s + 0.5 s/page capped at 40 s (the gateway waits 60 s for finalize), 45 MB
  cap; held only if the copy fails. Unit tests pass; **not tried on the PC or printed yet**. After the PC update: one Chrome
  "Save as PDF" from the website (card shows, prints) and one from a phone (prints, job page line shows).
- **Batch 1 = PR szv770/printerio#145: MERGED 2026-12-08.** Owner to click "Update server", then test one Chrome "Save as PDF" from
  the website and one from a phone.
- **Batch 2 = all three parts merged on `claude/pensive-mccarthy-0g9v76`** (commit 9e86756; full typecheck/lint/tests green
  locally): more file types (pictures/text in the browser, Office via the agent + LibreOffice), name stamp on the back, Shluchim
  printer (restricted, managers, colour, billing report) + "More options". Not printed or run on the PC yet.
  Before merging: (1) **fix the security review's findings: `docs/SECURITY-REVIEW-2026-12-08.md`** (done review, fixes NOT started), (2) apply migrations `0058_printer_access` and `0059_file_conversions` to Supabase
  (the Update button does NOT apply migrations), (3) PR + CI, (4) owner clicks Update, (5) owner runs ONE Remote Desktop script.
  Shluchim printer is web-upload only for now (a second print-dialog printer is several days of gateway work; in PLAN).
  Admin steps to add it and the one-sheet printer tests: `docs/kyocera-raw-print.md` "Advanced options: one-sheet tests".
- **The one Remote Desktop script for batch 2 must also:** add the Shluchim printer 192.168.100.169 to the printio-svc firewall
  allowlist (`docs/hardening/firewall-printio-svc.ps1 -AddPrinter 192.168.100.169`), and move the `Printio Web` task off SYSTEM onto
  a limited account (open security follow-up; the biggest remaining risk). Office conversion runs in the agent (printio-svc), never
  in the SYSTEM website process; soffice gets a firewall block.
- **Owner change for batch 2 (do with the security fixes):** org admins can always print on restricted printers and manage
  their lists (PLAN round 4); today the code requires admins to be listed.
- **Speed problem with evidence** (jobs sometimes wait 24-40 s before sending): PLAN round 6. Look at it early.
- Build order after batch 2 (owner): printer status on home -> duplicate guard + big-job check -> uploads to the PC.
- Next after batch 2: uploads to the PC in resumable chunks with specific errors (PLAN, owner decision).
- Plan for the owner's 2026-12-08 asks: `docs/PLAN-2026-12-08.md`.

## Waiting on the owner
- Answers to the questions at the end of `docs/PLAN-2026-12-08.md`.
- Migration 0054 (tenant isolation) was merged but not applied as of 2026-11-15 - check `docs/STATE-2026-11-01.md` section 6.
- Weekly database backup script written 2026-11-29, not yet set up on the PC.
