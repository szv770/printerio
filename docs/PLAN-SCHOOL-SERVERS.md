> **STOPPED 2026-12-24 (owner).** Do not build steps 2-8. A website copy on every school's server means updating every server for
> every website change, which is what the owner wants to get away from. The plan is `docs/TARGET-ARCHITECTURE.md` again; read
> "Direction confirmed 2026-12-24" at its top. Step 1's spike stays as a record. Per-server keys (#175) are still used.

# Plan: each school's server runs its own Printio (2026-12-20)

Owner's direction: "less rely on my Supabase account ... each server doing their own stuff, notification, keys".
Owner's choices (2026-12-20):
- **School data lives on its own server.** People, devices, jobs, files and settings stay in the school.
- **Sign-in: the hub checks, the server decides.** Google or an emailed code as today. The hub only confirms the email
  address and hands the school server a short signed note. The server keeps its own sessions and members.
- **Notifications: the server sends, the hub relays email.** One shared email sender; phone notifications come straight
  from the server.

This replaces phase D's "1-hour Supabase tokens" (TARGET-ARCHITECTURE.md sec 6): a school server will not need a
Supabase token at all.

## The shape

```
                 Hub (small, central: today's Supabase project + the website, slimmed)
                 - list of schools, their servers (agents rows), enrolment
                 - sign-in broker (Google / email code -> signed note for one server)
                 - email relay (server key + per-school rate limit)
                 - software updates
                        ^  server key (agentId.secret, as the gateway uses since #175)
                        |
School server (Windows PC at the school)
  - Printio website (the same Next.js app)        - print agent + IPP gateway (as today)
  - Postgres + PostgREST (local, Windows services) - files on its own disk (as today)
```

## Why this costs far less than it sounds

The website talks to its data through supabase-js: 442 `.from()` calls in 112 files, 22 `.rpc()`, 59 policies on
`auth.uid()`. supabase-js only needs a PostgREST server and a JWT, so the school server runs **plain Postgres + PostgREST**
(one small binary, has a Windows build) with a minimal `auth` schema (`auth.users`, `auth.uid()`, `auth.jwt()`, roles
`anon` / `authenticated` / `service_role`). The server signs those JWTs with its **own** secret after a sign-in. So the
queries, the 65 migrations and the RLS policies stay as they are. What does change:

| Piece | Today | On a school server |
| --- | --- | --- |
| Data calls (`.from`, `.rpc`) | Supabase | Local PostgREST, same code |
| Who is signed in (`auth.getUser`, 3 places) | Supabase Auth | Our own session cookie (server-signed) |
| Sign-in pages (Google, email code) | Supabase Auth | Hub broker, then local session |
| `auth.admin.*` (2 places) | Supabase | Direct rows in local `auth.users` |
| Realtime (3 files) | Supabase Realtime | Polling or server-sent events |
| Files | Already on the PC disk | Same |
| Email | Supabase / provider | Hub relay |
| Agent + gateway | Call the website | Same, but the website is on the same PC |

## Sign-in, step by step

1. A teacher opens `https://<school>.szvtech.org` (the school server through its own tunnel) and taps "Sign in".
2. The server sends the browser to the hub with a one-time `nonce` and its server id.
3. The hub does Google or the email code (as today), then signs a note: `{email, name, aud: <server id>, nonce, exp: 2 min}`
   with the hub's private key (ES256). It sends the browser back to the school server with that note.
4. The school server checks the note with the hub's public key (fetched once, cached), the audience, the nonce and the
   expiry. It looks the email up among its own members (a stranger gets "ask your admin for an invite") and sets its own
   session cookie.
5. The hub never sees the school's data, and only learns "x@gmail.com signed in to school Y" at sign-in.

## Steps (one PR each, merged when green; the owner's school moves last)

1. **Local database spike (in a container, nothing on the PC).** Postgres + PostgREST + the minimal `auth` schema; apply
   all 65 migrations; run the tenant-isolation tests and a handful of page loads against it. GO: they pass unchanged.
   **Done 2026-12-22: GO for the data layer** (`tools/school-server-spike/`, no Docker needed): all 65 migrations apply
   unchanged on Postgres 16, 10/10 supabase-js RLS checks pass through PostgREST 12. Findings: map `/rest/v1/` to
   PostgREST (supabase-js adds it), auth functions must read `request.jwt.claims`, the JWT secret is generated at install
   and never leaves the PC. Page loads move to step 2 (they need the session layer).
2. **Session layer.** One `getSessionUser()` used everywhere instead of `supabase.auth.getUser()`, plus a server-signed
   PostgREST JWT. Behind a switch: Supabase mode stays the default.
3. **Hub sign-in broker.** `/hub/sign-in` + the signed note + the school-side `/auth/hub` callback. Tests with two
   fake servers (a note for server A must fail on server B).
4. **Email relay.** `POST /api/hub/email`, server key, per-school daily cap, fixed templates only (no free-form bodies).
5. **Realtime to polling/SSE** (3 places).
6. **School-server installer.** Postgres + PostgREST as Windows services, nightly `pg_dump` backup to a second drive,
   "Update server" also runs the new migrations locally.
7. **Move the owner's school.** Export its rows from Supabase, import locally, switch its address. Rollback: Supabase copy
   kept read-only for two weeks.
8. **Slim the hub.** Remove school data from Supabase.

## Open questions for the owner (later, before step 6 or 7)

- **Backups.** If a school's PC disk dies, its data is gone. Nightly backup to a second drive (step 6) is the minimum.
  Also an encrypted copy off-site (for example to the hub)?
- **Support access.** With data on the school server, the owner can no longer look at a school's jobs from the hub. That is
  the privacy promise, but support needs a way in (e.g. the school admin grants a 24 h support login).
- **Cross-school reports** (usage for billing) would come from small numbers each server sends the hub, not from rows.
- **Server offline:** the school's website is then down too (printing already needs the server, so little changes).

## Risks to test early

- PostgREST + the `auth` schema must behave like Supabase for every policy (step 1 proves it).
- Postgres on Windows as a service under the limited account; disk use and the "leave 1 GB free" rule.
- Each school needs its own address (tunnel per server, as the gateway has today).
