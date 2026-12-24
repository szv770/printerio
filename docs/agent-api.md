# Agent ↔ Cloud API contract

This is the canonical contract between `apps/web`'s agent-facing Route Handlers and
`apps/agent`. Both sides implement exactly this; if either side needs to change it, update
this file first. See `docs/architecture.md` sec 4 (agent auth), sec 13 (leasing), sec 12
(remote commands).

Polling, not a persistent connection: the Agent polls `jobs/claimable` (which also carries its
remote commands, see below) on a short interval (default 3s, configurable) and sends `heartbeat`
on its own slower timer (default every 30s). This is deliberately simpler and more robust
than a WebSocket for V1 - it survives reconnects trivially and needs no server-side
connection state. Supabase Realtime may be layered in later purely as a latency
optimization (the Agent could also subscribe to a realtime "job approved" ping to poll
immediately instead of waiting for the next interval) - not required for correctness.

## Authentication

Every request except `register` carries:

```
Authorization: Bearer <agentId>.<deviceSecret>
```

The server looks up `agents` by `agentId`, verifies `deviceSecret` against
`device_secret_hash` (scrypt/bcrypt), confirms `status = 'active'`, and scopes every
subsequent query to that agent's `organization_id`. Invalid/revoked credentials -> 401.
This is a bearer credential the Agent owns, never a Supabase Auth JWT and never the
service-role key (see `docs/architecture.md` sec 4).

## Endpoints

### `POST /api/agents/register`
One-time. Body: `{ "enrollmentCode": string }`.
Looks up `agents` by `enrollment_code` (must be unexpired), generates a new random device
secret, stores only its hash, clears the enrollment code, sets `status = 'active'`.
Response: `{ "agentId": string, "deviceSecret": string, "organizationId": string }` - the
plaintext secret is returned exactly once and never retrievable again; rotation issues a
new one and invalidates the old.
Rate limited per source IP (10 attempts / 5 minutes, `docs/architecture.md` sec 18) - a
`429` means back off and retry later, it does not consume the enrollment code.

### `POST /api/agents/heartbeat`
Body:
```json
{
  "version": "1.0.0",
  "queues": [
    { "windowsQueueName": "Kyocera_Main", "driverName": "KX DRIVER", "portName": "IP_10.0.0.5", "status": "ready" }
  ]
}
```
Updates `agents.last_seen_at`, `agents.version`. `queues` is informational (printer
discovery reporting, sec 11/38) - it does not auto-create profiles. Two things happen with
it: (1) any queue that matches an existing `printer_profiles.windows_queue_name` for this
agent updates that printer's `status`/`last_status_at`; (2) the full raw array (plus a
server-set `reportedAt` per entry) is written to `agents.discovered_queues`, overwritten in
full each heartbeat that includes queues (never accumulated - it reflects only the most
recent report). The guided setup wizard (`app/admin/printers/setup`) reads
`discovered_queues` to populate a real dropdown of this agent's Windows queue names instead
of an admin hand-typing one. A heartbeat with no `queues` (or an empty array) leaves both
untouched - silence isn't the same as "this agent now sees zero queues."

An optional `machine` block reports what the Agent knows about the PC it runs on
(`apps/agent/src/machine-info.ts`):

```json
{
  "machine": {
    "hostname": "FRONT-OFFICE-PC",
    "osVersion": "Windows_NT 10.0.19045 (x64)",
    "ipAddresses": ["10.0.0.42"],
    "isGitCheckout": true
  }
}
```

It writes `agents.hostname` / `os_version` / `ip_addresses` / `is_git_checkout`, which the
per-Agent admin page (`app/admin/agents/[agentId]`) displays so an admin can tell which
physical machine a row is. Every field is optional, trimmed, and length-capped server-side;
a field the Agent omits leaves its column untouched rather than nulling it, so an older
Agent build simply reports nothing and nothing is lost. **These values are display-only** -
they are never used to authenticate, authorize, or route anything (`docs/architecture.md`
sec 3.2), which is what makes accepting a self-report safe here at all.

**INTERIM `webUpdate` (delete with the Cloudflare move).** On Windows the Agent also reads the website
rebuild's status file (`C:\ProgramData\Printio\WebUpdate\status.json`, written by
`tools/self-host/update-web.ps1`) and, when it changed (or every 10 minutes), sends it as
`"webUpdate": { "state": "building" | "done" | "failed", "message": "...", "at": "<ISO>" }`. The website
narrows it (`lib/web-update-status.ts`) into `agents.web_update_status` in a separate write whose failure
never fails the heartbeat; the print server page shows it. Display only, like the machine fields.

