// The whole thing in a real browser: page on http://127.0.0.1, school server (own process) on http://localhost, 100 MB, one piece cut.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { after, test } from "node:test";
import { createSite } from "./site.mjs";
import { generateKeys } from "./tokens.mjs";

let playwright;
try {
  playwright = createRequire(import.meta.url)("playwright");
} catch {}

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const memory = (pid) => {
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    return { peak: Number(/VmHWM:\s+(\d+)/.exec(status)[1]) / 1024, now: Number(/VmRSS:\s+(\d+)/.exec(status)[1]) / 1024 };
  } catch {
    return null; // only measured on Linux
  }
};

const cleanup = [];
after(async () => {
  for (const step of cleanup.reverse()) await step();
});

async function setup({ allowedOrigin, serverUp = true, env = {} } = {}) {
  const { privateJwk, publicJwk } = await generateKeys();
  const [sitePort, serverPort] = [await freePort(), await freePort()];
  const origin = `http://127.0.0.1:${sitePort}`;
  const serverUrl = `http://localhost:${serverPort}`;
  let pid;
  if (serverUp) {
    const child = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], {
      env: { ...process.env, PORT: serverPort, SERVER_ID: "school-A", ALLOWED_ORIGIN: allowedOrigin ?? origin, PUBLIC_JWK: JSON.stringify(publicJwk), ...env },
      stdio: ["ignore", "pipe", "inherit"],
    });
    cleanup.push(() => new Promise((resolve) => (child.on("exit", resolve), child.kill("SIGTERM"))));
    await new Promise((resolve) => child.stdout.once("data", resolve));
    pid = child.pid;
  }
  const site = await createSite({ TEST_CODE: "TESTCODE", PRIVATE_JWK: privateJwk, SERVER_ID: "school-A", SERVER_URL: serverUrl });
  await site.listen(sitePort);
  cleanup.push(() => site.close());
  return { origin, serverUrl, pid };
}

async function startPage(browser, origin) {
  const page = await browser.newPage();
  await page.goto(origin);
  await page.fill("#code", "TESTCODE");
  await page.click("#start");
  return page;
}
const finished = (page) => page.waitForFunction(() => /^(Uploaded\.|Failed)/.test(document.querySelector("#status").textContent), null, { timeout: 45_000 });

test("end to end in Chromium", { skip: !playwright && "playwright not installed", timeout: 90_000 }, async (t) => {
  const browser = await playwright.chromium.launch();
  cleanup.push(() => browser.close());

  await t.test("100 MB with a piece cut half way", async () => {
    const { origin, serverUrl, pid } = await setup({ env: { FAIL_PIECES: "4" } });
    const idle = memory(pid);
    const page = await startPage(browser, origin);
    await finished(page);
    const result = await page.inputValue("#result");
    assert.match(result, /reach server: OK/);
    assert.match(result, /make file: OK 1048\d{5} bytes/);
    assert.match(result, /upload: OK .* 1 retries/);
    assert.match(result, /hash check: OK/);
    assert.match(result, /read back: OK/);
    const after100 = memory(pid);
    t.diagnostic(result.split("\n").find((l) => l.startsWith("upload:")));
    if (idle) t.diagnostic(`server memory: ${idle.now.toFixed(0)} MB idle, ${after100.peak.toFixed(0)} MB peak`);

    assert.equal(await page.getAttribute("#frame", "src").then((src) => src.startsWith(serverUrl)), true);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
    assert.equal(download.suggestedFilename(), "printio-test.pdf");
    assert.equal(readFileSync(await download.path()).subarray(0, 8).toString(), "%PDF-1.7");
    await download.delete();
    await page.click('[data-q="download"] button >> text=Yes');
    await page.click("#delete");
    await page.waitForFunction(() => document.querySelector("#result").value.includes("delete: OK"));
    assert.deepEqual(await page.context().cookies(), []);
    await page.close();
  });

  // What the page says when it cannot get through.
  const failure = async (options, block) => {
    const { origin, serverUrl } = await setup(options);
    const context = await browser.newContext();
    if (block) await context.route(`${serverUrl}/**`, (route) => route.abort("blockedbyclient"));
    const page = await startPage({ newPage: () => context.newPage() }, origin);
    await finished(page);
    const text = await page.textContent("#status");
    await context.close();
    return text;
  };
  await t.test("says when CORS is wrong", async () => assert.match(await failure({ allowedOrigin: "https://other.example" }), /CORS PROBLEM/));
  await t.test("says when the server is off", async () => assert.match(await failure({ serverUp: false }), /SERVER OFF/));
  await t.test("says when the address is blocked", async () => assert.match(await failure({}, true), /ADDRESS BLOCKED/));
});
