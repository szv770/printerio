# Printio: features, pitch and share text

> **Keep this file true.** Every time a feature ships (or is proven, or is pulled), update it in the same pull request.
> Status words used below: **Proven** = seen working on a real device or printer. **Built, testing** = it is in the
> code and tests pass, but nobody has seen it on a real device or on paper yet. **Planned** = not built.
> The public home page (`apps/web/lib/landing-content.ts`) and the in-app "confirmed devices" banner
> (`apps/web/lib/devices/confirmed.ts`) are the two places that repeat these claims; change them together.
> Last updated: 2026-12-25.

---

## 1. The pitch (use this to explain it to anyone)

**The idea in one line.** Press Print on any phone or laptop and it comes out of the right printer, with the rules,
approvals and booklet-making a school or office actually needs.

**The problem.** Printing in a school or office is a mess. Every device needs drivers and a printer on the same
network. Staff email files to someone who prints them. Nobody knows whose pile is whose, who printed 400 pages, or
why a job vanished. Booklets (the thing schools print most) come out with tiny text and wrong page order, and
right-to-left languages like Hebrew are an afterthought.

**The answer.** Printio puts the printer in everyone's normal Print menu on Windows, iPhone, Android and Chromebook, through a
private address per device. Jobs go to a small program in the building that talks to the printer directly. An admin
sees every device and every job, sets the rules, and can switch any device off.

**The greatest features**

1. **The normal Print button, on every device.** No app to learn, no driver to install. Proven on Windows, iPhone, Android and Chromebook.
2. **Booklets done properly.** Left binding for English, right binding for Hebrew. Pages are scaled as large as they fit
   without cutting anything off, even for scans of mixed sizes. A larger 11x17 booklet is being tested.
3. **Whose pile is this?** Every page and print job carries the sender's short code.
4. **You always know where your job is.** Waiting, printing, printed or held, with a plain reason and a one-tap retry.
5. **Rules without the headache.** Groups, page limits, approvals, invite links, an activity log.
6. **Setup that explains itself.** One button, then drawn steps showing where to tap. If it does not work, the likely
   causes and a connection check.
7. **Runs on the building's own print server.** The printer never faces the internet.

**Who it is for.** Schools, yeshivos, offices and community organisations with one or a few shared printers and a mix
of Windows, iPhone, Android and Chromebook devices.

**Why it is different.** Most print-management products are built for large companies, charge per seat, and treat
booklets and right-to-left text as edge cases. Printio is built around the real day-to-day jobs of a school office.

**Business ideas (not decided, not built).** A monthly price per printer, with a free trial month; a school-year plan;
a hosted option that needs no server in the building. Pricing and billing do not exist yet.

---

## 2. Feature list

### Printing

