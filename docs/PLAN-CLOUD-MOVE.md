# Plan: website to the cloud, documents on each school's server (2026-12-24)

How we carry out "Direction confirmed 2026-12-24" in `TARGET-ARCHITECTURE.md`, and what could go wrong. Based on three code and platform
reviews done the same day. Where this file and an older plan differ, this file wins. An independent review then tried to break it; its findings are
worked in. **Status: proposed; only the urgent fixes in phase 0(a) are built.**

## The shape
- **Website (Cloudflare Worker, `printio.app`)**: pages, sign-in, rules (who may print, quota, approvals), job list, admin. Never touches a document.
- **Records (Supabase)**: people, settings, job rows. Small.
- **School server (Windows PC)**: keeps documents, checks and prepares PDFs, builds booklets, prints, answers the print dialog. It never holds
  the Supabase master key.
- **One job, three moves:** (1) the website says what is allowed and signs a *work order*; (2) the browser sends the file straight to the school
  server, which checks and prepares it and returns a signed *receipt* (page count, size, hash, warnings); (3) the website applies quota
  and approval to the receipt and creates the job. Page counts are believed only from the school server, never from a browser.

## Corrections to what was said earlier
- **Requests to Supabase are not billed or capped** on either plan (egress and size are), and the bodies measured are tiny (about 1.3 MB a day
  where the size was logged). The 153,000 a day is wasteful and noisy, not dangerous.
- The same asking would reach the Worker as about 44,000 requests a day per server (24,600 job checks, 16,600 conversion checks, 2,900
  heartbeats), 1.3 million a month. Fifteen schools would be about 20 million: roughly $3 a month over the included 10 million, not a shutdown. Still
  worth fixing, but it is no longer step 1.
- **No Supabase Realtime for servers.** It needs a new machine identity, token refresh and access rules, and delivery is not guaranteed. Use a
  *doorbell* instead: when a job is ready the website calls the school server's own address ("look now"), the print dialog rings it
  locally, and the server looks by itself every 30 s in case a ring is lost. Rings are signed and there is a minimum gap between looks, or
  a stranger could make the server call the Worker all day. A look every 30 s is 86,000 requests a month per school, under 1% of the plan.

## Worst cases, and what stops each

