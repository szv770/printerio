// The pretend website: a static page and a tiny signer. handleSite() uses web APIs only (Request/Response/WebCrypto), so it can
// become a Cloudflare Worker's fetch(); the two Node-only parts (reading the page files, listening) are at the bottom.
// env: TEST_CODE, PRIVATE_JWK, SERVER_ID, SERVER_URL.  assets: { "/": {type, body}, "/app.js": {...} }.
import { readFile } from "node:fs/promises";
import http from "node:http";
import { importPrivateKey, randomHex, signToken } from "./tokens.mjs";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function sameText(a, b) {
  const hash = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

export async function handleSite(request, env, assets) {
  const { pathname } = new URL(request.url);
  const asset = request.method === "GET" && assets[pathname];
  if (asset) return new Response(asset.body, { headers: { "content-type": asset.type, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  if (request.method !== "POST" || !pathname.startsWith("/api/")) return json(404, { error: "not found" });

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "not JSON" });
  }
  if (!(await sameText(String(body?.code ?? "").trim().toUpperCase(), env.TEST_CODE))) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return json(401, { error: "wrong test code" });
  }

  if (pathname === "/api/probe") {
    // Can the website, from where it sits, reach the school server? Only ever the configured address.
    let reachable = false;
    let detail = "";
    try {
      const res = await fetch(`${env.SERVER_URL}/health`, { signal: AbortSignal.timeout(10_000) });
      reachable = res.ok && (await res.json()).server === env.SERVER_ID;
      detail = `HTTP ${res.status}`;
    } catch (error) {
      detail = error.cause?.code ?? error.name;
    }
    return json(200, { serverUrl: env.SERVER_URL, serverId: env.SERVER_ID, reachable, detail });
  }

  if (pathname === "/api/sign") {
    const action = body.action;
    // A new upload always gets a file id chosen here, never by the browser.
    const file = action === "upload" ? randomHex(16) : String(body.file ?? "");
    if (!["upload", "view", "delete"].includes(action) || !/^[0-9a-f]{32}$/.test(file)) return json(400, { error: "bad request" });
    const key = await importPrivateKey(typeof env.PRIVATE_JWK === "string" ? JSON.parse(env.PRIVATE_JWK) : env.PRIVATE_JWK);
    return json(200, { file, token: await signToken(key, { server: env.SERVER_ID, file, action }) });
  }
  return json(404, { error: "not found" });
}

export async function loadAssets() {
  const read = (name) => readFile(new URL(`./public/${name}`, import.meta.url), "utf8");
  return {
    "/": { type: "text/html; charset=utf-8", body: await read("index.html") },
    "/app.js": { type: "text/javascript; charset=utf-8", body: await read("app.js") },
  };
}

export async function createSite(env) {
  const assets = await loadAssets();
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 2000) return void res.writeHead(413, { connection: "close" }).end();
        chunks.push(chunk);
      }
      const request = new Request(new URL(req.url, "http://site"), { method: req.method, body: size ? Buffer.concat(chunks) : undefined });
      const response = await handleSite(request, env, assets);
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      res.writeHead(500).end();
    }
  });
  return {
    server,
    listen: (port = 0) => new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", () => resolve(server.address().port))),
    async close() {
      server.closeAllConnections();
      server.close();
    },
  };
}
