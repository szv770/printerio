# NOW - the live handoff (read this first, update it before you stop)

The owner switches between two Claude accounts when one runs out of usage, so any session may be picked up by a
fresh one with no memory. This file is the baton. Keep it short and current; history lives in git and the dated docs.

**Rules for every session**
1. Read this file, then `docs/STATE-2026-11-01.md` (how it runs: owner's PC, tunnel, printer facts), then only what the task needs.
2. **This file lives on the DEFAULT branch.** Never update it only on a work branch: the other account reads the default branch
   and will redo your work (it happened 2026-12-08: printer access was built twice). Every time you stop, merge a NOW.md update
   into `claude/upcoming-large-project-3d2j9p` (docs-only PR, fine to merge yourself once CI is green).
3. Before starting a build item, `git fetch` and check `git branch -r --sort=-committerdate | head` for work in progress.
   Put the branch name and last commit on every in-progress item below.
4. Move finished items to `docs/FEATURES.md` / the dated docs. Do not let this file grow past about 100 lines.

Last updated: 2027-01-01. Next: whatever the owner picks; the cloud move plan is `docs/PLAN-CLOUD-MOVE.md`.

## Newest (owner ran Update server and is happy with it, 2027-01-01): #198, #199, #200 are live
- #199 booklet builder (big files, everything but the files optional); #200 new library screens, Chitas booklets in SBL Hebrew with bold titles
  (owner: "the bold titles look good"; whether that was on paper or on screen was not said). Details: end of `docs/daily-study.md`.
- #198 early warnings is in the code and migration 0069 is on the live database, but the watcher is **not deployed**. It waits on the owner:
  a Cloudflare key with Hyperdrive and SSL rights (the old key's end date was 2026-12-30), the Supabase SSL certificate, a new Jev key. Then ask before going live.

## How the owner deploys (do not break this)
- Only the website's **Update server** button (pulls `claude/upcoming-large-project-3d2j9p`, installs, restarts, rebuilds the website).
  Merge finished green batches there and say "one update is ready". Remote Desktop only for installs, all in one script per batch.
- Site `https://beta.printio.app` runs on the owner's PC ("MLM Office"). Vercel is no longer used.

## Live (owner clicked "Update server" 2026-12-08 after #145-#148) - none printed yet, owner tests when they can
- **Type 3 fix + choice (#145):** website shows a yellow card, Print stays off until "Print as a picture copy"; print dialog sends the
  picture copy automatically. Test: a Chrome "Save as PDF" of any page, once from the website, once from a phone.
- **Name stamp on the back of every sheet (#146).** Test: a 2-page single-sided job and a 3-page double-sided job; check back corners.
- **Printer access (#147):** restricted printers, allowed list, printer managers, admins always allowed; migration 0058 applied.
  Owner steps: Admin > Printers > set up, raw, 192.168.100.169, colour on > "Who can print" > "Only the people on the list" >
  "Everyone else can see it" on > add people. Follow-ups: print dialog offers it only to allowed members; request-and-approve;
  one-time links; price per page + monthly report.

## In progress
- **Student sign-in: LIVE 2026-12-24.** Google works (owner signed in; no student has tried yet). `learn.flvs.net` addresses never receive
  our mail: students use Google with their `mesivtalubavitchmiami.com` account. New people get the one-time name page. Legal pages show
  `admin@printio.app`; not reviewed by a lawyer. If a student is blocked: allow the app for under-18s in Google Admin.
- **Sign-in email -> Cloudflare: key and mail routing entered by the owner 2026-12-24;** no test email seen in the logs yet. Remove
  Resend only after one arrives (`docs/deployment.md` 2.5).
- **Never print twice + cancel really cancels (agent 0.2.5), built 2026-12-24, untested on the real printer.** The print server keeps an
  "already sent" list (`send-ledger.json`, 30 days) and asks the website once more right before sending; no answer within about 5 s = it prints.
  Website and print server must update together (one "Update server" click does both). Owner test: (1) print something and pull the network cable of
  the PC right after it starts, put it back after 15 minutes: one copy, job ends as completed. (2) Turn the printer off, print, cancel in Admin,
  turn it on: nothing prints. When the doorbell is built, re-read `orchestrator.ts` `ask()` first: the last check is atomic with cancel.
- **Per-server keys, step 1 (PR "Gateway signs in with its server's key")**: the gateway reads the agent's stored key
  (DPAPI file in C:\ProgramData\Printio\Agent) and sends `agentId.secret`; every /api/gateway route now refuses devices
  and jobs of other schools for such a caller (404) and a revoked server gets 401. The old GATEWAY_SHARED_SECRET still
  works for one release (print server page shows a note while it is used). Untested on the real PC. Owner check after
  Update server: gateway log line `gateway credentials {"kind":"server-key"}`, and print once from the print dialog.
  Then: remove GATEWAY_SHARED_SECRET from both .env files, and a later PR drops the shared-secret path.
- **Direction (owner, 2026-12-24): website in the cloud, each school's documents on its own server.** Read "Direction confirmed
  2026-12-24" at the top of `docs/TARGET-ARCHITECTURE.md`. `docs/PLAN-SCHOOL-SERVERS.md` is STOPPED (do not build its step 2).
  **Plan, worst cases and order: `docs/PLAN-CLOUD-MOVE.md`** (reviewed 2026-12-24; the owner's answers are at its end). Phase 0 is being built: print-once + cancel, and a nightly backup to Cloudflare R2.
  Vercel is fully deleted (2026-12-24). **Owner, in this order:** (1) Update server (also moves the site to Supabase's publishable key; the old
  `anon` key ends "early 2027"); sign in, print once. **(1) done 2026-12-24** (sign-in and a print job went through).
  **(2) done 2026-12-24:** the site runs on the new database key since 10:11 UTC (Supabase's log; the old one is unused, the owner deletes it).
  (3) The two printer
  tests in the next item. (4) Days later: turn off the legacy keys (same doc). (5) Backup at Cloudflare (built in
  `tools/cloud-backup`, running since 2026-12-24, first copy restored fine; needs no Update server): the 4 owner steps at the top of `docs/backup-restore.md`, then a session runs `setup.sh`
  (asked the owner 2026-12-24 for the public key, the alert address and a yes to use the Cloudflare token already in the cloud environment, valid to 2026-12-30).
  Checked 2026-12-24 on the live database (read-only): Postgres 17.11, no extension the nightly restore test lacks, `postgres` may create the login.
  After "Update server", the 03:00 cleanup removes documents left behind by up to 79 jobs that Vercel had wrongly marked as purged.
- **Phase 1 started 2026-12-24** (made-up data, nothing online): local trial of the website in the Workers runtime (branch `phase1-cloudflare-trial`) and a 100 MB
  upload test (`phase1-upload-trial`), both by agents in the same session. **MLM stays on beta; `printio.app` is for new schools, side by side (owner): `docs/PLAN-MANY-SCHOOLS.md`, with the all-schools dashboard.**
  Dashboard step D1 (looking only) is in the code. Migration 0066 is on the live database and the owner's account is the first Owner
  (2026-12-25, with their yes). The owner's Update server on 2026-12-25 00:31 UTC failed at the website build (the old site kept running). Cause, recreated here:
  leftover `apps/web/.next/types` of the very first build named pages that 0066's version moved. `update-web.ps1` now clears it and repeats the error at the end of its log.
  Update server worked 2026-12-25 03:42 UTC and the owner has the dashboard open with two-step sign-in.
  D2a (support access, migration 0067) is merged; 0067 was applied to the live database 2026-12-25 (owner's yes). Not tried on the live site yet: needs Update server.
  Next: a clearer look, "add a device" made simple, checklist and tour (findings: `docs/DESIGN-REVIEW-2026-12-25.md`; plan: `docs/PLAN-MANY-SCHOOLS.md`). Until the update with this note runs on the PC, website prints by members skip print rules and monthly limits (fixed in code 2026-12-25).
  New phone and computer set-up (menu "Phone & computer", drawn steps; never tried on a real device), app-wide short-text rule: in the code 2026-12-25.
  **Handoff 2026-12-25 07:00 UTC:** PRs 188 to 193 are merged; the owner was told to run Update server (result not known yet), then to print from the website, from a phone that already worked, and to try the new set-up on a Chromebook.
  Member "Get started" list on Home: in the code. Guided tour rebuilt and looked at on phone and desktop, switched ON 2026-12-27 with the owner's yes (`TOUR_ENABLED` in `apps/web/lib/onboarding-content.ts`).
  **Big-file upload failure (owner, 2026-12-25 09:25-09:30 UTC; works again after the update that evening, owner):** the server gave upload slots, but the pieces never got through ("Connection dropped - resuming...") and the owner gave up after about 25 s. Not reproduced: the production build takes 30 MB here, and 17.9 MB worked on the PC on 12-22. Real cause unknown (network or web filter, or Windows refusing the write). Now: pieces start at 1 MB and shrink after a failure, PUT/POST alternate, the error shows "(Reason: ...)", and the website log has "upload piece failed" / "upload piece could not be saved". Also fixed: a finished file whose rename Windows refused was called complete but was missing. If it comes back, ask for the reason text and Get logs.
  **Android Share to Printio (2026-12-25):** the live worker accepts a shared PDF (checked in Chromium, not on a phone). Chrome 153+ dropped files shared to web apps; the last part of the fix is in the installed icon (WebAPK shell 194+, late October 2026, crbug.com/561685220), so the owner was told to remove and reinstall Printio from Chrome. 2026-12-25 evening: Printio is not in the Share list at all when sharing from a chat app. The live manifest has no errors, so either the icon is only a shortcut (check `chrome://webapks` on the phone) or the app labels the file with a type we did not list; the share list now takes every type (needs Update server, then remove and reinstall Printio). "Open with" is not possible for a web app on Android; it would need a small Android app. **Result (owner's screen recording, 2026-12-25 16:01):** with the new list live, Chrome Beta > Install still made only a shortcut (small Chrome badge on the icon, `chrome://webapks` empty), so Android never lists Printio under Share. The phone has a network filter in whitelist mode; likely, not proven, it blocks Google's app builder `webapk.googleapis.com` or the install itself. **WORKS NOW (owner, 2026-12-27): they sorted it out on the phone; the filter company (GenTech) allowed the blocked address. Help has the step.** Other members may have filtered phones too.
  **Booklet builder (2026-12-27):** "The connection dropped while building" was Next.js cutting any request through `proxy.ts` off at 10 MB, so files adding up to more always failed. Files now go up in pieces first (`lib/booklet/send-sources.ts`). Only add files and Build are needed; name, cover, contents and fonts are optional (owner's ask), cover and contents start off.
  **D3 early warnings (2026-12-27): built, not live.** Watcher Worker in `tools/health-watch` (how: `docs/early-warnings.md`), migration 0069, notes on the school's Overview, "I'm on it" on `/platform`. Owner's answers: mail Sunday-Friday 7 AM-10 PM and never on Shabbos (Yom Tov added), to the backup-alerts address, schools see a page note only. **0069 is on the live database (2026-12-27, owner's yes).** Waiting on the owner: Hyperdrive + Account SSL and Certificates (Edit) on the Cloudflare token, the Supabase SSL certificate file, a new TypeSafe key. Then: give `printio_watch` a password, deploy the Worker (Hyperdrive), set its Jev key and alert address. The website works before and after 0069.
  After that: printer set-up as one form, simpler print server page, job wording (ask first), admin overview.
  D2b (apply page, applications, first admin's invite, pause a school; migration 0068) is built; 0068 was applied to the live database 2026-12-25 (owner's yes). "Taking applications" is off. The Privacy Policy covers applications, billing and automated fault checks (AI gets no names, file names or documents: D3 must keep to that).
  Upload trial is in `tools/upload-spike` (README has the owner's steps); PC result 2026-12-24: everything OK, 105 MB in 4.1 s.
  The owner's laptop could not open the page (reason not known yet); phone and school Chromebook not tried yet.
  Cloudflare website trial done (`docs/phase1-cloudflare-trial.md`): it runs, but far too many requests; calmer page refreshing is built (195 to 2 requests a minute on a busy job list).
  Backup: deployed to Cloudflare 2026-12-24 (Worker `printio-backup`, bucket `printio-backups`, login `printio_backup`); first copy arrived 19:26 UTC, "Restore tested: yes"; the owner opened it with their key on 2026-12-25: done.
- **BUG (owner, 2026-12-19), WORKING NOW (owner, 2026-12-20, after updating: Hebrew-only preview shows; font was the uploaded SBL Hebrew, 314 KB, no Latin). Cause never found; if it comes back, ask for the "(Reason: ...)" text:** Library > Daily study, choosing only the original text (no English translation):
  the next page (choose layout) shows "network error loading booklet" plus another error. Seen on 2 devices; on the Pixel 8 the
  same study WITH English worked. Also: it adds a cover page with no option to leave it out.
  Findings (2026-12-20): not reproduced. Hebrew-only builds, passes the print checks and previews (bound right) with the repo's
  fixtures; the only branch between the two choices is the binding side (rtl). No daily job on 12-18/19 besides the English one,
  so it failed before Print. Not yet tested: the org's uploaded Hebrew fonts. Now the error lines end with "(Reason: ...)" and the
  browser console logs the error: ask the owner for the exact text after "Update server". Front page is now a choice (saved per device).
- **Rebuilding account A's batch 2 on top of #147** (branch `claude/pensive-mccarthy-0g9v76`). Its old commits built a second,
  different printer access (`printer_access` table, `restricted` column) - DROPPED, #147's version wins. Still to carry over from
  those commits (67cec92 file types, d7243d3 More options, 5940a74 security review):
  1. **More file types: merged (#153; security review fixed, incl. the PC-wide file-sharing block the owner OK'd). Migration 0059
     APPLIED 2026-12-08.** Owner still to do: "Update server" -> run `tools/self-host/install-extras.ps1` once over Remote
     Desktop. Untested on Windows: the convert task, the Job Object cap, a real conversion. Then try a .docx, a .xlsx, an iPhone photo.
  2. **More options: paper size merged (#155, searchable dropdown, Tabloid / Ledger); paper type merged (#156).** Every
     MEDIATYPE except AUTO/NONE, each "New - untested", under a new "More options" (raw printers), plus a Labels preset
     (labels, single-sided, Letter, no staple/punch/booklet, no name stamp). Needs agent 0.2.3 (the website refuses special paper
     to an older agent). NO input-tray choice yet (capture a driver job with a tray chosen first); no new output trays. Owner test:
     one sheet per paper type that matters, starting with Labels from the bypass tray.
- **Printer status on home + trays/toner over SNMP (build order item 3): merged, live after the owner's next "Update server"; untested on the real printer** (agent 0.2.4: SNMP reader `apps/agent/src/snmp.ts`, `printer-supplies-reader.ts`). Website: migration
  `0060_printer_supplies.sql` (printers.supplies / supplies_at / tray_labels; APPLIED 2026-12-08), heartbeat stores the agent's
  snapshot (`lib/printers/probe-report.ts`), pill on member home (`lib/printers/home-status.ts`, `components/home/PrinterStatusPill.tsx`),
  tray names under Admin > Printers > Edit printer (`app/admin/printers/TrayNamesForm.tsx`), preview `/dev/preview?section=printerstatus`.
  Owner test once 0060 is applied and the new agent runs: (1) home shows green "Printer ready"; (2) Admin > Printers > Kyocera >
  Edit printer lists the trays about a minute later -> "Use suggestions" -> check them -> Save; (3) empty Cassette 2 -> home
  says "Ledger (11x17) is empty" within ~2 min; (4) stop the agent -> grey "not known" after ~7 min. Toner shows only to admins.
- **Big-job question: built 2026-12-17 (PR after #159)** - website asks, print-dialog jobs held, limits in Admin > Settings
  (migration 0061), copies up to 999, the 300-sheet block is gone. End-of-day: held big print-dialog jobs expire at the next
  local midnight (`organization_settings.timezone`, migration 0062, Admin > Settings); the 08:00 sweep marks them expired.
  Duplicate guard built 2026-12-17 (same person + same file + same settings within 2 min; no migration). Per-printer
  limits built 2026-12-17 (printer Access page, managers + admins, lower limit asks first, migration 0063, applied to the live DB 2026-12-17). Next migration: 0066. 0065 (print presets) applied to the live DB 2026-12-18. Dark mode + Larger text (per device, Profile > Look) built 2026-12-18, no migration. 2026-12-19 polish: printed tick + steps fill (reduce-motion backstop in globals.css), phone Users list folds to one line, approvals card lost its orange strip and filled reason box (owner: thick coloured edges look AI-made - avoid them). 2026-12-20 "slightly more sleek": card radius 14px (controls 10px), one-line card shadow, section/stat icons plain (no tinted squares).
- **Files on the print server's disk (2026-12-17, owner: "full move", every future server keeps its own files):**
  `apps/web/lib/files/` (store shaped like the Supabase bucket API, several drives via `PRINTIO_FILES_DIRS` ";"-separated,
  default `C:\ProgramData\Printio\files`, 1 GB kept free `PRINTIO_FILES_RESERVE_MB`; when only that is left a job may still use it down to 100 MB `PRINTIO_FILES_FLOOR_MB` to PRINT, and its files are deleted as soon as it completes: `finishing.deleteAfterPrint`), signed links `/api/files/<token>`
  (agent downloads through them, over the public site URL), resumable 8 MB chunk uploads `/api/uploads/<token>` with a
  progress bar, old Supabase files moved by the daily 03:00 cleanup (300 per bucket, 60 s budget) then read from Supabase
  only as a fallback. Folder locked to SYSTEM + Administrators by `tools/self-host/files-folder.ps1` (run on every update).
  Default largest file 100 MB, editable 1-200 MB in Admin > Settings (migration 0064, applied 2026-12-17). Browser links are same-site (relative); only the agent gets an absolute one. "Delete the file" on a job page
  already existed and now deletes from the disk. When the website leaves the PC (phase H) the store needs a remote backend
  that talks to the school's server: the seam is `fileBucket()`.
- **Watch (owner, 2026-12-17: security is top priority):** bigger files need stronger checks before they reach the PDF
  tools and the printer (parser exploits, decompression bombs, huge page counts; sandboxed low-rights conversion is in
  PLAN's threat model), and the server must not get bloated (retention + orphan + abandoned-upload sweeps run daily). Disk line on Admin > Storage + "Needs attention" when
  under 5 GB / near the 1 GB reserve: built 2026-12-22 (`lib/files/disk-space.ts`). Stronger file checks: not built yet.
- **Owner's order (2026-12-17):** finish this school's items first (duplicate guard, per-printer limits, uploads to the PC,
  design polish), then other organizations starting with per-server keys (TARGET-ARCHITECTURE phase D).
- **#159 (2026-12-17):** one-sided jobs stamp page 1 again (a 102-page one-sided job, 204 with stamped backs, printed
  nothing on 12-14 and showed "completed"); a job the printer never confirmed now says so on its job page (warning).
- **Duplicate guard + big-job check (build order item 4): both built (above).** Owner's final answers:
  duplicate = same person + byte-identical file + SAME settings within 2 min; big job = physical sheets x copies, defaults
  1000 B&W / 150 colour, everyone gets the prompt; website asks before creating the job ("Print anyway" / "Yes, print it",
  server re-checks); print-dialog jobs use the EXISTING `held` status (`forcedHeldReason` in `lib/jobs/create-print-job.ts`)
  and are cancelled at END OF DAY (org time zone; add `organization_settings.timezone`, default America/New_York); admins set
  limits in existing Admin > Settings; printer managers set per-printer limits for their OWN printer now (0058 manager role).
- **Speed fix part 1: merged (#150), live after the owner's next "Update server"; not tried on the printer yet** (test: two jobs
  sent close together both print in order and both say "Printer confirmed N of N pages"). A printer's next job no longer waits for the
  previous job's page-counter confirmation (PLAN "Speed, measured and fixed"). Part 2 (13% of jobs hang 15+ s fetching the
  download link) needs a week of `downloadUrlMs` data first.
- **Security update: merged (#152), live** (Next 16.4.6, zod 4, source-map-js override).
- **Build order (owner-confirmed, PLAN rounds 4-9):** (1) speed fix (above);
  (2) batch 2 above; (3) printer status on home (built, above); (4) duplicate guard + big-job check; (5) uploads to the PC (resumable, clear errors);
  (6) design polish with mockups (PLAN "Design direction" + "Front-end answers").
- **Design polish (in progress, 2026-12-18):** mockups made (Home with status pill + big Print + last 3 jobs + presets; Print page
  with copies/sides/booklet + "More options"; Job page 4 steps; Admin home "Needs attention"; one Print button on desktop) and sent
  to the owner. Built so far: Job page 4 plain steps (`PlainJobSteps`, `plainSteps()` in lib/job-progress.ts; the 7-stage
  stepper stays under "Step by step"); member Home (pill beside the greeting, one big Print, a quiet allowance line
  instead of the two status cards, last 3 jobs, Print again on printed ones). Presets built (migration 0065, each person their own, max 8). Not built: "N ahead" in the queue (needs a server count that respects RLS). Print page
  built (one printer = one quiet line; paper size, pages, finishing, colour, paper type, hole punch all under one "More
  options" with a one-line summary). Admin "Needs attention" exists (`lib/home/admin-home.ts`); theme/larger text built. Each lands as its own small PR merged to the default branch.
- **Migration 0055 (library cache) is NOT applied** in Supabase. Check what uses it before applying. 0054 and 0058 ARE applied.
- All owner answers (11 grilling rounds, design, security): `docs/PLAN-2026-12-08.md`.

## Waiting on the owner
- Real prints of the tests above.
- Shluchim printer: allowed members and price per page (~$0.08 colour).
- Weekly PC backup script (2026-11-29) was never set up; the nightly Cloudflare one replaces it (`docs/backup-restore.md`).
