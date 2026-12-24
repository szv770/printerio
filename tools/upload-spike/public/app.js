const PIECE = 8 * 1024 * 1024;
const TEST_BYTES = 100 * 1024 * 1024;
const RETRY_WAITS = [1, 2, 4, 8, 15, 30, 30]; // seconds
const STALL_MS = 150_000; // longer than Cloudflare's 125 s wait for an answer

const $ = (id) => document.getElementById(id);
const lines = new Map();
const device = () => {
  const ua = navigator.userAgentData;
  return ua ? `${ua.platform}${ua.mobile ? " (mobile)" : ""} | ${navigator.userAgent}` : navigator.userAgent;
};

function note(step, text) {
  lines.set(step, text);
  $("result").value = ["UPLOAD TEST RESULT", `time: ${new Date().toISOString()}`, `device: ${device()}`, ...[...lines].map(([k, v]) => `${k}: ${v}`)].join("\n");
}
const status = (text) => ($("status").textContent = text);

async function api(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: $("code").value, ...body }) });
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`website: ${reply.error ?? `HTTP ${res.status}`}`);
  return reply;
}

/** A real one-page PDF, padded with random bytes so nothing along the way can shrink it. */
export function makeTestPdf(total) {
  const enc = new TextEncoder();
  const block = new Uint8Array(1024 * 1024);
  for (let i = 0; i < block.length; i += 65536) crypto.getRandomValues(block.subarray(i, i + 65536));
  const text = "BT /F1 28 Tf 60 720 Td (Printio upload test) Tj 0 -40 Td (If you can read this, viewing works.) Tj ET";
  const parts = [];
  const offsets = [];
  let length = 0;
  const add = (part) => {
    parts.push(part);
    length += typeof part === "string" ? enc.encode(part).length : part.byteLength;
  };
  const object = (n, ...body) => {
    offsets[n] = length;
    add(`${n} 0 obj\n`);
    body.forEach(add);
    add("\nendobj\n");
  };
  add("%PDF-1.7\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>");
  object(4, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  object(5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const padding = Math.max(0, total - length - 600); // about what the wrapper and table below take
  const chunks = [];
  for (let left = padding; left > 0; left -= block.length) chunks.push(block.subarray(0, Math.min(left, block.length)));
  offsets[6] = length;
  add(`6 0 obj\n<< /Length ${padding} >>\nstream\n`);
  chunks.forEach(add);
  add("\nendstream\nendobj\n");
  const table = length;
  add(`xref\n0 7\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => `${String(offsets[n]).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

const sha256 = async (blob) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Why can we not talk to the school server? As far as a browser can tell. */
async function reach(probe) {
  const url = probe.serverUrl;
  const attempt = async (options) => fetch(`${url}/health?n=${Math.random()}`, { cache: "no-store", signal: AbortSignal.timeout(15_000), ...options });
  let why;
  try {
    const res = await attempt();
    const body = await res.json();
    if (body.server === probe.serverId) return "OK";
    why = `answered HTTP ${res.status} but it is not our school server`;
  } catch (error) {
    why = `${error.name}: ${error.message}`;
  }
  const pictureLoads = await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    setTimeout(() => resolve(false), 15_000);
    img.src = `${url}/pixel.gif?n=${Math.random()}`;
  });
  const somethingAnswers = await attempt({ mode: "no-cors" }).then(() => true, () => false);
  if (pictureLoads) throw new Error(`CORS PROBLEM: the school server is reachable but refuses this website's address. (${why})`);
  if (!probe.reachable) {
    throw new Error(`SERVER OFF: the website cannot reach the school server either (${probe.detail}). Check the server and its tunnel. (${why})`);
  }
  throw new Error(
    `ADDRESS BLOCKED: the school server is up (the website reaches it) but this device or network does not get through to ${new URL(url).host}. ` +
      `Most likely a web filter. ${somethingAnswers ? "Something answers in its place, such as a block page." : "The connection is refused outright."} (${why})`,
  );
}

/** XHR, not fetch: it reports progress inside a piece. */
function sendPiece(url, session, offset, piece, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let stall;
    const alive = () => {
      clearTimeout(stall);
      stall = setTimeout(() => xhr.abort(), STALL_MS);
    };
    xhr.open("PUT", `${url}/uploads`);
    xhr.setRequestHeader("authorization", `Upload ${session}`);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("upload-offset", String(offset));
    xhr.upload.onprogress = (e) => (alive(), onProgress(e.loaded));
    xhr.onload = () => {
      clearTimeout(stall);
      let body = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = xhr.onabort = () => (clearTimeout(stall), reject(new Error(`connection lost at byte ${offset}`)));
    alive();
    xhr.send(piece);
  });
}

async function upload(serverUrl, file, hash) {
  const { token, file: id } = await api("/api/sign", { action: "upload" });
  const call = async (path, options) => {
    const res = await fetch(serverUrl + path, options);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };
  const started = await call("/uploads", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ size: file.size, sha256: hash }) });
  if (started.status !== 201) throw new Error(`start refused: HTTP ${started.status} ${started.body.error ?? ""}`);
  const auth = { authorization: `Upload ${started.body.session}` };

  const t0 = performance.now();
  const speed = (bytes) => bytes / 1e6 / ((performance.now() - t0) / 1000);
  let offset = 0;
  let failures = 0;
  let retries = 0;
  let lastError = "";
  const show = (sent) => {
    $("bar").value = sent / file.size;
    status(`Uploading ${(sent / 1e6).toFixed(0)} of ${(file.size / 1e6).toFixed(0)} MB, ${speed(sent).toFixed(1)} MB/s, ${retries} retries`);
  };

  for (;;) {
    try {
      if (offset < file.size) {
        const reply = await sendPiece(serverUrl, started.body.session, offset, file.slice(offset, offset + PIECE), (loaded) => show(offset + loaded));
        if (reply.status === 200 || (reply.status === 409 && Number.isInteger(reply.body.offset))) offset = reply.body.offset;
        else if (reply.status >= 500 || reply.status === 400 || reply.status === 429) throw new Error(`HTTP ${reply.status} ${reply.body.error ?? ""}`);
        else throw Object.assign(new Error(`refused: HTTP ${reply.status} ${reply.body.error ?? ""}`), { fatal: true });
        failures = 0;
        show(offset);
        continue;
      }
      status("Checking the file on the server...");
      const done = await call("/uploads/finish", { method: "POST", headers: auth });
      if (done.status !== 200) throw Object.assign(new Error(`HTTP ${done.status} ${done.body.error ?? ""}`), { fatal: done.status < 500 });
      note("upload", `OK ${(file.size / 1e6).toFixed(1)} MB in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${speed(file.size).toFixed(2)} MB/s, ${retries} retries${lastError ? ` (last: ${lastError})` : ""}`);
      if (done.body.sha256 !== hash) throw Object.assign(new Error("server hash differs"), { fatal: true });
      note("hash check", `OK ${hash.slice(0, 16)}...`);
      return id;
    } catch (error) {
      if (error.fatal || failures >= RETRY_WAITS.length) {
        throw new Error(`upload failed at byte ${offset} after ${retries} retries: ${error.message}`);
      }
      lastError = error.message;
      retries += 1;
      status(`Connection problem (${error.message}). Retrying in ${RETRY_WAITS[failures]} s...`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAITS[failures] * 1000));
      failures += 1;
      // Ask the server how much arrived, then carry on from there.
      const where = await call("/uploads", { headers: auth }).catch(() => null);
      if (where?.status === 200) offset = where.body.offset;
      else if (where?.status === 404) throw new Error("the server no longer has this upload");
    }
  }
}

