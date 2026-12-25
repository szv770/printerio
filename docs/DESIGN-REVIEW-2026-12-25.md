# Printio design and clarity review (2026-12-25)

Review only. No product code changed, nothing committed. Branch looked at: `ux-review` = `origin/claude/upcoming-large-project-3d2j9p` (271ebdd).
Seen with a local database (made-up school, member, brand-new member, admin, brand-new school) and `next dev`, at 390 and 1280 px.
Screenshots (`shots/`) were not kept in the repo. In full-page shots the bottom tab bar or header can appear in the middle of the picture; that is the screenshot, not a bug.
All paths below are under `apps/web/`.

## 0. Not design, but fix first: members' website prints skip the print rules and limits (verified; fixed 2026-12-25)

- The database lets only admins read `quotas`, `print_policies`, `policy_rules` (`supabase/migrations/0006_rls_policies.sql:223-247`, no later policy).
- The website's Print action reads them with the member's own sign-in (`app/(dashboard)/print/actions.ts` -> `lib/jobs/create-print-job.ts:574` -> `lib/policy/build-facts.ts`), so a member gets "no rules, no limit".
- Tested: rule "over 50 pages needs approval", 60-page PDF. Member: `approved / allow`. Admin with the admin bypass off: `pending_approval`.
- Members also see "No limit is set for you" on Usage and no allowance line on Home (`shots/member-usage-390.png`), although limits of 500 and 100 sheets existed.
- Smallest fix: evaluate rules and quota with the service-role client (scoped to the session's organization); add a member read policy or server read for the member's own limit; add a member-level test. Size S. Phone/computer print-dialog prints use the service role and are not affected (from code, not run).
- Not checked against the live database. If someone changed policies there by hand, it may differ.

## 1. The 15 worst problems, worst first

### 1. Help opens off the screen (every page, both widths)
- Shots: `help-chaya-390.png`, `help-chaya-1280.png`, `help-admin-a-390.png`, `help-admin-a-1280.png`.
- Members: the box starts 330 px above the top of the screen; no title, no close button. Admins: squeezed into the side menu (207 px wide on desktop).
- Why: the dialog is drawn inside the header (`backdrop-blur`) / side menu (CSS transform), which traps `position: fixed`.
- Fix: render it with `createPortal(..., document.body)`. Files: `components/help/HelpMenu.tsx`, `SpotlightTour.tsx`. Size S.

### 2. A new school cannot find the print server's setup code
- Shot: `school-addserver-done-390.png`.
- After "Add print server" (first server) the app jumps to the server's page, which says "run its enrollment code" but shows no code, and offers "Update now" for a computer that never connected.
- Why: `/admin/agents` redirects to the only server (`app/admin/agents/page.tsx`); the code is only on the list card. The way back is a small link "Manage print servers (rename, delete, setup code)".
- Fix: do not redirect while status is `pending`; or show the code on the detail page; hide the update card for pending. Files: `app/admin/agents/page.tsx`, `[agentId]/AgentDetail.tsx`, `[agentId]/UpdateBanner.tsx`. Size S.

### 3. Adding a phone or computer is a page of technical text
- Shots: `add-iphone-390.png`, `add-android-390.png`, `add-windows-390.png`, `add-chromebook-390.png`, `add-mac-390.png`.
- Two addresses (50+ random characters each) with two blue Copy buttons, a warning, "Test my connection", a grey note, then 4-7 steps. "Hostname", "full address", "Unsigned Profile", "IPPS", "queue".
- Why: an iPhone user needs neither address; everyone else needs exactly one.
- Fix: section 2. Files: `app/(dashboard)/devices/DevicesView.tsx`, `lib/devices/present.ts`. Size M.

### 4. The admin's setup checklist is written for a developer
- Shot: `school-overview-390.png`.
- "Register the Windows Print Agent", "Agent heartbeats", "enrollment code", "finishing profiles", "docs/agent-install.md", "there is no self-signup, by design". "Invite" opens Users, not Invites.
- Fix: rewrite titles to one short line each (section 3). Files: `lib/admin-setup-checklist.ts`, `components/home/SetupCard.tsx`, `app/admin/page.tsx`. Size S.

### 5. Printer setup offers two paths, and the guided one is the old one
- Shots: `school-setup-390.png`, `school-wizard2-390.png`, `school-addqueue-390.png`.
- The wizard is for Windows print queues. It says go to "Admin -> Agents" and click "Register new agent" (neither exists), mentions a `.bat` path and a `docs/` file. The add-queue form defaults to "Windows queue" and asks for Key, Label, Description, Icon (8 choices), comma-separated paper sizes. The proven path is "Straight to the printer".
- Fix: one "Add a printer" form: name, printer's IP address, what it can do; default to direct; put queues, key and icon under "Advanced". Retire or hide the wizard. Files: `app/admin/printers/PrintersPanel.tsx`, `setup/*`. Size M.

### 6. "All devices" opens with an internal testing panel
- Shots: `admin-devices-390.png`, `school-devices-390.png` (shown even with no devices).
- Four cards "Does each way of adding a device work?" with "lpadmin", "bare hostname", four blue "Mark as Confirmed working" buttons, above the actual people. The Windows label says "shared printer by name", which the member page says does not work.
- Fix: move to the platform owner's dashboard, or a closed section at the bottom; correct the label. Files: `app/admin/devices/SetupStatusPanel.tsx`, `page.tsx`, `lib/devices/setup-feedback.ts`. Size S.

### 7. Nothing leads a new person to set up their phone
- Shots: `new-home-390.png`, `member-profile-390.png`.
- Home has Print and "add to home screen". "My devices" is hidden in the "Me" sheet. The main selling point (the normal Print button) is never mentioned.
- Fix: checklist card on Home (section 3). Files: `app/(dashboard)/home/page.tsx`. Size M.

### 8. Two warning banners before "Add a device"
- Shot: `new-devices-fold-390.png`.
- Green "confirmed working on..." and a long orange "Beta" paragraph about "Letter and Ledger" and re-adding, shown to people who have no device. Half the first screen.
- Fix: delete Beta (or one line, only for people with a device added before the paper change); move "tested on" into the type picker. Files: `DevicesView.tsx`, `components/devices/ConfirmedBanner.tsx`. Size S.

### 9. The job page says two different things
- Shot: `member-job-390.png`.
- "Sent to the printer. It may take a few moments to start printing" with all four steps ticked, including "Printed".
- Fix: when the printer did not confirm, leave "Printed" un-ticked; when it did, headline "Printed". Files: `lib/job-progress.ts` (plainSteps), `lib/job-headline.ts`. Size S. Ask the owner first: the current headline wording looks deliberate.

### 10. One job, different words and colours
- Shots: `member-home-390.png`, `admin-jobs-390.png`, `member-jobs-390.png`.
- "Approved" is a green dot on Home and yellow in All jobs. Also "Sent to printer" / "Sent to the printer", "Awaiting approval" / "Waiting for approval", "Waiting for a printer" / "for the printer". My jobs shows a 7-segment bar ("Step 4 of 7"), the job page 4 steps; a cancelled job reads "Stopped at: Submitted" with a pink bar.
- Fix: one status table (label + colour) used everywhere; use the 4-step model in the list. Files: `lib/job-status-labels.ts`, `app/(dashboard)/jobs/*`, `components/home/RecentJobs.tsx`, `app/admin/jobs/JobsView.tsx`. Size M.

### 11. Print server page is a wall of nine folding cards
- Shots: `admin-serverlist-390.png`, `pv-serverdetail-390.png`.
- Connection, This computer, Version, Taking new jobs, How fast it picks up jobs, Print queues, Maintenance, Logs, Recent requests; "Last synced", "Last request done", "heard from".
- Fix: one status card ("Working" + Update), one "Fix a problem" card (restart, logs), everything else under Advanced. Files: `AgentDetail.tsx`. Size M.

### 12. Print page: the buttons cover the choices on a phone
- Shots: `member-print-390.png`, `member-print-chosen-390.png`, `school-print-390.png`.
- The sticky Print panel plus tab bar take about a quarter of the screen before a file is chosen. New school: the "no printer" warning is hidden behind it.
- Fix: show the sticky panel only after a file is chosen; put the no-printer message at the top. Files: `app/(dashboard)/print/PrintForm.tsx`. Size S.

### 13. Home asks questions before showing your jobs
- Shot: `member-home-390.png`.
- "Did it come out OK?" (two big buttons) and "Keep Printio on your home screen" push "Last jobs" off the screen. "Sharing files is not supported on iPhone yet" is noise.
- Fix: one prompt at a time, compact; drop the iPhone sharing sentence. Files: `components/devices/SetupFeedbackCard.tsx`, `components/pwa/InstallCard.tsx`. Size S.

### 14. The Library prints icon names as words
- Shot: `member-library-1280.png`.
- Headings read "expand_more בראשית" and "expand_more ... share": the source site's icon names came through as text.
- Fix: strip them when reading the page (and from already cached pages). Files: `lib/library/mafteiach-fetch.ts`, `components/library/LibraryBrowser.tsx`. Size S. Seen locally with live Mafteiach content.

### 15. The admin dashboard repeats Print three times and buries the news
- Shots: `admin-overview-390.png`, `admin-overview-1280.png`.
- Header "+ Print", sidebar "Print a document", a giant blue Print block in the middle of the dashboard, then 8 recent jobs.
- Fix: drop the giant block for admins, show 3 jobs. Files: `app/admin/page.tsx`. Size S.

### Smaller
- Make a booklet (`member-booklet-390.png`): about 12 fields, Build button two screens down. Move size, pages, fonts, sponsor under "More options" (`components/booklet/BookletBuilder.tsx`, S).
- "Add device" on the admin page goes to the admin's own devices; call it "Set up my own".

## Pages that are fine
Groups, Activity log, Fonts, Profile, Login, join, invite link, welcome (name), no-access, 404, privacy, public home, Approvals (very good), Reports, Monthly limits, Settings, Invites, Users (desktop), Storage, Platform pages (from preview), job page layout.

## 2. "Add a device" redesigned

**What to call it.** Do not say "device" alone. Say **"Print from your phone or computer"** (page), **"Set up this iPhone" / "Set up this computer"** (button, detected), **"Your phones and computers"** (list), admin tab **"Phones & computers"**. Never "address", "hostname" or "queue"; say "printer code" (Android) and "printer link" (Windows). "Print server" becomes "school print computer" for members.

**Today, counted**

| Kind | Printio screens | Choices / buttons in Printio | Steps on the device | Unfamiliar words |
|---|---|---|---|---|
| iPhone / iPad | 3 | 6 types + name; then 5 buttons | about 11 taps | hostname, profile, Unsigned Profile, passcode warning |
| Android | 3 | 6 + name; 4 buttons | about 10 | hostname, bare hostname, Default Print Service |
| Windows | 3 | 6 + name; 4 buttons | about 10 | full address, IPP Device, TCP/IP, Autodetect |
| Chromebook | 3 | 6 + name; 4 buttons | about 9, four fields | IPPS, IPP, queue, driver, IPP Everywhere |
| Mac | 3 | 6 + name; 5 buttons | 2-4 | Terminal, lpadmin, IPPS, queue |

**For every kind**
- Screen 1: "Set up this <thing>" plus a small link "I'm setting up something else" (shows Android, iPhone/iPad, Windows computer, Mac, Chromebook; drop "Something else", add the line "Not listed? Print from this website").
- No name field. Name it automatically ("Mendel's iPhone"); `createDevice` only needs a non-empty string. Renaming later does not exist today and would be a small extra.
- Show only the one code this kind needs. Run the connection test by itself and show it only when it fails ("This Wi-Fi is blocking printing. Try another Wi-Fi.").
- Replace "shown only once, turn it off and add it again" with one button: "Start over" (turns the old one off, makes a new one).
- End button "Done", then "Now print anything. We'll tell you when the first one arrives." (first-print status already exists).
- Set up on the thing itself. If someone picks a different kind, say "Open printio on that <thing> and tap Set up" and keep "continue here anyway" as a link.

**iPhone / iPad** (works on a real iPhone per FEATURES.md)
1. "Print from this iPhone" [Set it up]
2. [Get the printer file] then "Tap Allow, then Close."
3. "Open Settings. Tap Profile Downloaded. Tap Install. It says Unsigned, that is normal. Tap Install." [Done]
4. "To print: Share, Print, choose Printio."
- Possible with today's code: `addDeviceAction`, then the existing form POST to `/api/devices/airprint-profile`. Keep two taps; an automatic download after the server reply may be blocked by Safari (not tested).
- Only Safari can install it. In another browser or the home-screen app, say "Open this page in Safari" and copy the page link, never the secret (home-screen app behaviour not tested). If "Profile Downloaded" is missing: Settings > General > VPN & Device Management.

**Android** (works on a Pixel 8)
1. [Set it up]
2. [Copy printer code]
3. "Open Settings and search for Printing. Tap Default Print Service, the 3 dots, Add printer, Add by IP/hostname. Paste. Tap Add." [Done]
- A web page cannot open that settings screen. Only the bare code works (`docs/ipp-printing.md`). Samsung menus differ and are not tested.

**Windows** (works on Windows 11)
1. [Set it up]
2. [Copy printer link] and [Open printer settings] (`ms-settings:printers`, a standard Windows link; not tried from this app)
3. "Add device. Add manually. Choose 'using an IP address or hostname'. Device type: IPP Device. Paste. Next." [Done]
- Do not build a one-click script: the scripted routes already failed (`docs/ipp-printing.md`).

**Chromebook** (never confirmed)
- First screen: "Chromebooks are still being tested. The sure way: print from this website." [Print a file] and a link "Try adding the printer".
- The try path keeps today's four fields, each with its own Copy button. A school-managed Chromebook may not allow it. A Google Admin push would share one code among all Chromebooks, so jobs would not show who printed (inference).

**Mac** (never tested)
- Same pattern as Chromebook. The try path: one Copy button for the Terminal line. The code comment says the iPhone file also serves Mac; if a test proves it, Mac becomes the iPhone flow. Test that before building anything.

## 3. Onboarding: a checklist and a rebuilt tour

### Member checklist (card on Home, replaces the install card until done)
| Item | Ticks when | Leads to | Skip |
|---|---|---|---|
| Print something | the person has any print job | `/print` | yes |
| Print from your phone or computer | a device of theirs has connected (`last_seen_at` or `first_job_at`) | `/devices?add=1` | yes, "Not now" |

Name is already asked on the welcome screen. "Add to home screen" stays a separate one-line offer (it cannot be ticked across devices). No printer yet, or no printer they may use: show one sentence ("Your school's printer is not ready yet. Ask your admin.") instead. Hide when both are ticked or dismissed. Stored in the browser is enough to start; a database column if it must follow the person.

### Admin checklist (existing SetupCard, reworded)
| Item | Ticks when | Leads to |
|---|---|---|
| Connect the school print computer | a server is online (merge today's two steps) | `/admin/agents`, with the setup code visible |
| Add your printer | a printer with a print setup exists | `/admin/printers` |
| Print a test page | any job for that printer completed | the printer's "Send test print" |
| Invite people | an invite exists or members > 1 | `/admin/invites` |
| Set limits and approvals (optional) | a rule or limit exists | `/admin/policies` |

Skippable: the test page and the last one. Add "Skip" per optional item and keep the card collapsible.

### Why the old tour failed
1. **Trapped in the header / side menu** (same cause as problem 1). The tour is drawn inside `HelpMenu`, so its "full screen" dark layer would be limited to the 56 px header or the side menu. Verified for the Help box; for the tour this is a strong inference, as it is switched off and was not run.
2. It started by itself for every new person.
3. 11 steps each, jumping between pages, some waiting for a click, each a paragraph.
4. Admin steps pointed at things hidden in the phone menu or in closed sections, and at the old wizard.
The code comment (`lib/onboarding-content.ts`) records the owner's decision of 2026-10-25: layout hard to follow after the redesign.

### New tour: rules
One screen only, no page jumps, no "click to continue". One short sentence per step. Starts from a "Show me around" button on the checklist and from Help, not by itself. A step whose button is not on screen is skipped, never shown floating. Pick the *visible* match for an anchor. Render into `document.body`. Check every step at 390 and 1280 before switching on.

### Member tour (4 steps, on Home)
Positions measured in the running app.
| # | Says | Button | 390 px | 1280 px |
|---|---|---|---|---|
| 1 | "Print a file from here." | big Print (`home-print-cta`) | yes | yes |
| 2 | "Use your phone's normal Print button. Set it up here." | checklist button (new, `home-setup-phone`) | built with the checklist | same |
| 3 | "See if it printed." | My jobs (`nav-my-jobs`) | bottom tab | top menu |
| 4 | "Stuck? Tap Help." | Help (`help-button`) | top right | top right |

Step 2 depends on the checklist card. Without it: the "Me" tab at 390 and "My devices" in the top menu at 1280 (both need a new anchor).

### Admin tour (5 steps, on Overview)
| # | Says | 390 px | 1280 px |
|---|---|---|---|
| 1 | "Finish these to start printing." | setup card (`admin-setup`; skipped when done) | same |
| 2 | "Problems show up here." | Needs attention (`admin-overview-stats`) | same |
| 3 | "Printers, people and rules are here." | menu button, top left | "Printers & devices" in the side menu (new anchor) |
| 4 | "Print your own file." | "+ Print", top right | "Print a document" |
| 5 | "Help is here." | **no Help button on screen today** (it is inside the menu): add a "?" to the phone top bar | Help in the side menu |

The setup card and Needs attention are panels, not buttons; steps 3 to 5 are real buttons.

### Help: what is there now
One tab, "Glossary", 9 entries (`lib/onboarding-content.ts`). No "how do I", nothing about phones, failed jobs or who to ask.

| Entry | Problem |
|---|---|
| Quota | app says "Monthly limits"; "colour-weighted sheets" is unreadable |
| Approval | fine, but app says both "Awaiting" and "Waiting for approval" |
| Policy / rule | app says "Print rules" |
| Booklet | about page scaling; does not say what left and right binding are |
| Duplex | app says "Double-sided" |
| Printer profile | app says "print queue"; members never see it |
| Agent | app says "print server" |
| Job status | wrong: lists Draft ... Preparing, Printing, Completed; screens show Received, Waiting, Sent, Printed |
| Enrollment code | app says "setup code" and "invite" |

The small folding notes are good and can stay: "How rules work", "How this is counted", "About status and test prints" (still says "set up each Windows queue first"), "How long files are kept".

**Replace with** 3 to 5 questions for the page you are on, then "Ask your admin":
| Page | Questions |
|---|---|
| Home / Print | How do I print? How do I make a booklet? Why can't I press Print? |
| My jobs / job | Where are my pages? What does Waiting mean? How do I cancel? |
| Phones & computers | How do I set up my phone? Nothing printed. |
| Admin overview | What do I set up first? What does "needs attention" mean? |
| Printers / servers | The computer shows offline. The printer shows a problem. |
| People / invites | How does someone join? What can an approver do? |
| Rules / limits | What happens when two rules fit? Do limits apply to admins? |

## 4. Repeated design flaws: fix once

| Flaw | Where | Fix |
|---|---|---|
| Coloured notice boxes made by hand (49 places) | devices, jobs, admin | new `components/ui/Notice.tsx` (info, warning, success, danger; one title, one line) |
| Everything is a folding card; pages of 4 to 9 closed cards | server, printers, settings, reports | show the one thing people came for; `Collapsible` only for advanced |
| Several filled blue buttons at once | All devices, device addresses, admin overview | one primary `Button` per screen, others secondary |
| Status words and colours differ | home, jobs, admin jobs | one table in `lib/job-status-labels.ts`, one `StatusDot` mapping |
| Developer words (Agent, enrollment code, profile, queue, heartbeats, `docs/...`) | checklist, server, wizard, glossary | word list: school print computer, setup code, printer, invite, limit, rule |
| Two words for one thing: Users / people, device / phone, limit / quota | menus, help | pick one each |
| Help text under every title and field | most admin pages, booklet, fonts | `PageHeader` description only where the title is unclear |
| Times with seconds and full dates next to short ones | server page | use `components/LocalTime.tsx` everywhere |

## 5. Pull requests that do not share files

| PR | What | Files it owns | Problems |
|---|---|---|---|
| 1 (first, small) | Rules and limits apply to members | `lib/jobs/`, `lib/policy/`, new `supabase/migrations/*` + `schema.sql` | section 0 |
| 2 | Phone and computer setup | `app/(dashboard)/devices/`, `components/devices/`, `lib/devices/`, `app/admin/devices/` | 3, 6, 8, part of 13 |
| 3 | Help, checklists, tour, Home | `components/help/`, `lib/onboarding-content.ts`, `lib/admin-setup-checklist.ts`, `components/home/`, `components/shell/`, `components/pwa/InstallCard.tsx`, `app/(dashboard)/home/`, `app/admin/page.tsx` | 1, 4, 7, 13, 15 |
| 4 | Admin printer setup and job wording | `app/admin/agents/`, `app/admin/printers/`, `app/admin/jobs/`, `app/(dashboard)/jobs/`, `app/(dashboard)/print/PrintForm.tsx`, `lib/job-*.ts`, `lib/library/`, `components/library/` | 2, 5, 9, 10, 11, 12, 14 |

Problem 1 is a few lines and worth merging on its own day one. `components/ui/` (new `Notice`) goes into PR 2; others adopt it after it merges. PR 1 may need `app/(dashboard)/print/actions.ts`, which no other PR touches. Keep `docs/FEATURES.md` changes to one line per PR to avoid conflicts.

## What was not seen
- Nothing on a real phone, printer, print server, iPhone settings or Windows: device steps are judged from code and docs.
- `/platform` only through the dev preview (needs the owner role and an authenticator code). Server update states and part of the printer list also from preview.
- The tour was not run (switched off). Job held / booklet choice card, Type 3 warning, Word conversion, share-into-app and dark mode were not exercised.
- Never contacted the live site or live database.
