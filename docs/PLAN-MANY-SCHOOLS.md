# Plan: two sites side by side, and one dashboard for all schools (2026-12-24)

Owner, 2026-12-24: put the real thing on `printio.app` for others, "but the school MLM should stay where is now at least... maybe let both work?", and "plan
out the dev dashboard, managing all school". This changes phase 4 of `PLAN-CLOUD-MOVE.md`: MLM is not moved; new schools start on the cloud site.
**Status: agreed with the owner 2026-12-24; D1 is built, the rest is not.** The owner's answers:
1. **Two databases**: MLM's stays as it is, new schools get their own.
2. **Joining:** for now the owner adds each school, with "a nice apply section" on the public site; later it can become fully self-service.
3. **Dashboard:** only the owner now, but they must be able to add another developer or a secretary.

## 1. Both sites work

| | MLM (today) | New schools |
|---|---|---|
| Address | `beta.printio.app` | `printio.app` |
| Website runs on | The owner's PC | Cloudflare |
| Website updates | "Update server" click, as now | Automatic for all of them |
| Documents | The PC | Each school's own server |
| Print server talks to | The PC's website | `printio.app` |

- **Same code** for both, from the same branch. A print server belongs to one site, so there is no evening where everything switches.
- **`printio.app` cannot print until phase 2 is done** (documents go straight to a school server), because the cloud site may never touch a document.
  MLM proves phase 2 on beta first. Order: phase 2 -> 3 -> a pretend school on `printio.app` with a second PC -> signed updates (5) -> first outside school (6).
- Someone who signs in on the wrong site is told which address is theirs.
- MLM can move later, or never.

### Two databases (decided)
While MLM's website runs on the PC, that PC holds the master key of its database.

| | One shared database | **Two (chosen)** |
|---|---|---|
| PC stolen or hacked | **Every school's records are exposed** | Only MLM's |
| A bad database change for new schools | Can break MLM too | Cannot reach MLM |
| Dashboard | Reads one place | Reads the cloud one, plus a small signed summary from MLM's site |
| Moving MLM to the cloud later | Easy | One careful copy of its data |
| Cost | Supabase Pro, $25 a month, from the second school (already decided) | The same: MLM stays on Free with our own nightly backup, the new one is on Pro (prices to be checked again before buying) |

Both databases get the same numbered migrations; CI fails when one is behind. Each gets its own nightly backup.

## 2. The dashboard (`/platform`, for the platform team only)
**Exists today, unused** (`apps/web/app/platform`; the live database has no super admin): a list of schools with counts, "create organization", "super admins".

**Pages**
1. **All schools.** One row each, trouble first: server online / last seen, version and "update needed", printer problems, jobs stuck or failed today,
   last update result, disk space left, jobs in 30 days. Green, yellow, red with a plain reason.
2. **One school.** Its servers and printers, recent problems, buttons: pause / resume the school, send the first admin's invite again, ask for support access,
   update its server (once signed updates exist).
3. **Applications and adding a school.** `printio.app` gets an "Apply for your school" page (school, contact person, email, about how many people and printers, a note;
   protected against robots, limited per visitor). It creates nothing: it lands here as a list, the owner is emailed, and **Approve** fills in the form below. Later the
   same steps can run without the approval (self-service). A short form (name, time zone, first admin's email, agreement signed on), then a checklist that ticks itself: admin signed in, server
   installed, address works from a Chromebook, first page printed.
4. **Updates.** Each release, who has it, MLM first for 48 hours, then the rest; one button stops it.
5. **Health of Printio itself.** Last good backup of each database, Cloudflare use as a share of the plan (warning at 25%), Supabase size, keys and
   certificates about to expire.
6. **Message to school admins.** A banner to one school or all.

**Privacy and safety**
- **It never shows documents, document names or students' names.** Numbers and server states only.
- Support access follows the owner's answer 5: the school's admin allows it, 24 hours, recorded. **Today's "Join organization as admin" button skips that; it goes.**
- Named people only, two-step sign-in for all of them, every action logged. Three roles: **Owner** (everything; only an owner adds or removes people here),
  **Developer** (sees everything here, updates servers, pauses a school in trouble; cannot delete schools, manage people here or see payments), **Secretary** (applications, adding
  schools, invites, messages; cannot touch servers, updates or support access). Deleting a school needs its name typed, waits 7 days
  and can be undone until then.
- Email the platform owner when a school's server is offline for 30 minutes on a school day, a backup is missing or an update failed.
- Being a platform owner never comes from a school's admin page; the first one is set directly in the database.

**Build order** (each a small pull request)
- D1. Page 1 and 2, looking only, with the tight sign-in; remove the "join" button. Useful now, on beta, with MLM as the one school. **Built, testing** (migration 0066; disk space left is not collected yet).
- D2. The apply page, applications, add a school, pause, support access, adding a developer or secretary. Before the pretend school.
- D3. Health and alerts. Before the first outside school.
- D4. Updates page, together with signed updates (phase 5).
- D5. Messages; plan and payments when the owner decides about charging.