let current; // { serverUrl, id }

async function run() {
  lines.clear();
  $("after").hidden = true;
  $("bar").value = 0;
  let step = "website";
  try {
    note("page address", location.origin);
    status("Looking for the school server...");
    const probe = await api("/api/probe", {});
    note("website", "OK");
    note("server address", probe.serverUrl);
    step = "reach server";
    note(step, await reach(probe));

    step = "make file";
    status("Preparing the file...");
    const own = $("own").files[0];
    const file = own ?? makeTestPdf(TEST_BYTES);
    const hash = await sha256(file);
    note(step, `OK ${file.size} bytes (${own ? "own PDF" : "test file"})`);

    step = "upload";
    const id = await upload(probe.serverUrl, file, hash);

    step = "read back";
    status("Reading parts of it back...");
    const view = await api("/api/sign", { action: "view", file: id });
    const viewUrl = `${probe.serverUrl}/files/${id}?t=${view.token}`;
    for (const start of [0, Math.max(0, file.size - 65536)]) {
      const end = Math.min(file.size, start + 65536) - 1;
      const res = await fetch(viewUrl, { headers: { range: `bytes=${start}-${end}` } });
      if (res.status !== 206) throw new Error(`expected HTTP 206, got ${res.status}`);
      if ((await sha256(await res.blob())) !== (await sha256(file.slice(start, end + 1)))) throw new Error("bytes differ");
    }
    note(step, "OK first and last parts match (Range requests work)");

    current = { serverUrl: probe.serverUrl, id };
    $("frame").src = viewUrl;
    $("open").href = viewUrl;
    $("download").href = `${viewUrl}&download=1`;
    $("after").hidden = false;
    note("built-in PDF viewer", String(navigator.pdfViewerEnabled));
    note("cookies on this page", document.cookie ? "some" : "none (the test uses none)");
    for (const q of ["frame", "newtab", "download"]) note(q === "frame" ? "seen in frame" : q === "newtab" ? "opened in new tab" : "downloaded", "not answered");
    status("Uploaded. Now answer the three questions below, then copy the result.");
  } catch (error) {
    note(step, `FAILED - ${error.message}`);
    status(`Failed: ${error.message}. Copy the result below.`);
  }
}

$("start").onclick = async () => {
  $("start").disabled = true;
  await run();
  $("start").disabled = false;
};
for (const group of document.querySelectorAll("[data-q]")) {
  const name = { frame: "seen in frame", newtab: "opened in new tab", download: "downloaded" }[group.dataset.q];
  for (const button of group.querySelectorAll("button")) button.onclick = () => note(name, button.textContent === "Yes" ? "OK (person says yes)" : "NO (person says no)");
}
$("delete").onclick = async () => {
  try {
    const { token } = await api("/api/sign", { action: "delete", file: current.id });
    const res = await fetch(`${current.serverUrl}/files/${current.id}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    $("frame").removeAttribute("src");
    note("delete", "OK");
  } catch (error) {
    note("delete", `FAILED - ${error.message}`);
  }
};
$("copy").onclick = async () => {
  $("result").select();
  try {
    await navigator.clipboard.writeText($("result").value);
  } catch {
    document.execCommand("copy");
  }
};
