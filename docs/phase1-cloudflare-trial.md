# Phase 1, first half: the website on Cloudflare Workers, run locally (2026-12-24)

The website changes are kept as `tools/cf-trial/website.patch` (made on commit `9fb6756`, without the lockfile: `git apply` it, then `pnpm install`), not merged, so the
owner's PC does not have to download the Cloudflare tools. Nothing deployed; no real project or key used. Follows `docs/PLAN-CLOUD-MOVE.md`.

## Verdict
**It runs.** The real site works in workerd with `vinext`: sign-in, session, pages, server actions, `proxy.ts`, school isolation.
**The plan's "under 25% of the plan" mark is NOT met as the site behaves today** (about 185% of requests, 375% of CPU under the
assumptions below; overage would be about $5 a month, it bills and does not switch off). Fix the refresh and prefetch traffic first.

## Adapter: vinext 1.4.9 with wrangler 4 and `@cloudflare/vite-plugin` 1.x (stable, not the beta `cf` CLI)
Cloudflare recommends vinext (vinext itself is beta) and it runs `proxy.ts`; Cloudflare's OpenNext page lists Node middleware as
not supported, and current OpenNext wants Next 16.5.2+. OpenNext was not rebuilt here (size measured in Phase 0 only).
**Upgrade needed:** React/React-DOM 19.2.8 to 19.3.1 (own commit; typecheck, lint, 3,111 tests, `next build` passed). Next stays 16.4.
**PC build is unchanged:** Cloudflare lives in `vite.config.cf.mts`, `wrangler.jsonc`, scripts `build:cf`/`start:cf`. The PC's
`pnpm install` will download more (vite, wrangler, workerd, as dev dependencies; pnpm warns about an unmet vitest peer).

## Run it locally (Docker needed)
```
tools/cf-trial/stack.sh up          # Postgres + GoTrue + PostgREST, all migrations, made-up seed, writes apps/web/.dev.vars
cd apps/web && set -a && . ./.dev.vars && set +a && pnpm build:cf && pnpm start:cf --port 58300
tools/cf-trial/stack.sh down
```
Sign in as `admin-a@example.test` / `member-b@example.test`; codes and links land in `/tmp/p1cf/mail.log`.
`build:cf` overwrites `.next/types`: delete that folder before `pnpm typecheck`.

## Checked in a real browser (Chromium)
Email code and email link sign-in; session survives reload and a token refresh through `proxy.ts`; sign out; home, job list, job
page, client-side navigation, all admin pages; writes (first-run name, approve a job, change a setting); member sent away from
admin; admin of school A gets "not found" for school B's job, file, person, server and printer; Google up to Google's own page
(fake client, so it stops there). Public pages 200. No page errors.

## What a Worker lacks, and what happens there
`lib/runtime/documents.ts` detects a Worker. There these answer "Not available here: this needs your school's print server."
and the file store refuses every call, so nothing is saved, skipped or recorded as deleted. PC behaviour is unchanged.