| # | Worst case | Today | What stops it |
|---|---|---|---|
| 1 | **A bad update takes over every school's PC.** Servers run whatever is on the default branch, as a powerful Windows account. A stolen GitHub login would reach them all | True for the owner's one server | Before any outside school: signed releases (key not on GitHub), owner approves each release, owner's server first for 48 h, automatic roll back, limited Windows account, two-step sign-in on GitHub, Supabase, Cloudflare, Google |
| 2 | **One school sees another's documents** | File links carry no school; safe only because there is one server | Every link names one school, one server, one file, one action, expires in 5 min, uploads single use. Servers hold only the website's *public* key. Test: a link for school A must fail on server B |
| 3 | **All records lost** (people, settings, history) | **Supabase Free has no backups, and our own backup script was never run** | Fix now, before anything else (phase 0) |
| 4 | **Prints twice** | Real: pages sent, internet drops, the cloud later puts the job back in the queue. The server does note what it sent, but throws the note away when the cloud refuses the late report (`apps/agent/src/orchestrator.ts:330`), and the Windows-queue path has no note at all | Phase 0: a separate "already sent" list on the server's disk, written around every send on both paths, checked before every send, kept for weeks. Only a person pressing "Print again" gets past it |
| 5 | **"Cancelled" still prints** | Real: admin cancel after pick-up says "Nothing more will print", but the server is not asked again before sending | Phase 0: a refusal at the last check stops the job; if the cloud cannot be reached it prints anyway (owner's choice, answer 4); honest wording |
| 6 | **The website is new, a school's server is old**, and printing breaks | Cannot happen while both update together. The biggest NEW risk of this move | Versioned messages between them; the website supports the current and previous version; CI runs the old server's tests against the new website; the admin page says "update needed" |
| 7 | **Bill or shutdown from traffic** | Vercel shut us down in October | The hard rules in TARGET-ARCHITECTURE: no documents or PDF work on the Worker (CI test), email alerts, no spending limit (it would stop the site), one rate rule, usage check before each school |
| 8 | **Safety checks silently vanish.** The Hebrew text check and the booklet fill continue when they cannot run | On a Worker they could stop working with no error | They run only on the school server and must fail closed: "could not check" holds the job |
| 9 | **We say a document was deleted and it was not** | **Happened 2026-12-17 to 24:** the unused Vercel copy still ran the nightly cleanup with the live master key, could not reach the PC's files, and marked 79 jobs as purged. Their documents may still be on the PC | Fixed in the code with this plan (Vercel schedule removed; the PC's own cleanup now removes leftovers). In phase 2 only the school server deletes, and a job is marked only when it confirms |
| 9b | **The cleanup deletes real documents** | It ignored database errors: no answer was read as "no such job", up to 500 files a night | Fixed with this plan, with a test |
| 10 | **Supabase or Cloudflare is down** (Cloudflare: 3 to 6 h on 2025-11-18, 2.5 h on 2025-06-12; Supabase: 3 h 42 min in one region on 2026-02-12) | Printing stops, from the print dialog too | Accepted at first. Jobs already on the server finish. Printing without internet is a later project (answer 3) |
| 11 | **Next.js on Cloudflare does not hold up.** vinext is called beta; OpenNext marks our kind of middleware experimental | Unknown | Try it FIRST with test data (phase 1), before spending effort on the rest. Fallback: the other adapter |
| 12 | **School web filter blocks the school server's address** on managed Chromebooks | Unknown | Test on one Chromebook in phase 1; address on the installer checklist |
| 13 | **Cloudflare objects to large files through the tunnel** | Documents already cross the tunnel twice, even from the PC to itself | Server reads its own disk (halves it); school tunnels in a separate account; ask Cloudflare before the first outside school |
| 14 | **Old copies of our keys.** An unused Vercel project uses the live master key every day (seen in the Supabase log) and its site is open to anyone; an old gateway password still works for every school | Real | Phase 0: delete the project, then change the database key with a written runbook (new-style secret key only; the old JWT secret is not touched, or everyone is signed out), retire the old password |
| 14b | **A website change goes live before its database change**, and breaks every school at once. Database changes are applied by hand today | Cannot be missed today because updates are manual | Phase 1: the deploy applies database changes first, or refuses to run while one is missing |
| 15 | **Children's data**: names and documents of under-18s | One school, the owner's | Before an outside school: signed data agreement, lawyer review, written plan for a leak or stolen PC |

## Order (each step ships behind a switch that is off; beta keeps working throughout)

**Phase 0. Make today safe.** (a) Stop the Vercel cleanup, remove leftover documents, never delete on a database error *(built with this plan)*.
(b) The Vercel project is deleted *(done 2026-12-24)*; then the database key is changed. (c) A backup that has been restored once *(built, not deployed)*. (d) Never print twice *(built, untested on a real printer)*.
(e) Cancel means cancel *(built, same)*. (f) Drop the shared gateway password.
*Done when:* a restore worked; the network cable is pulled mid-job, **left out past the 10-minute lease and one sweep**, and it still prints once;
cancelling a picked-up job prints nothing.

**Phase 1. Prove the riskiest guesses cheaply.** The website on Cloudflare at `printio.app` with a separate test database: sign-in (Google and
email), job list, admin pages; measured CPU and requests per page. **Plus a throwaway test of the new path:** a page on `printio.app` uploads 100 MB
in pieces to a small test server behind a tunnel, and shows it back, on a managed Chromebook, a phone and Windows. Also here: automatic
deploys that apply database changes first.
*Done when:* both work and the numbers for 1,000 people stay under 25% of the plan. *If not:* the other adapter; nothing else has been lost.

**Phase 2. Documents leave the website.** A plain `documents` module (upload, view, prepare, delete), first mounted in today's site on the PC so
beta proves it, but **on its own address**, so browsers really cross from one site to the other. Each server gets a registered key pair (today it only has a
password the website stores scrambled, so nothing it says can be verified). One feature at a time: view and upload; submit a job; the print
dialog; print again and approvals; print from a link; booklets; daily study; fonts, test print, Office files; deletion and leftover clean-up.
Rules for the three moves: one work order makes at most one job (unique in the database); the receipt names the person, school, server, every print
option and the hash of the final file; the file cannot change after checking and is hashed again before printing; files whose job never came expire.
*Done when:* a CI test shows the website contains no PDF code and refuses large bodies, and each feature ran a week on beta.