**Cadence (phase B, 2026-11).** A current Agent sends the heartbeat once at start-up and then at most
every `PRINTIO_HEARTBEAT_SECONDS` (default 30, clamped to 10-120; `0` or `cycle` = every poll cycle, the
old behaviour and the rollback switch). While it believes it is paused it heartbeats every cycle, so a
resume is noticed as fast as before; after a failed heartbeat it retries after 10 s. The heartbeat runs
beside the job poll and never delays it. Consequences, all deliberate: `agents.last_seen_at` is up to
~33 s old when everything is fine, so every "print server online" rule on the website uses a window of at
least 5 minutes (at most two or more of the slowest allowed heartbeats); an admin-set poll speed
(`pollIntervalSeconds`) and the direct-port printer targets (`rawPrinters`) reach the Agent with its next
heartbeat (up to ~30 s later, not within 3 s); printer status reports and the printer probe reach the
website at that cadence too. The pause itself does not depend on the heartbeat: the claimable and claim
routes refuse a paused Agent on every request.

Response: `{ "ok": true, "serverTime": "<ISO>", "paused": boolean }`. `paused` mirrors
`agents.paused`; the Agent honors it by not polling for claimable jobs while set. That is
**defense in depth only** - the pause is enforced by the two job-handing routes below, so
an Agent that ignores this field still gets no work.

### `GET /api/agents/jobs/claimable`
Returns jobs in `approved` status whose `printer_profiles.agent_id` is this agent, that are
unclaimed or whose lease has expired.
Response: `{ "jobs": [{ "jobId": "...", "printerProfileId": "...", "jobNumber": "JOB-2026-000184" }] }`.
**Oldest first** (`ORDER BY created_at, id`), at most **50** jobs; the Agent works through the list in that order, one job at a
time, so a school of teachers sending at once is served in the order they sent. A job that is *waiting for the printer* (see
`release` below) has `lease_expires_at` in the future and is therefore not listed until its next attempt is due.
While `agents.paused` is set, this returns `{ "jobs": [] }` unconditionally - being paused
is a normal administrative state, not a fault, so it is an empty list rather than an error
the Agent would back off from.

**Opt-in `?commands=1`** (phase B): the answer also carries `"commands": [...]`, exactly what
`GET /api/agents/commands` returns (same rows, same marking as picked up), so a current Agent makes
one call per cycle instead of two. Rules: without the flag (or with any value other than `1`) the
answer is unchanged, so older Agents are unaffected; an empty list is sent as `[]` (the field's
presence tells the Agent the website supports it); a paused Agent still gets its `commands` (as on the
commands route) but no jobs; the commands are looked up only after the job list succeeded (a 500 hands
out no command), and if that lookup itself fails the field is left out. A current Agent that finds the
field missing (older website, or a failed lookup) makes the separate `GET /api/agents/commands` call
that cycle, exactly as before.

### `POST /api/agents/jobs/:jobId/claim`
Atomic claim (see `docs/architecture.md` sec 13): only succeeds if the job is still
`approved` and unleased/lease-expired, and its `printer_profiles.agent_id` is this agent.
On success: transitions `approved -> claimed`, sets `lease_owner_agent_id`,
`lease_expires_at = now() + organization_settings.job_lease_minutes`, records
`AGENT_CLAIMED`. Response `200 { "ok": true, "leaseExpiresAt": "<ISO>" }`, or
`409 { "ok": false, "reason": "already_claimed" }`.
A paused agent (`agents.paused`) is refused here too, before any lookup, with
`409 { "ok": false, "reason": "agent_paused" }` - deliberately the same conflict shape an
existing Agent build already handles as "someone else got it, move on". This is the
enforcement point that matters: an Agent holding a job id it learned before the pause, or
one ignoring the heartbeat's `paused` flag entirely, still cannot take the job.

