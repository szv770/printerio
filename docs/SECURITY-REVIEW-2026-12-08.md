# Security review of batch 2 (2026-12-08) - MUST be fixed before batch 2 merges

Scope: `git diff origin/claude/upcoming-large-project-3d2j9p...claude/pensive-mccarthy-0g9v76` (file conversion, stamp on back,
restricted printers + More options). No critical findings: no cross-organization path, no way past a restricted printer through any
job-creating route, the converted PDF is re-validated, the website never parses Office files, PJL values are whitelisted.

## Fix before merge (in this order)
1. **DONE 2026-12-08 (Next 16.4.6, zod 4.6.7 everywhere incl. gateway, source-map-js override; `pnpm audit --prod` clean).** **M4 Next.js 16.4.2 -> >= 16.4.5** (GHSA-pc58-hwjq-p385: cross-client response disclosure in *self-hosted* Next - applies to the PC).
   Same audit: zod >= 4.6.6 (GHSA-mrhx-c7xc-m3w5, high), source-map-js >= 1.2.2. Run `pnpm audit --prod` after.
2. **DONE in code 2026-12-08, untested on Windows (`convert-one.ps1`, `install-extras.ps1`, agent version floor 24.8.5 / 25.2.1, absolute paths only).** **H1 LibreOffice is never updated and runs as printio-svc, which can read the agent's credentials.** Agent refuses to convert
   below a version floor (>= 24.8.4 / 25.2.x; CVE-2024-12425/12426, CVE-2025-1080); install-extras.ps1 upgrades instead of skipping,
   plus a scheduled `winget upgrade`; run soffice under a second low-rights account (or AppContainer/low integrity) that cannot read
   the agent's .env / credential store.
3. **DONE in code 2026-12-08, Job Object untested on Windows; Office cap 25 MB.** **M2 no memory cap / zip-bomb check:** Windows Job Object memory cap (1-2 GB) on soffice; read the ZIP central directory and refuse
   > ~200 MB uncompressed or > 100:1; pass `--infilter=` per extension; lower size limit for Office than PDF.
4. **DONE in code 2026-12-08 (445/139 + 137/138 blocked in and out by install-extras.ps1, owner OK'd; untested on Windows).** **M3 links and SMB:** set Writer/Calc link updating to "never" and Calc OOXML/ODF recalc to "never" in the soffice profile and as
   HKLM policies; machine-wide outbound block on TCP 445/139 (except printers), disable the WebClient service (a UNC path is fetched
   by the kernel, bypassing per-program and per-user rules). Regression docs: `tools/security-tests/libreoffice/` (tested on LO 24.2:
   no local file leaked with today's defaults).
5. **DONE 2026-12-08 (unique indexes in migration 0059, stale rows expire before a new one; one active per member makes round-robin unneeded; the upload slot is already rate-limited and each upload converts once).** **M1 one member can starve conversions:** unique `file_conversions(source_path)`; at most one queued/claimed per member; rate-limit
   `startConversionAction`; claim round-robin per member.

## Low (fix in the same pass if cheap)
- L1 (accepted: org admins may use every printer by design) admin test print ignores restricted printers (`app/admin/printers/actions.ts` ~540-590) - check access or accept as intended.
- L2 (DONE: `memberMayStillPrint` on approve) approving a job does not re-check printer access (`app/admin/approvals/actions.ts`).
- L3 (DONE: masked email for non-admin managers) printer managers see every member's email on the access page - show names only / search by exact email.
- L4 (DONE) billing CSV formula injection (`app/admin/reports/ExportCsvButton.tsx`) - prefix `= + - @` cells with `'`.
- L5 (not on this branch: the More options code it was in is being rebuilt; use `Object.hasOwn` there) `x in MAP` in `packages/shared/src/pjl.ts` - use `Object.hasOwn`.
- L6 (DONE) `soffice` bare-name PATH fallback (`apps/agent/src/soffice.ts` resolveSoffice) - return not_installed instead.
- L7 (DONE: `readBodyCapped`) conversions `complete` route buffers the body before the size check when no content-length.
