# School-server spike (step 1 of docs/PLAN-SCHOOL-SERVERS.md)

Throwaway proof that a school server can run Printio's data layer on **plain Postgres + PostgREST** instead of Supabase,
with the real migrations, RLS policies and the app's own client library (supabase-js) unchanged. Linux only; installs
nothing system-wide; never touches the owner's PC or the Supabase project.

## Run it

```bash
curl -sSfL -o /tmp/pgrst.tar.xz https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
tar -xf /tmp/pgrst.tar.xz -C /tmp
./run.sh /tmp/postgrest
```

Needs Postgres 16 binaries (`PGBIN`, default `/usr/lib/postgresql/16/bin`), `psql`, Node 22 and `pnpm install` done
(supabase-js comes from `apps/web`). It starts its own Postgres on port 54329 and PostgREST on 54330, with a fresh
random JWT secret per run, and stops both at the end.

## What it does

1. `initdb` a fresh cluster, load `auth-schema.sql` (the PGlite test harness's Supabase stubs, but `auth.uid()` /
   `auth.role()` / `auth.jwt()` read PostgREST 12's `request.jwt.claims`, and `authenticator` is a login role).
2. Apply every file in `supabase/migrations/` in order with `ON_ERROR_STOP`.
3. Start PostgREST, seed two schools (admin + member in A, admin in B, one printer each) and run `check.mjs`:
   supabase-js with server-signed HS256 JWTs (anon, member, admin, service_role, wrong secret, unknown role).

## Result (2026-12-22): GO for the data layer

- **All 65 migrations apply unchanged** on real Postgres 16 (only a harmless warning: the realtime publication wants
  `wal_level=logical`).
- **10/10 checks pass:** anon reads nothing; each school sees only its own printer and members; a member cannot
  rename a printer, an admin can rename only their own school's; service_role sees all; a token signed with another
  secret and a token asking for role `postgres` are both refused.
- **Finding 1: the `/rest/v1/` prefix.** supabase-js always calls `<url>/rest/v1/<table>`; PostgREST serves `<table>`
  at its root. The school server needs that path mapped (a Next.js rewrite to the local PostgREST, or the 10-line proxy
  in `check.mjs`). Without it every call is a 404.
- **Finding 2: JWT claims.** PostgREST 12 sets one JSON setting `request.jwt.claims`; the PGlite harness emulates the
  older per-claim settings. `auth-schema.sql` reads both, so the same migrations and policies work under either.
- **Finding 3: secret strength.** The JWT secret is the whole security boundary (anyone holding it is any user or
  service_role). On a school server it must be generated at install (>= 32 random bytes), stored readable only by
  SYSTEM/Administrators, and never leave the PC. The spike makes a fresh one per run and keeps it in memory.

Not covered yet (later steps): page loads of the real website against this stack (needs step 2's session layer),
Postgres + PostgREST as Windows services under a limited account, and the 3 Realtime uses (step 5).