**Phase 3. Doorbell.** Ring on new job, release, approval, cancel, command and conversion; one combined check every 30 s, which also keeps doing lease
recovery and retry times. One look at a time; a ring during a look means "look again".
*Done when:* pickup is no slower than today (measured before and after) and an idle server makes under 4,000 requests a day.

**Phase 4. Switch over.** *(On hold. Owner, 2026-12-24: MLM stays on beta; `printio.app` is for new schools and both run side by side: `docs/PLAN-MANY-SCHOOLS.md`. The text below applies only if MLM moves one day.)* First, the print server and print dialog stop talking to `127.0.0.1:3010` and talk to the cloud website, with a one-command way
back; one server cannot serve both sites, so this is a planned evening with a test print, not a gradual change. Then `printio.app` gets the real
database: the owner, a few people, everyone. Checklist: Supabase Site URL and redirect list (sign-in emails point at beta today), Google settings, everyone signs in once
more, people with the installed app add it again, old links on beta forward to the new site, **print-dialog addresses do not change**, the two daily
jobs run in the cloud (database part) and on the server (file part), the master key is removed from the PC. Beta can be brought back for a month.
**From here a website change needs no Update server click.**

**Phase 5. School server updates.** Signed packages instead of `git pull`; security updates automatic; others by the school's admin or automatically at a
quiet time; roll back when the new version does not report healthy. Then the repo can go private.

**Phase 6. First outside school.** Installer with a limited Windows account, its own tunnel in the separate account, Supabase Pro, agreement signed, and a drill:
server unplugged, server stolen, school leaves.

**Deadline from outside:** Supabase retires the old-style `anon` key in "early 2027" (no exact date published, checked 2026-12-24). The next
"Update server" moves the website to the publishable key by itself.

## Rules for building
- One small pull request per item; tests first for anything about money, privacy or printing twice.
- Database changes only add, so the old site keeps working.
- Never test a change to both sides at once on the owner's PC.
- Clocks: links expire, so a wrong Windows clock would refuse everything. Allow 2 minutes and warn the admin when the clock is off.

## Who builds what (owner's choice, 2026-12-24)
The owner talks to one main session on Opus, which plans, writes the briefs, reviews and merges. **Sonnet agents do the reading, building and testing.**
- Same agent again for follow-ups on its own work; a new agent for a new subject. Two or three at a time, never on the same files.
- The main session designs these itself and reviews every line: file links, work order and receipt (phase 2), the switch-over (phase 4), signed updates
  (phase 5), anything about privacy or printing twice.
- Start a fresh main session when a phase is finished: every message re-reads the whole conversation, so length costs more than the model does.
  It starts from `NOW.md` and this file.

## Owner's answers (2026-12-24)
1. **Backups: at Cloudflare**, not on a PC and not Supabase Pro for now. Nightly encrypted copy in a private R2 bucket (22 MB; R2 includes 10 GB free).
   D1 (Cloudflare's database) is not used for this: it is a different kind of database, so a copy there could not simply be put back.
2. **Sign-in stays on Supabase** (the owner asked about Cloudflare). Cloudflare has no ready-made sign-in for app users, and 96 database access
   rules, 59 of them reading Supabase's signed-in user, would have to be rewritten. That is a big privacy risk for no saving. With backups at Cloudflare the
   sign-in records are covered too.
3. **Printing without internet: maybe later, not in version one.**
4. **Last check before printing, cloud unreachable: print anyway** after a few seconds. A clear "cancelled" from the cloud always stops the job, and the "already
   sent" list still prevents a second copy.
5. **Support access to a school's documents: only when that school's admin allows it**, for 24 hours, recorded.
6. Still open: the test database for phase 1 (the Free plan's two active projects are used). Phase 1 starts with a local test database, so this
   is needed only when the trial goes online.