| Feature | Status |
|---|---|
| Print from the normal Print button on Windows 11 | Proven |
| Print from the normal Print button on Android | Proven |
| Print from the normal Print button on iPhone (AirPrint profile) | Proven |
| Print from the normal Print button on Mac (Terminal or IP tab steps) | Built, testing |
| Print from the normal Print button on Chromebook (protocol must be IPPS) | Proven (6 finished jobs, seen 2026-12-25) |
| A short "Get started" list on a member's Home that ticks itself (print something; print from your phone or computer), can be hidden, and Home shows one prompt at a time | Built, testing |
| Clearer screens: Help opens on screen with short answers for the page you are on; a new print server shows its setup code at once; a five-step admin checklist in plain words; on a phone the print bar waits for a file; no icon names in the Library | Built, testing |
| Upload and print a PDF on the website, with page ranges and a preview | Proven |
| Files live on the organization's own print server, not in Supabase: uploads, print-ready PDFs, conversions and fonts are kept on its disk (one or more drives; 1 GB always left free, and when the disk is that full a job still prints from the reserve and its file is deleted right after; the folder only SYSTEM and administrators can open) and served by short-lived signed links. Big files (over about 3.5 MB) upload in resumable pieces (1 MB first, up to 8 MB on a fast connection, smaller after a failure, and by a second method when a web filter blocks the first) with a progress bar; a dropped connection resumes where it stopped, and every failure names its cause (connection dropped at 60%, link ran out, disk full). Largest file 100 MB by default, 1-200 MB in Admin > Settings. Old files in Supabase are moved over by the nightly cleanup | Built, testing. A 17.9 MB file uploaded on the real PC on 2026-12-22; the owner's big file failed on 2026-12-25 and went through after the upload was made sturdier the same day (cause not known; a failure now shows and logs its reason) |
| Disk space on the print server: Admin > Storage shows "Print server disk: 23.4 GB free of 237 GB" (every file drive, each counted once), and the admin home's "Needs attention" says when it is running low (under 5 GB) or almost full (within 1 GB of the reserve, where new files stop saving). Org admins only | Built, testing. Unit tests only: not yet seen on the PC |
| Double-sided (long edge) and single-sided | Proven |
| Flip on the short edge from the print dialog | Built, testing |
| Staple top-left or top-right | Proven |
| Two staples on the left edge ("Two staples, left"; print dialog finishing 28, website choice) | Built, testing. The printer settings are proven by labelled prints (2026-11-01, single-sided, portrait); the whole path (dialog -> gateway -> website -> Agent 0.2.1) has not been run through the real dialog/agent. Held with a plain reason: double-sided (labelled print P3 on 2026-11-01 gave ONE top-left staple, not two on the left, so it is not released), booklet, short-edge flip, landscape pages, together with hole punch |
| Hole punch, 3 holes on the left edge (print dialog finishing 5 / 78, website switch) | Built, testing. Settings proven by labelled prints (2026-11-01: single-sided, double-sided long edge, and with a top-left staple, all portrait); whole path not yet run through the real dialog/agent. Needs the printer profile's Hole punch capability switched on by an admin (off now, so it is held). Held: punch with a top-right or bottom-left staple, booklet, short-edge flip, landscape, together with two staples. The list lives in `PROVEN_FINISHING_COMBOS` (packages/shared/src/pjl.ts) |
| Booklet, left binding and right binding | Proven |
| Booklet: pages scaled to fill, blank margins trimmed | Proven (on text documents) |
| Booklet: scans measured so each scan fills its cell | Built, testing. Black-and-white scans (CCITT / JBIG2, typical of old scans) came out enlarged and cut off until 2026-11-29: the server could not read those images, so it measured only the page number. Fixed and tested on made-up scans, not yet on the reported PDF; a scan the server still cannot read is left whole |
| Booklet: no question about blank pages, an inline note instead | Built, testing |
| Booklet: preview that draws scanned pages | Built, testing |
| 11x17 booklet with Letter pages at full size | Built, testing |
| Duplicate protection (a repeat click within 30 seconds does not double print) | Proven |
| A jam or toner change does not fail a job; waiting-for-printer state | Built, testing |
| Printer feedback over port 9100: the job says "Printer confirmed N of N pages" (or that the printer needs a person) from the printer's own page counter (read before the job, then a few short checks: it must rise by the job's pages) and from the printer's JOB END message when one is caught (unique job name). The Agent sends the job as usual, then makes a few short checks (the first about 10 s after, then every 10-20 s; each may show as a job-log entry on the printer). Proven on the real printer with a test script (8 pages confirmed in about 30 s); someone else printing at the same moment can only make it look further along. Agent setting PRINTIO_PRINTER_FEEDBACK, on by default (set false to switch off); tested against a fake printer replaying the measured behaviour; the first design (listening on the open job connection) proved unreliable on the real printer and was replaced; **not yet run end to end through the real Agent** | Built, testing |
| Hebrew safety check: every file Printio rewrites (attachment removal, page range, booklet, stamp) is compared with the upload; if its Hebrew (or other non-Latin) text would change, the job is held with a plain reason and nothing is sent. Tests show no current step changes Hebrew text or fonts; the check only runs when a derived file exists and the upload has non-Latin text, is limited to a few seconds, and never blocks a job just because the check itself failed | Built, testing. **Not tested on the real printer**: how the Kyocera draws Hebrew in Type 3 / unusual CID fonts is unknown (see docs/kyocera-raw-print.md, Hebrew and fonts; test files from tools/raw-print/make-hebrew-tests.mjs) |
| PDFs whose fonts can crash the printer (Type 3 fonts, typical of a web page or AI tool saved as PDF; they crashed the Kyocera on 2026-11-15): Printio draws the file into a picture copy on the server and prints that, keeping the upload untouched. Website upload: a yellow card "This PDF's fonts can crash the office printer" with **Print as a picture copy** (may look a little softer) or **Choose another file**; nothing is sent until the member picks, and the server refuses a Type 3 web upload without that choice (never sends it raw). Print dialog (phone, PC): the picture copy is made automatically and never held when it works; the job page says in one line that it printed as a picture copy. Up to 200 pages, with a time budget that grows with the page count (under 40 s) and a 45 MB size cap; only if the copy cannot be made is the job held with a short reason and a "copy this to the AI" hint. `PRINTIO_ALLOW_TYPE3_FONTS=1` sends them as they are | Built, testing. The picture copy printed by hand on 2026-11-15 and automatically 9 times until 2026-11-29 (then a Windows path bug, fixed). The new choice card, job-page line and 200-page limit are tested only in unit tests, **not printed on the real printer yet** |
| More file types on the Print page and the phone share sheet: pictures (JPG, PNG, iPhone HEIC) and text files become a PDF in the browser; Word, Excel and PowerPoint (and ODT/ODS/ODP, RTF) are converted by LibreOffice on the print server, under its own locked-down Windows account (`printio-convert`, no network shares, memory cap, 60 s limit, zip-bomb check, links and formulas never refreshed, a minimum patched LibreOffice version, weekly updates). One conversion at a time per person, Office files up to 25 MB. The PDF then goes through the normal checks | Built, testing. Not converted on the real PC yet: needs migration 0059, the update, and `install-extras.ps1` once |
| Share a file into Printio from an Android phone's Share menu (Printio installed from Chrome). An icon installed before late October 2026 may arrive without the file (a Chrome fault, fixed in newly installed icons): the page then says to reinstall. Printio is offered for every kind of file and says so when it cannot print one. Android does not offer web apps under "Open with". On a phone with a filter, `webapk.googleapis.com` must be allowed first, or Chrome only makes a shortcut (Help says so) | Built, testing. The owner says it works on their phone (2026-12-27); a shared file has not been confirmed on paper |
| Tap-to-pick pages: tap page thumbnails (with All / First page / Last 3 / Odd / Even / Swap / Clear) or type the range; both stay in step | Built, testing |
| Print from a link to a PDF (public link or Google Drive / Docs file), admins plus anyone with early tools on; fetched safely on the server and placed in the normal Print form | Built, testing |
| Booklet builder (admins, plus anyone an admin switches early tools on for): combine up to 12 PDFs or links into one booklet: add files, press Build. The name, cover, contents page and fonts are optional (Hebrew right-to-left supported); big files go up in resumable pieces, pick pages per file, reorder; then the normal Print screen takes over with the booklet switched on | Built, testing. Not tested yet on paper |
| Approvers' own jobs are approved automatically (a "deny" rule and quota limits still apply to them); disclosed on the job like the admin bypass | Built, testing |
| Booklet builder back page: a small "Courtesy of ..." line (for example Sichos In English (sie.org)) and an optional one-line sponsor, printed on the last page; it only uses the blank pages a booklet needs anyway, so it never adds paper (otherwise the credit stays on the contents page) | Built, testing |
| Your own fonts, and Hebrew titles: an org admin uploads .ttf/.otf fonts (Admin -> Fonts, private to the organization, never in the repo, so licence-restricted fonts such as SBL Hebrew can be used); each is tagged Hebrew and/or English by the letters it covers. The Daily study form and the booklet builder offer a "Hebrew font" (the text; Printio's Ezra SIL stays the default), a separate "Title font" for the Hebrew titles (for example a heavy display font), and an "English font" (a few bundled open fonts, David Libre by default, plus your own uploaded English fonts). Hebrew titles follow the Language choice: the study names (חומש, תניא, היום יום, רמב״ם), the Chumash parsha name and the Hebrew date. A font that lacks the trop or vowels the text needs is flagged, never silently dropped | Built, testing. Rendered to PDF and looked at with 10 real fonts; the title font, the English fonts and the Hebrew titles are not looked at on paper and not printed on the real printer yet |
| A job the printer has accepted says "Sent to the printer" with a small note that it may take a few moments to start printing (instead of "Done. It printed."), on the web, in job lists and on phones | Built, testing |
| Printer feedback: once a minute the print program asks each direct-port printer how it is (the printer's own status answer, over the same port; never while a job is being sent). People see the printer's own words when it needs someone ("Add paper in cassette 2") on the Print screen, on a waiting job, and on the admin Printers page and home | Built, testing. Printer answer proven live 2026-10-28; a real paper-out or jam message not seen yet |
| Early tools switch: an admin can turn the link import and the booklet builder on for one named person (Admin -> Users -> that person), so staff can help test; off by default | Built, testing |
| Booklet builder keeps your files while you visit the library to pick more and come back; after building, "Save a copy (PDF)" gives the normal page-by-page PDF (not the folded layout) to keep and upload again later | Built, testing |
| Library browser (early tools): browse Mafteiach's Likkutei Sichos by volume and parsha, maamarim and sichos by year, tap the files you want (Hebrew, translated, unedited, notes), then they go into the booklet builder with "Courtesy of Mafteiach (mafteiach.app)" on the contents page | Built, testing. Not tested yet on a real admin session; the Mafteiach team has not been asked |
| Library: search box on every list, an "English" badge where a real English file exists, plain button names ("Original sicha", "Translated to Hebrew": מתורגם means translated INTO Hebrew, not English) | Built, testing. Not seen on a phone yet |
| Library "Sichos In English" tab: the 111 published SIE Weekly English translations of Likkutei Sichos (by volume and book), each a Google Drive file, credited "Sichos In English (sie.org)"; a copy of SIE's page from 2026-10-26, refreshed by hand | Built, testing. Owner has SIE's permission |
| Admin button "Check for new weeks" in the Sichos In English tab: reads SIE's public weekly page, adds any new week (reading its first and last pages for volume, page and where the content starts and ends) so everyone with the library sees it | Built, testing. Not pressed on the live site yet |
| English translations sit inside the Likkutei Sichos list: each sicha shows an "English (SIE)" button next to the original and the Hebrew translation when SIE translated it (matched by volume and page, read from each SIE file); SIE files are used from the first real page to the last, skipping the cover, blank page and dedication pages at the front and the blank page, copyright credits page and back cover at the back | Built, testing. 111 of 111 SIE files matched to a volume and page; match to Mafteiach checked on volume 1 (35 of 38 exact, the rest by page range) |
| Library: "Print this file" for a single choice goes straight to the Print screen; "Make a booklet" (the wizard) only when asked | Built, testing |
| "Print again" opens the Print page filled in, as if the document had just been uploaded there: the job page's main button goes to `/print?again=<job>`, which shows a banner ("Printing again: <file>. Same settings as last time (...). Change anything below."), the file name, page count and preview (the stored original is fetched by the browser from a 5-minute signed link, not re-uploaded) and every choice set to what that job used (sides and short-edge flip, copies, paper, staple corner or two staples, hole punch, booklet side / fit / sheet, page range, colour). Everything stays changeable and Print goes through the ordinary pipeline (rules, quota, held reasons). A small "Same settings, print now" button beside it keeps the one-click behaviour. If the file was removed (a few days after printing) or the job is not yours, the page says so plainly and shows the normal empty form. Only the person who sent the job can use it. Also fixed: the one-click re-print used to drop the short-edge flip and 11x17 paper on a direct-port printer; it now carries every finishing choice | Built, testing. Not tried on a real device or against the real storage link; the jobs list still has its own one-click "Print again" |
| The Print page starts clean every visit (single-sided, 1 copy, all pages, Letter, plain paper, no staple, no punch, no booklet, black and white) instead of restoring the last choices from the browser. A per-person setting on the Profile page, "Remember my last print choices" (off by default; "Start the print page with what I chose last time (booklet always starts off)"), brings back the last submitted job's choices, except the booklet. Stored per user on the server (`user_print_preferences`, migration 0056, own row only), written only after a job is submitted while the setting is on. The handoffs (booklet builder, library page range, shared / built file, Print again) still win over remembered choices. Works without the migration: a missing table means the setting is off and the Profile checkbox is hidden | Built, testing. Migration 0056 is not applied to the live database yet (apply it in the Supabase SQL editor to get the Profile setting); not tried on a real device |
| Quick controls on the Print page, one tap each: Sides (Single-sided / Double-sided) and, once Double-sided is chosen, Flip on (Long edge, like a book / Short edge, like a notepad); Booklet (Off / Left binding / Right binding) that overrides everything in one go (double-sided, no staple, no punch) and shows only the booklet options under it. Nothing is greyed out because of another choice: a tap switches what it cannot live with and the live summary line says so in plain words ("Single-sided because hole punch with a staple needs it.", "Staple turned off because a corner staple can't be placed with a short-edge flip yet."). The rules are pure functions (`apps/web/lib/print-choice-rules.ts`, table-tested, and checked against what the server holds) | Built, testing. The printer setting for the short edge is proven (labelled print); the new form control, and a short-edge job sent from the website, have not been seen on paper yet |
| Paper size on the main row, as a dropdown with a search (`components/ui/SearchSelect.tsx`, sizes and their other names in `apps/web/lib/paper-catalog.ts`: "tabloid", "ledger", "11x17", "big" all find **Tabloid / Ledger, 11 × 17 in, the same sheet, two names**). The catalog also lists Legal, A4, envelopes and more, switched off until the printer side is wired and tested for them. Offers Letter or Tabloid / Ledger, non-booklet as well as booklet (sent as PAPER=LEDGER; a booklet's sheet follows the same choice). Shown only when the printer declares 11x17 | Built, testing. A Tabloid job that is NOT a booklet has not been printed from the website yet (the print dialog's Ledger path is the same setting) |
| Paper type, under "More options" on the Print page (raw printer only): Plain plus every paper type the printer lists (Labels, Cardstock, Thick, Thin, Colored, Coated, Transparency, Envelope, Index tabs, Letterhead, Pre-printed, Pre-punched, Recycled, Bond, Fine, Vellum, Rough, Custom type 1-8), in plain words with a search. Every type but Plain is marked "New - untested". Any special paper is sent as MEDIATYPE=<type> so the printer should take it from the bypass tray; the form warns "Comes from the bypass tray: load <paper> there first, or the printer will wait and hold up every later job." Never with a booklet; cardstock is Letter only; labels, transparencies, envelopes and index tabs switch to single-sided with no staple or hole punch. A "Labels" button sets labels + single-sided + Letter + no staple/punch/booklet in one tap. No name stamp on labels, transparencies, envelopes, index tabs or cardstock. Stored as `finishing.paperType` (no migration; absent = plain); Print again restores it; a plain job sends exactly the PJL it always did | Built, testing. **None of the special paper types has printed yet** (cardstock included: an earlier MEDIATYPE=CARDSTOCK job never came out). Test each with one labelled sheet before relying on it (`node tools/raw-print/run-cardstock-round.mjs` for cardstock). Needs Agent 0.2.3 or newer (cardstock: 0.2.2); an older Agent is refused, never printed on plain paper |
| Booklet wizard: choose Letter or Ledger 11x17; the Print screen opens with the right binding side (Hebrew = right) and the chosen size | Built, testing. The printer is told to use 11x17 paper (PAPER=LEDGER), proven by a real print 2026-10-26 |
| Print from the normal Print button on 11x17 (Ledger) paper as well as Letter: the print dialog offers only Letter and Ledger (no A4/A3 or other sizes); a Ledger job is sent with PAPER=LEDGER, and a printer that does not declare 11x17 holds the job with a plain reason | Built, testing. Not seen yet from a real Windows/Android print dialog; the printer side (PAPER=LEDGER) is proven by a booklet print |
| View a printed job's document: the person who sent it and the admins/approvers of the same organization can open the stored PDF from the job page ("View original file" and "View as sent to the printer"), until the retention window ends or the sender deletes it; a short-lived link is made on each click; no access across organizations and none for a platform super admin | Built, testing |
| Library: Daily study tab (early tools): today's (or any day's) Chumash with Rashi, Tanya, Hayom Yom, Rambam 3 chapters and Rambam 1 chapter, as a booklet whose pages are filled edge to edge (the fewest sheets that stay readable, largest font that fits). Hebrew on the left and English on the right, side by side with the verse number between and Rashi in a shaded box (or Hebrew only, or English only, chosen each time); Regular Letter or 11x17. Printio fetches a day once, from the Chitas & Rambam booklet page that Chabad.org pointed the owner to (chitas-site.vercel.app), and keeps it, so nobody uploads anything. Hebrew is set in Ezra SIL with every vowel and cantillation mark. Thank-you credit on the screen and at the end of every booklet. Not yet printed on a real device | Built, testing (needs migrations 0050 and 0051)
| Daily study booklet, second version: (1) a front page with the title and the date in Hebrew and English and a list of what is inside, one row per day, without page numbers (for example "Monday: Chumash with Rashi, Tanya, Hayom Yom, Rambam (1 perek)"; names follow the Language choice; only the studies really included); (2) several days in one booklet: a first and last day (up to 7), arranged By day or By study, with a "Skip days that are not available" tick box (off: it stops and names the days); (3) column widths when both languages are shown: Automatic measures each study's text and gives Hebrew 30 to 50% so English, usually longer, gets more room and the booklet needs fewer pages, or Even / Wider English / Much wider English; (4) font weights: uploaded files are grouped into families and each file's weight is read from the font file, so titles use the family's Bold, the text its Regular and Rashi its Regular, shown in a "Fonts" section where each can be changed (a one-weight family uses it for everything; bold is never faked); (5) a cleaner look: a thin rule under each study title, a small ornament under day headings, a lighter Rashi shade, and a footer with the date and page number | Built, testing. Rendered to PDF and looked at on screen with the bundled fonts and a stand-in multi-weight family; not looked at with the owner's real font families, not printed on a real printer. No migration |
| Daily study booklet, nicer pages (2026-12-28): titles, chapter headings and Rashi's opening words are bold in Hebrew and English and the text runs on after them in the regular font; each language's title stands over its own column with the portion under it; Rashi on one verse is one light panel; Hebrew or English alone shows the verse numbers; Hayom Yom's lessons are labelled; the front page of a one-day booklet lists each study with what is learned. Booklets start in SBL Hebrew when an admin has uploaded it (Chitas and the booklet builder), and a Hebrew font without a bold file (SBL has none) is drawn thicker for titles. Hebrew words inside the English keep their vowels. Usually fewer pages (the sample day: 28 instead of 32, Hebrew alone 12 instead of 16) | Built, testing. The owner saw the bold titles on the live site and likes them (2027-01-01); a real print is not confirmed |
| Library, new look (2026-12-28): one row of tabs (Chitas & Rambam first), a day picker with the Hebrew date and 1 to 7 days, studies in one list, everything optional under "More options" and one "Make the booklet" button; Likkutei Sichos and the year lists have a volume or year picker and a jump to a parsha; chosen files sit in a bar with Print or Make a booklet; the tab is kept when you go back. Fixed: Likkutei Sichos showed only volume 1 and no "English (SIE)" button since Mafteiach changed its page | Built, testing. Not yet seen on a real phone |

### People and rules

| Feature | Status |
|---|---|
| Sign in with an emailed link; sign-in code box for a different browser | Built, testing |
| Sign in with Google (any Google account; it gives no access without an invite or an allowed domain). The button switches itself on when the Google provider is enabled in Supabase (no setting on the PC); on an invite link it comes first and the invite is kept. | Built, testing. Not tried yet with a real Google account |
| New members choose a display name once, right after joining (prefilled from Google); their print code is made from it | Built, testing |
| Privacy Policy and Terms of Service pages (`/privacy`, `/terms`), linked from the home, sign-in and invite pages | Built, testing |
| Presets: each person saves their own named print settings (copies, sides, booklet, staple, colour, paper size and type, hole punch; never pages), up to 8. On the Print page: tap one to set everything, "Save these settings" with a suggested name, Edit to remove. On Home they open the Print page already set. Nobody else sees them, admins included (migration 0065, own-rows-only RLS) | Built, testing. Not yet used on a real device |
| Look, per device: Light / Dark / Same as phone, and Larger text, under Profile ("For this device only", saved in the browser, applied before the page draws). On a computer, admins see one Print button (the sidebar) instead of two | Built, testing. Not yet seen on a real device |
| Job page: while a job waits, "Waiting for the printer" says how many jobs are ahead on the same printer ("2 jobs ahead of yours", "Yours is next"). Only the number is shown, never whose jobs; it refreshes with the page | Built, testing. Not yet seen with a real queue |
| Daily study: "Front page" on/off (on by default, remembered on the device); off starts the text on page 1 under a title | Built, testing. Not yet printed |
| Name stamp: the sender's small grey code (bottom-right). Double-sided: every back side, plus one stamped blank last page for an odd count. One-sided: on page 1 only (owner, 2026-12-17: stamping every back doubled the pages, and a 102-page one-sided job, 204 with backs, printed nothing on 2026-12-14). Booklets keep the cover-sheet stamp; cardstock, labels, transparencies, envelopes and index tabs get none | Built, testing. **Not printed on the Kyocera yet** (2026-12-08) |
| Big-job question instead of the old 300-sheet block: a job over the limit (sheets = pages x copies, halved when double-sided; default 1000 black-and-white / 150 colour, set in Admin > Settings > Printing) is never refused. The website asks "This is a big job ... Yes, print it / Go back"; a print-dialog job is held with a plain reason (send it from the website) until the end of the day in the organization's time zone (Admin > Settings > Printing, default New York; migration 0062), then the daily sweep times it out. Everyone gets it, admins too. "Print again" and finishing a held booklet do not ask twice. Copies now go up to 999 (was 99) | Built, testing. Needs migration 0061 for the Settings fields (without it the defaults apply). Not tried on a real device. A printer's managers or an admin can set that printer's own limits on its Access page (migration 0063, applied); the lower of the printer's and the organization's limit asks first. The daily sweep runs at 08:00, so a held big job shows as timed out from then |
| Duplicate guard: the same person sending a byte-identical file with the same settings within 2 minutes is asked "You just sent this ... Print it again?" on the website (one question together with the big-job one); a print-dialog duplicate is held until the end of the day. Only jobs that were sent or are on their way count (a held, failed, cancelled or expired one does not). "Print again" never asks. Fingerprint stored as `finishing.duplicateKey` (no migration) | Built, testing. Not tried on a real device |
| Never the same job twice: the print server keeps its own list of what it already sent, so a job that was sent just before the internet dropped is not printed again when it comes back; only a person's "Try again" or "Print again" prints it once more | Built, testing. Not tried on the real printer |
| Cancel stops a job that a print server already picked up: it asks the website once more right before sending. If the website cannot be reached for about 5 seconds, it prints | Built, testing. Not tried on the real printer |
| A finished job the printer never confirmed (it took the file but reported no pages) shows "Sent, but the printer didn't confirm it printed" with a warning, not "Sent to the printer" | Built, testing (job page only; the job lists still say Completed) |
| Who can print to a printer: each printer is open to everyone (default) or restricted to an allowed list; administrators always may. A restricted printer is hidden from everyone else, or (switch "Everyone else can see it") shown greyed out with "Ask a printer manager". Printer managers edit only that printer's list (plain members). "Remember my last choices" never picks a restricted printer. Enforced on the server for website and print-dialog jobs; the database hides hidden printers | Built, testing (2026-12-08). Print dialog still offers the printer to everyone (jobs from people not on the list are refused) |
| Invite people with a link; the link carries the code through sign-in | Built, testing |
| Paste an invite link or code on the "you need an invite" page | Built, testing |
| Groups, page limits, approvals, who can print what | Proven |
| "Who can join": invite only, or invite plus allowed email domain | Built, testing |
| Activity log | Proven |
| Sender's code on every printed page and in the printer's job name | Built, testing |

### Devices and setup

| Feature | Status |
|---|---|
| A private address per device; any device can be switched off or deleted | Proven |
| Printer name per device: `Printio-<printer>-<user code>` | Built, testing |
| "Print from your phone or computer": one button makes the code, then steps with drawn pictures of each real screen (Windows, Chromebook, Android, iPhone/iPad; Mac offers the website first), "It printed." by itself, "Start over" | Built, testing. The new screens have not been followed on a real device; Mac has never connected |
| "Test my connection" check under "It didn't work" in the set-up, result visible to admins | Built, testing |
| "Did it come out OK?" follow-up and per-setup status for admins | Built, testing |
| Banner showing which devices are confirmed | Proven |
| Install as an app (home screen) | Built, testing |

### Admin and server

| Feature | Status |
|---|---|
| Admin pages: people, printers and devices, rules and limits, reports, approvals, all jobs, settings | Proven |
| Live job list that refreshes by itself | Proven |
| Update the print server from the website, with live progress | Built, testing |
| See on the print server page whether the website rebuild after an update finished or failed (interim, while the site runs on the office PC) | Built, testing |
| Print agent and gateway run as Windows services that restart themselves | Proven |
| Each print server signs in with its own key: the print-dialog gateway uses its server's key, so it can only reach its own school's devices and jobs, and revoking the server cuts it off. The old shared password still works for one release, with a note on the print server page while it is used | Built, testing. Not yet run on the real PC (the gateway must be able to read the agent's stored key there) |
| Printer status on the member home page: a calm pill (green "Printer ready", amber with the printer's own words or "Ledger (11x17) is empty", grey "Printer status not known right now" when no report for ~7 min); tap for details. Paper-tray levels and toner/staples read by the print agent over SNMP (standard Printer MIB); toner and the tray list only for admins; admins name each tray (Admin > Printers > Edit printer) | Built, testing. Not yet seen on the real printer: needs migration 0060 and an agent that sends trays (not tried against the Kyocera) |
| Weekly cleanup of old files | Proven |
| Dashboard for the Printio team (`/platform`): every school with trouble first (green / yellow / red with the reason: print server offline or out of date, printer trouble, jobs stuck or failed today, last website update), and one school's print servers, printers and recent problems by kind and time. Looking only; never a document, file name or person. Three roles (Owner, Developer, Secretary), only an Owner manages people, and everyone signs in a second time with a code from an authenticator app. Each look at one school is recorded | Built, testing. Tried on a local copy of the database and sign-in service, not on the live one. Needs migration 0066 and the first Owner set by hand (docs/deployment.md) |
| "Apply for your school" (`/apply`): a short form with no account (school, name, email, phone, people, printers, note, agree to terms), protected against robots and limited per visitor and per day. Off until the Owner turns on "Taking applications"; only then does the home page link to it. Applications land on the dashboard (menu count and a line on All schools) for the Owner and Secretary to approve or decline, with a private note. No email is sent by the app | Built, testing. Automated tests and a local database only. Needs migration 0068 |
| Adding a school from the dashboard: name, time zone and first admin's email (filled in from an application), one click makes one school even if pressed twice, then an invite link and ready-to-send email text to copy | Built, testing. The first admin's sign-in from that link has not been tried end to end. From an application it needs migration 0068 |
| Pause / resume a school (Owner or Developer, on the school's page): people can sign in and see their jobs, nothing new is taken from the website, phones or computers (checked on the server), jobs already sent finish. Both are recorded | Built, testing. Not tried with a real phone or computer: what the device's own print window says is unknown. Needs migration 0068 |
| "Help from Printio" (support access, Admin -> Help from Printio): "Look only" (how printing is set up; never people or documents, names blanked) is on for every school until its admin turns it off with one switch. For more, the admin allows Fix printing (suggested) or Full help for 24 hours, sees the time left, stops it at once, and reads a list of everything looked at or changed. When the team asks, the school's admins get a pop-up on their next admin page ("Allow for 24 hours" or "Not now", which declines) and an item on the admin home. On the team's side: ask for access, the same printer, print server and print settings changes, a fixed set of help buttons (refresh status, restart the queue or print server program, clear temporary files, get logs, check for updates, print a test page), people and documents at Full help only, and each school's setup progress (six ticks from real data, no access needed). "See their screen together": a plain Windows Quick Assist guide on both sides | Built, testing. Unit and database tests only: not used with a real school or print server; Quick Assist steps written from Microsoft's pages, not tried. Needs migration 0067 |
| Early warnings ("Know before they do"): a small watcher outside the school looks every few minutes. The school's admins see a calm note above "Needs attention" (what happened, and whether the Printio team has been told or is on it), then "Solved". The team sees per school what was noticed, since when and who decided (a fixed rule, or the AI judge Jev), presses "I'm on it" (written to the school's record), and sees whether the watcher itself is looking and what Jev cost today. Emails go out Sunday to Friday, 7 AM to 10 PM, never on Shabbos or Yom Tov. Only for schools with Look only on and not paused (docs/early-warnings.md) | Built, testing. Not deployed yet, not yet run on a real school. Unit, database and preview-page checks only. Needs migration 0069 and the watcher |
| Whole-setup security review | Planned |

### Public website

| Feature | Status |
|---|---|
| Public home page, shown to everyone (signed-in people get an "Open Printio" button and an "About Printio" menu link) | Built, testing |
| Home page demo: pick a device and a finish, press Print; stapling and booklet folding-and-stitching are animated | Built, testing |
| Home page demo: optional synthesized sound (off by default) timed to the staple and fold | Built, testing, needs an ear-check |
| Home page: an 8 page booklet you can flip through, English and Hebrew (mirrored) | Built, testing |
| "I have an invite" box on /join: paste an invite link or code | Built, testing |
| Guided tour (members 4 steps, admins 5), offered once and replayed from Help | Built, testing. Switched on 2026-12-27 after the owner saw the pictures; not yet walked on a real phone |

### Planned (see `docs/ROADMAP.md`)

Recorded 2026-11-15 in `docs/BACKLOG.md` (owner asks, not started): repeat one page many times per sheet; re-print a finished job with the same settings but different finishing; every staple option (audit of what is missing, then prove each on the printer).

Browse a library (Mafteiach first) and print from it; a booklet builder that combines
several texts with a cover and contents page; tap-to-pick pages; saved booklets; email alerts when a printer or the
server goes offline; printer status (jam, toner, paper); a test lab for printer settings; students and
Chromebooks with their own limits.

---

## 3. Share text (copy and paste)

**WhatsApp status, short**

> New project is up and running: Printio.
> Press Print on your phone or laptop and it comes out of the right printer. Windows, iPhone, Android and Chromebook all work.
> Real booklets, left or right binding, with each page as big as it can be. Invite only for now.

**WhatsApp status, with a few highlights**

> Printio is live (invite only for now).
>
> - Print from the normal Print button on Windows, iPhone, Android and Chromebook
> - Booklets that read the right way, left or right edge
> - Every page carries the sender's code, so nobody grabs the wrong pile
> - Rules, approvals and one link to invite your whole staff
>
> Want in? Message me.

**One line for a friend**

> I built a print system for schools: you press Print on any device and it comes out of the right printer, with proper booklets.

**Do not say** (not true yet): that Mac is confirmed, that it has paying customers, or that it is
available to the public.

---

## 4. How to keep this up to date

- New feature merged: add a row in section 2 with the right status, and add it to `FEATURE_ROWS` in
  `apps/web/lib/landing-content.ts` if visitors should see it.
- A device or feature proven on real hardware: change the status here, and the device list in
  `apps/web/lib/devices/confirmed.ts` for devices.
- A feature switched off or removed: say so here the same day.