| Feature | File(s) | Why | Moves in |
|---|---|---|---|
| File store, upload and download links | `lib/files/store.ts`, `api/uploads`, `api/files`, `jobs/[id]/file` | disk (a Worker's is throw-away) | 2 |
| Submit, print again, held booklet | `print/actions.ts`, `lib/jobs/create-print-job.ts` | disk, pdf-lib, pdf.js, Hebrew text check | 2 |
| Booklet build and preview, daily study booklet and import | `print/booklet/actions.ts`, `preview-action.ts`, `library/daily-actions.ts` | pdf-lib, fontkit, CPU | 2 |
| Font upload, test print | `admin/fonts/actions.ts`, `admin/printers/actions.ts` | disk, fontkit | 2 |
| Print from a link, Office and photo conversion | `import-link-action.ts`, `convert-actions.ts`, `lib/sources/fetch-pdf.ts` | disk, `node:dns`/`https` | 2 |
| Print dialog intake and finalize | `api/gateway/intake`, `jobs/finalize` | disk, PDF | 4 |
| File deletion: own file, "Clean up now", nightly files | `jobs/[id]/actions.ts`, `admin/storage`, `api/cron/*` | disk; cron reports it did not clean | 2 |
| Disk space figure | `lib/files/disk-space.ts` | no disk: shown as nothing | 2 |

The Print and booklet pages still show their forms and only refuse on submit. Also different on a Worker:
- `maxDuration` is ignored, and the two daily jobs need a trigger (they answer over HTTP; no `scheduled` handler yet) (phase 4).
- Module memory is per isolate, not one process: `lib/lease-recovery.ts` throttle, `lib/gateway/http.ts` last-use maps, env and
  font caches, pdf.js promises. Only the throttle changes behaviour (it throttles less).
- Library browsing fetched and parsed the source site inside the Worker; use `LIBRARY_VIA_SERVER` before deploying (not tried).
- No `sharp`, child processes or native modules in the web app.

## Numbers
**Size** (`wrangler deploy --dry-run`, gzip; limit 10 MB): **3.79 MiB** as is; **1.90 MiB** with pdf-lib, fontkit, pdf.js and the
largest font files stubbed. `heic-to` (0.75 MiB, browser-only) is also in the server bundle and should not be.

**CPU** (workerd process CPU from `/proc`, 60 to 80 requests in a row, this shared VM; includes local dev overhead; run to run
about 30%; **not Cloudflare CPU**, which only a real deploy shows). Full page, ms: `/home` 40-50, `/print` 50-58, `/jobs` 42-46,
job page 36-49, `/admin` 47-69, `/admin/approvals` 32-38. In-page refresh 26-57. Link prefetch 3. Logged-out `/login` 14-17.

**Requests per view** (files in `public/` and built JS are free static assets, not counted):

| Page | First view | Idle 60 s | Same, `next start` |
|---|---|---|---|
| `/home`, `/admin` | 14 | 28 | 18-19 / 20 |
| `/jobs` with a moving job | 16 | 249 | 31 / 180 |
| job page | 10 | 155-160 | 17 / 90 |
| `/print`, `/admin/approvals` | 10-11 | 0 | 11-13 / 0 |

Each timed refresh re-prefetches every visible link. Today's PC build does it too (less); on a Worker each one is billed.
**A finished job's page keeps refreshing every 4 s** (`JobStatusLive.tsx`: `completed` is not in `HALTED_STATES`), on the PC too.
Realtime was not running locally; these timers run with or without it.

**1,000 people a day** (assumed: 22 days a month; each 8 page views, 3 min watching a job, 5 min on home; 30 admins with the
dashboard open 2 h; 40 ms per render, 3 ms per prefetch):

| | Requests a month (10 M) | CPU ms a month (30 M) |
|---|---|---|
| As it is (about 12 requests per render or refresh) | 18.5 M = 185% | 113 M = 375% |
| No prefetch on refresh, job refresh 30 s, home and admin 60 s | 1.7 M = 17% | 24 M = 79% |

With every `<Link>` forced to `prefetch={false}` except the menu's own rule, a first view fell from 14 to 8 requests. CPU under 25%
means about 8,000 full renders a day: needs real Cloudflare to be about 3 times faster than here, or cheaper renders.

## Before a real deploy
1. Stop refresh traffic: no re-prefetch, slower timers (Realtime already pushes), stop refreshing finished jobs.
2. Refuse large request bodies (plan hard rule 1): `serverActions.bodySizeLimit` is still 100 MB. Add the CI test.
3. `clientIpFrom` trusts the first `x-forwarded-for` value, which a visitor can set on Cloudflare: use `cf-connecting-ip`
   there, or the sign-in code and invite limits can be dodged.
4. Keys as Worker secrets; `NEXT_PUBLIC_*` present at build. A test database online (owner answer 6).
5. Cron triggers; database changes applied by the deploy (worst case 14b).
6. Do not ship PDF code to the Worker (plan phase 2 CI test); drop `heic-to` from the server build.
7. Measure CPU on a real deploy before trusting any CPU number above.

## Not tested
Real Cloudflare (CPU, startup time, limits, secrets); Realtime; a real Google sign-in; Storage; agent and gateway protocol calls
with real secrets; phones and Safari; `vite dev`; a second adapter; 100 MB upload path (the plan's second trial, not in this half).
