# Upload trial (phase 1 of docs/PLAN-CLOUD-MOVE.md)

Throwaway, **not production code**. The guess it tests: a page on one address can send a 100 MB file in pieces straight to a small
server on a school's Windows PC behind a Cloudflare tunnel, and show it back, without the document passing through the website.

| File | What it is |
|---|---|
| `server.mjs` | The pretend school server: pieces, resume, SHA-256, view with Range, delete. Holds only the public key |
| `tokens.mjs` | Signed links (Ed25519): one server, one file, one action, 5 minutes |
| `site.mjs`, `public/` | The pretend website: the page and the signer (web APIs only in `handleSite`; a Worker wrapper is not written) |
| `run.mjs` | Makes new keys and a test code, opens two temporary tunnels, starts both |

No dependencies, Node 22. Tests: `node --test` (the browser test is skipped where Playwright is not installed).
One machine only: `node run.mjs --local`.

## Owner steps (Windows)

Use no private documents. The test uses ports 8790 and 8791, not the live site (3010), and does not change the PC's tunnel, DNS or
services. Anyone who has the address **and** the test code can upload while it runs.

**1.** Open **Windows PowerShell** (the normal one, not "as administrator").

**2.** Copy this whole block, paste it, press Enter. It puts the test in a temporary folder and downloads Cloudflare's tunnel program there.

```powershell
$t = "$env:TEMP\printio-upload-test"
New-Item -ItemType Directory -Force $t | Out-Null
git -C "$HOME\printerio" fetch origin claude/practical-dijkstra-3irr8d
git -C "$HOME\printerio" archive --format=zip --output="$t\test.zip" FETCH_HEAD tools/upload-spike
Expand-Archive -Force "$t\test.zip" $t
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile "$t\cloudflared.exe"
```

If it says `dubious ownership`, close the window, open PowerShell as administrator and do step 2 again.

**3.** Paste this and press Enter. After about half a minute it shows an **address** and a **test code**. Leave the window open.

```powershell
cd "$env:TEMP\printio-upload-test\tools\upload-spike"; node run.mjs --cloudflared "$env:TEMP\printio-upload-test\cloudflared.exe"
```

**4.** On each device (Windows, a phone, a school Chromebook): open the address, type the code, press **Start**, keep the page open until
it finishes (on a phone, keep the screen on), answer the three Yes/No questions, press **Delete**, press **Copy result** and paste it
into the chat. On the phone, turning Wi-Fi off and on once during the upload is a useful extra test.
If the address does not open at all, wait a minute and try again; if it still does not, write down what the screen says (or photograph it).

**5.** When done: click the PowerShell window, press **Ctrl+C**, then paste this to remove everything:

```powershell
cd $HOME; Remove-Item -Recurse -Force "$env:TEMP\printio-upload-test"
```

(The test also stops by itself after 2 hours. Uploaded files are deleted after an hour and when it stops; if the window was closed the
hard way, step 5 plus deleting `printio-*` folders in `%TEMP%` removes what is left.)

## What this can and cannot show

**Quick tunnel** (`*.trycloudflare.com`, no account): [Cloudflare's limits](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
are no uptime guarantee, 200 requests at once, no server-sent events, a new address every start. Enough to try uploading and viewing on
real devices.

**Not enough for the web-filter question** (worst case 12). Filters often block `trycloudflare.com` as a whole, and here the page and the
server are both on it. If a school Chromebook cannot open the page, that says nothing about `printio.app` or a school's real address. If
it works, that says nothing either. That test needs a **named tunnel** on a hostname under the real domain, with the page on
`printio.app`: a separate step, because it adds DNS records.

Also not shown: speed and reliability of a named tunnel, Cloudflare's view on large files (worst case 13), Safari/iPhone, and whether
a phone keeps uploading with the screen off.

## Piece size: 8 MiB

Cloudflare refuses a single request over **100 MB** on Free and Pro
([limits](https://developers.cloudflare.com/workers/platform/limits/#request-and-response-limits)), so 100 MB must go in pieces. It also
gives up when a request gets no answer for 125 s ([connection limits](https://developers.cloudflare.com/fundamentals/reference/connection-limits/)).
8 MiB (what uploads use today) is far under the first, takes about 30 s on a 2 Mbit/s line, and is all that is repeated after a drop.

## Signed links, as tried here

- An upload link is used up by "start". The server then hands the browser a random key for that one upload, so a slow upload does not
  die when the 5-minute link expires. Unfinished uploads expire after 15 minutes without a new piece, and every file after 1 hour.
- Start may be repeated with the same link only while not one byte has arrived (the first answer got lost).
- A view link travels in the address (`?t=`), because a frame or a new tab cannot send headers.
- The clock allowance is 2 minutes past expiry.