### `GET /api/agents/jobs/:jobId/download-url`
Requires an active lease held by this agent. Resolves the logical print request (never a
raw queue name to an untrusted client elsewhere in the system, but the Agent *is* the
trusted party this resolves for):
```json
{
  "downloadUrl": "https://.../storage/v1/object/sign/...",
  "expiresInSeconds": 300,
  "fileName": "Homework.pdf",
  "printRequest": {
    "jobId": "...",
    "printerProfileId": "...",
    "windowsQueueName": "Kyocera_Main_Booklet",
    "pageCount": 8,
    "copies": 1,
    "colorMode": "bw",
    "duplex": true,
    "paperSize": "letter",
    "finishing": { "staple": false, "booklet": true, "punch": false },
    "fitMode": "noscale"
  }
}
```
`pageCount` reflects whatever file `derivedFilePath`/`downloadUrl` actually points to: for a
booklet job this is the *imposed* page count (N/2 landscape sheet-sides), not the padded
source page count (N) - see `docs/architecture.md` sec 8. `fitMode` is present ONLY for a
booklet job (always `"noscale"`, since Printio has already imposed and independently scaled
every page - asking the driver to `fit`/`shrink` further would undo that); it is absent for
every other job, and the Agent falls back to its own `PRINTIO_PRINT_FIT_MODE` default.
Without a query parameter it also transitions `claimed -> downloading` and records `DOWNLOAD_STARTED` (older Agents).
With **`?keepClaimed=1`** (current Agents) the job stays `claimed` - the only state it can be released back to the queue from -
and the response says so: `"jobStatus": "claimed"` (an older server ignores the parameter and answers `"downloading"`, or omits the
field; the Agent then falls back to the old behaviour). The Agent reports `downloading`, `downloaded`, `printing`,
`submitted_to_spooler`, `completed` itself after the document has really been sent (raw path), see `status`.

