// Starts the whole trial: two temporary Cloudflare "quick tunnels" (website and school server), then both programs.
//   node run.mjs --cloudflared C:\path\cloudflared.exe      on the internet, for real devices
//   node run.mjs --local                                    this computer only
// Ctrl+C stops everything. It also stops by itself after 2 hours.
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSchoolServer } from "./server.mjs";
import { createSite } from "./site.mjs";
import { generateKeys, randomHex } from "./tokens.mjs";

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const local = process.argv.includes("--local");
const sitePort = Number(arg("--site-port", 8790));
const serverPort = Number(arg("--server-port", 8791));
if ([sitePort, serverPort].includes(3010)) throw new Error("port 3010 is the live website; choose another");

const work = await mkdtemp(path.join(tmpdir(), "printio-tunnel-"));
const children = [];
const closers = [];
let stopping = false;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  for (const close of closers) await close().catch(() => {});
  await rm(work, { recursive: true, force: true }).catch(() => {});
  console.log("Stopped. The test addresses no longer work.");
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, () => stop());

/** An empty config file and no TUNNEL_* variables: cloudflared must not pick up anything belonging to the PC's own tunnel. */
async function tunnel(port) {
  const config = path.join(work, "empty-config.yml");
  await writeFile(config, "");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("TUNNEL_")));
  const child = spawn(arg("--cloudflared", "cloudflared"), ["tunnel", "--config", config, "--no-autoupdate", "--url", `http://127.0.0.1:${port}`], { env });
  children.push(child);
  let log = "";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no tunnel after 60 s:\n${log.slice(-2000)}`)), 60_000);
    const read = (data) => {
      log = (log + data).slice(-20_000);
      const url = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(log)?.[0];
      if (url && log.includes("Registered tunnel connection")) {
        clearTimeout(timer);
        resolve(url);
      }
    };
    child.stderr.on("data", read);
    child.stdout.on("data", read);
    child.on("error", reject);
    child.on("exit", () => {
      if (!stopping) reject(new Error(`cloudflared stopped:\n${log.slice(-2000)}`));
    });
  });
}

try {
  console.log("Starting, this takes about half a minute...");
  const [siteUrl, serverUrl] = local ? [`http://127.0.0.1:${sitePort}`, `http://localhost:${serverPort}`] : await Promise.all([tunnel(sitePort), tunnel(serverPort)]);
  const { privateJwk, publicJwk } = await generateKeys(); // new keys every run, kept in memory only
  const serverId = `school-${randomHex(4)}`;
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");

  const school = await createSchoolServer({ serverId, publicJwk, allowedOrigin: siteUrl });
  closers.push(school.close);
  await school.listen(serverPort);
  const site = await createSite({ TEST_CODE: code, PRIVATE_JWK: privateJwk, SERVER_ID: serverId, SERVER_URL: serverUrl });
  closers.push(site.close);
  await site.listen(sitePort);
  if (!local) await new Promise((resolve) => setTimeout(resolve, 10_000)); // let the new addresses appear in DNS

  console.log(`\n  Open on each device:  ${siteUrl}\n  Test code:            ${code}\n\n  (school server address, for reference: ${serverUrl})`);
  console.log("\nLeave this window open while testing. Press Ctrl+C when finished.");
  setTimeout(() => stop(), 2 * 3600_000).unref();
} catch (error) {
  console.error(`\nCould not start: ${error.message}`);
  await stop(1);
}