### `POST /api/agents/jobs/:jobId/status`
Body: `{ "status": JobState, "message"?: string, "metadata"?: object }`. Requires the lease.
Validates the transition against the same allowed-transition table as the DB trigger
(defense in depth - the DB trigger is the final backstop either way), updates
`print_jobs.status`, appends a `print_job_events` row with `actor_type: "agent"`. Expected
sequence from the Agent: `downloaded` (after saving the file locally) -> `printing` (before
invoking SumatraPDF) -> `submitted_to_spooler` (exit code 0) -> `completed` (spooler job left
the queue cleanly) or `failed` (any error, with `message`/`metadata` populated - see
`docs/known-limitations.md` for what `completed` does and doesn't guarantee).
`downloading` is also reportable (`claimed -> downloading`, event `DOWNLOAD_STARTED`) for Agents that used `keepClaimed`.
Response: `{ "ok": true }`.

**Never twice, never after a cancel (Agent 0.2.5).**
- The reports made before the send are the last check: a definite refusal (`unauthenticated`, `no_lease`, `not_found`,
  `illegal_transition`, `wrong_state`) means do not print. No answer (network, timeout, 5xx, 429) for about 5 s: print anyway.
- `{ "status": "sending" }` (not a job state) is the direct-port Agent's question just before the first byte, while the job is
  still `claimed`. It marks the job, after which an admin can no longer cancel it.
- A report of the status the job already has answers `ok` (the first answer was lost).
- The claim answer carries `personRetry`: the id of the latest "Try again" a person pressed, or null. The Agent keeps a list of
  what it sent (`send-ledger.json`, 30 days) and sends a job again only when this changes.
- A `failed` message starting `[printio:may-have-printed]` is never re-queued automatically.

### `POST /api/agents/jobs/:jobId/release`
Body `{ "kind": "unavailable" | "unknown", "detail"?: string }`. Requires the lease, and the job must still be **`claimed`**
(`409 wrong_state` otherwise: once downloading/printing some bytes may be at the printer and the DB transition rule does not allow
going back). Called when the Agent could not hand the document to the printer: raw connect timed out / refused / unreachable, a
write stalled (`unavailable`), another socket error or an unclassified failure, or the document could not be fetched because the
network/storage was down (`unknown`). **That is not a failed print**: the raw port buffers data and prints when the printer is ready.

The job goes back to `approved` (`claimed -> approved`, an existing legal transition), `lease_owner_agent_id = null`, and
`lease_expires_at = now + backoff` - the claimable/claim filter (`lease_expires_at is null or < now`) hides it until then.
Backoff by number of releases: **30 s, 1 min, 2 min, then 5 min** (capped). `attempt_count` is **not** touched and the quota
reservation is **not** released. The reason lives in `print_jobs.error_message` behind a stable marker (no migration):

    [printio:waiting v1 since=<ISO time> tries=<n> kind=<unavailable|unknown>] <plain sentence>

`since` is the first time the job could not be sent (kept across retries and Agent restarts), the sentence is "The printer is not
available right now (off, offline or network). It will print when it is back." or "Waiting for the printer - status unknown".
Display code treats a job as *waiting* only when `status` is `approved` (or briefly `claimed` while being retried) AND the marker
is present (`apps/web/lib/job-waiting.ts`); it is a queued job, never counted as failed. One `RETRY_SCHEDULED` event (metadata
`{ waiting: true, kind, retryAt }`) is recorded when the job first starts waiting.
The Agent also releases (`kind: "unavailable"`) when it will not send into a printer that reads unhealthy after an unconfirmed
job (`apps/agent/src/printer-health-gate.ts`, docs/kyocera-raw-print.md): `detail` then holds "The printer reported a problem and
Printio is waiting for it to be fixed (turn the printer off and on at the main switch). Jobs will print when it is ready." and the reason.

When `since + window` has passed (default **2 hours**, `PRINTIO_WAITING_WINDOW_MINUTES` on the web app, 1 min - 7 days) the same call
fails the job instead: `claimed -> failed` with `error_message = "[printio:gave-up] The printer was not available for 2 hours ..."`,
`attempt_count` unchanged and the reservation kept, so the owner's **Try again** works; it is never auto-requeued.
Response: `200 { "ok": true, "outcome": "waiting", "tries": n, "retryAt": "<ISO>" }` or `200 { "ok": true, "outcome": "failed" }`.
Agent-side safeguards against a second print: (1) a raw write that times out AFTER every byte was handed to the network (only the
printer's close is missing - it may already have the whole job) is reported `failed` with "all data was sent but the printer did not
confirm", NOT released; (2) once the bytes are sent the Agent persists the remaining status reports (`sentUnreported` in its local job
queue) BEFORE reporting, and re-drives them on the next poll / after a restart, so an outage right after the send can never turn into a
release (and a re-send); (3) while a printer profile's job was released as `unavailable`, the Agent leaves that profile's other queued
jobs alone for 30 s and then probes with the oldest one only.
`404` = an older web app without this endpoint: the Agent then reports `failed` exactly as before. Truly permanent problems (the
job cannot be built, the document is missing or not a PDF) are still reported with `status: failed` at once.

### `GET /api/agents/commands`
Still served for older Agents and as the fallback when `jobs/claimable?commands=1` has no `commands` field. Returns this agent's `pending` `remote_commands` rows: `{ "commands": [{ "id", "command",
"payload" }] }`. `command` is always one of the fixed allow-listed values (sec 12) - the
Agent's handler is a `switch` over this exact set, never a raw string executor.

### `POST /api/agents/commands/:commandId/ack`
Body: `{ "status": "completed" | "failed", "result"?: object }`. Updates `remote_commands`
and mirrors into `audit_logs`.

### Library server jobs (print servers registered as library fetchers only)
Used by the optional library worker (`docs/PHASE-C-PLAN.md`, C1). All three need the normal bearer credential AND the calling agent
must be listed in `library_fetchers` (registered by the owner in SQL): any other valid agent gets `403 not_a_library_fetcher`.
No request or response ever carries a web address: a job holds structured `params`, and the Agent builds the address itself with the
shared allow-list (`libraryPageUrl` in `packages/shared/src/library/mafteiach-fetch.ts`). Not rate limited, like the other poll routes.

- `POST /api/agents/server-jobs/claim` (no body). First marks `queued` jobs older than 10 minutes as `failed` with error `expired` (so an unserved queue cannot pile up; the website's "failed in the last 5 minutes" rule then applies). Then atomically claims the oldest `queued` job (or one `claimed` whose lease expired) and
  leases it for **120 seconds**. `200 { "jobId", "kind": "library_fetch", "params" }` where `params` is one of
  `{ "kind": "likkutei", "volume": 12 }`, `{ "kind": "list", "section": "maamorim" | "all", "year"?: "5710" }`,
  `{ "kind": "entry", "path": "/maamorim/123" }`; or `204` (empty body) when there is nothing to do.
- `POST /api/agents/server-jobs/:jobId/complete`. Body is exactly `{ "payload": <parsed page> }` (a `LikkutPage`, `ListPage` or
  `EntrySection[]` from `mafteiach-parse.ts`, matching the job's page kind; at most about 1.3 MB; only https Google Drive/Docs links;
  an empty Likkutei volume or list is refused, report `fail` instead). Any other field (a key, a URL) is a `400`. The website rebuilds
  the cache key and source address from the job's own params, writes `library_pages` (expires after 24 h for lists and volumes, 7 days
  for entries) and marks the job done: `200 { "ok": true }`. Errors: `400` invalid body or payload, `403 no_lease` (not your job, or your
  lease expired), `404`, `409 wrong_state` (already finished) or `409 bad_job`, `413` too large.
- `POST /api/agents/server-jobs/:jobId/fail`. Body `{ "error"?: string }` (kept to 300 characters, shown to people, so write it plainly).
  Marks the job failed; the website will not queue the same page again for 5 minutes. Same lease rules as `complete`.

### Library daily text (print servers registered as library fetchers only)
Used by the library worker's nightly week-ahead fetch of the daily study text (`docs/PHASE-C-PLAN.md`, C1d). Same guards as the server-jobs routes: normal bearer credential AND the agent must be in `library_fetchers`, else `403 not_a_library_fetcher`. No request ever carries a web address: the website builds `source_url` itself from the date with `shiurUrl`, and any `url` or `source_url` in a body is ignored. Not rate limited.

- `GET /api/agents/library/daily-missing?from=YYYY-MM-DD&days=N`. `from` must be a real date within 2 days of today (UTC) and `days` a whole number from 1 to 8, else `400 invalid_date` / `400 invalid_days`. `200 { "missing": ["2026-11-16", ...] }`: the dates from `from` (N days) that have NO row at all in `library_daily_texts`, in order. One saved study is enough to count a day as present. Read only.
- `POST /api/agents/library/daily`. Body `{ "date": "2026-11-16", "day": <ShiurDay> }` where `day` is exactly what `parseShiurPage` returns (`{ date, studies: [{ study, portion, sections: [{ heading, blocks: [{ kind: "verse"|"rashi"|"note", num?, he, en, leadHe?, leadEn? }] }] }] }`; study one of `chumash tanya hayomyom rambam3 rambam1`, each at most once; portion 1 to 300 characters; string and list sizes capped; unknown fields are dropped). `date` must be a real date within 10 days of today (`400 invalid_date`), equal to `day.date` (`400 date_mismatch`); the day's JSON may not exceed 1.5 MB (`413 too_large`; the request body is capped at 1.6 MB); anything else wrong is `400 invalid_day` or `400 invalid_json`. Each study is INSERTED only where `(study, study_date)` does not exist yet (`ON CONFLICT DO NOTHING`: first writer wins, nothing already saved is ever changed); `added_by` is null. `200 { "ok": true, "inserted": 5, "existing": 0 }`.

### File conversions (Word / Excel / PowerPoint -> PDF; any active agent, its own school only)
Used by the agent's convert worker (`apps/agent/src/convert-worker.ts`, migration 0058). The website (SYSTEM) never opens an Office
file; the agent (printio-svc) converts it with LibreOffice. Normal bearer credential; a conversion of another school is `404`. No
request or answer carries a file name or an address. Not rate limited (the member's side is).
- `POST /api/agents/conversions/claim` -> `200 { "conversionId": "<uuid>", "ext": "docx" }` (the oldest `queued` conversion of the
  agent's school younger than 60 s, now `claimed` by it for 180 s) or `204` (nothing waiting).
- `GET /api/agents/conversions/:id/source` -> the member's file as `application/octet-stream`. Lease holder only (`403 no_lease`,
  `409 wrong_state`).
- `POST /api/agents/conversions/:id/complete`, body `application/pdf` (at most 100 MB, must start with `%PDF-`, else `413 too_large`
  / `400 invalid_body`) -> stored at `gateway-intake/<member>/<id>.pdf`, the row `done`, the member's file deleted; `200 { "ok": true }`.
  `409 wrong_state` if the website already gave the conversion up.
- `POST /api/agents/conversions/:id/fail`, body `{ "code": "not_installed"|"timeout"|"failed"|"not_office"|"too_large" }` -> the
  row `failed` with that code (the website words the message), the member's file deleted; `200 { "ok": true }`.

## Error format

Every error response: `{ "error": { "code": string, "message": string } }` with an
appropriate HTTP status (400 validation, 401 auth, 403 org/lease mismatch, 404 not found,
409 conflict, 500 unexpected - never a raw stack trace or DB error to the client).
