// The pretend school server. Throwaway, not production code. Listens on 127.0.0.1 only.
//
// POST   /uploads                (Bearer upload link)  {size, sha256} -> {file, session}
// GET    /uploads                (Upload <session>)    -> {offset}
// PUT    /uploads                (Upload <session>, Upload-Offset) raw piece -> {offset}
// POST   /uploads/finish         (Upload <session>)    -> {size, sha256}
// GET    /files/<id>?t=<view>    Range supported; &download=1 saves instead of showing
// DELETE /files/<id>             (Bearer delete link)
// GET    /health, /pixel.gif     no link needed (used to tell "off" from "blocked" from "CORS")
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat, truncate } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { pathToFileURL } from "node:url";
import { CLOCK_SLACK_SECONDS, importPublicKey, randomHex, verifyToken } from "./tokens.mjs";

export const DEFAULT_LIMITS = {
  pieceBytes: 16 * 1024 * 1024, // the page sends 8 MiB pieces
  fileBytes: 150 * 1024 * 1024,
  totalBytes: 600 * 1024 * 1024, // everything on disk, unfinished uploads counted at their declared size
  unfinished: 4,
  idleMs: 15 * 60_000, // an unfinished upload with no new piece for this long is thrown away
  ageMs: 60 * 60_000, // every file is deleted this long after its upload started
  stallMs: 60_000, // a piece that stops arriving
};

const PIXEL = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");

class Refused extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export async function createSchoolServer({ serverId, publicJwk, allowedOrigin, limits: overrides = {}, now = () => Date.now(), failPieces = [] }) {
  if (!serverId || !allowedOrigin || allowedOrigin === "*" || new URL(allowedOrigin).origin !== allowedOrigin) {
    throw new Error("need a server id and one exact allowed origin");
  }
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  const publicKey = await importPublicKey(publicJwk);
  const folder = await mkdtemp(path.join(tmpdir(), "printio-upload-spike-"));
  /** file id (from the signed link) -> entry. The id is only a Map key; names on disk are ours. */
  const files = new Map();
  const usedLinks = new Map(); // jti -> when it can be forgotten
  const toFail = new Set(failPieces); // test hook: lose half the first time piece N (from 1) arrives
  let pieceNumber = 0;

  async function remove(id) {
    const entry = files.get(id);
    if (!entry) return;
    files.delete(id);
    entry.writing?.destroy();
    await rm(entry.path, { force: true });
  }

  async function sweep() {
    const t = now();
    for (const [id, e] of files) {
      if (t - e.started > limits.ageMs || (!e.done && t - e.touched > limits.idleMs)) await remove(id);
    }
    for (const [jti, until] of usedLinks) if (t > until) usedLinks.delete(jti);
  }

  async function link(token, file, action) {
    try {
      return await verifyToken(publicKey, token, { server: serverId, file, action }, Math.floor(now() / 1000));
    } catch (error) {
      throw new Refused(403, error.message);
    }
  }
  const bearer = (req) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

  function session(req) {
    const key = /^Upload ([0-9a-f]{64})$/.exec(req.headers.authorization ?? "")?.[1];
    const found = key && [...files].find(([, e]) => e.session === key);
    if (!found) throw new Refused(404, "no such upload (expired or deleted)");
    return found;
  }

  async function start(req) {
    const token = bearer(req);
    // The file named in the link is the only file it can create, so read it from the link before checking it.
    let named;
    try {
      named = JSON.parse(Buffer.from(String(token).split(".")[0], "base64url").toString()).file;
    } catch {
      throw new Refused(403, "bad link");
    }
    const claims = await link(token, named, "upload");
    if (!/^[0-9a-f]{32}$/.test(claims.file)) throw new Refused(403, "bad link");
    const body = await readJson(req);
    if (!Number.isInteger(body.size) || body.size < 1 || !/^[0-9a-f]{64}$/.test(body.sha256)) throw new Refused(400, "need size and sha256");
    if (body.size > limits.fileBytes) throw new Refused(413, "file too large");

    await sweep();
    const old = files.get(claims.file);
    // Single use. One exception: the answer to "start" got lost and not one byte has arrived yet.
    const retryOfEmptyStart = old && old.jti === claims.jti && !old.done && old.offset === 0 && !old.writing;
    if (retryOfEmptyStart) await remove(claims.file);
    else if (usedLinks.has(claims.jti) || old) throw new Refused(403, "upload link already used");

    const entries = [...files.values()];
    if (entries.filter((e) => !e.done).length >= limits.unfinished) throw new Refused(429, "too many unfinished uploads");
    if (entries.reduce((sum, e) => sum + e.size, 0) + body.size > limits.totalBytes) throw new Refused(507, "server is full");

    const entry = {
      path: path.join(folder, randomHex(16)),
      session: randomHex(32),
      jti: claims.jti,
      size: body.size,
      sha256: body.sha256,
      offset: 0,
      done: false,
      writing: null,
      started: now(),
      touched: now(),
    };
    files.set(claims.file, entry);
    usedLinks.set(claims.jti, (claims.exp + CLOCK_SLACK_SECONDS + 1) * 1000);
    await (await open(entry.path, "wx")).close();
    return { file: claims.file, session: entry.session };
  }

  /** Stop an older request for the same upload (the browser gave up on it) and keep what reached the disk. */
  async function settle(entry) {
    entry.writing?.destroy();
    await entry.finished?.catch(() => {});
    entry.offset = (await stat(entry.path)).size;
  }

  async function piece(req) {
    const [, entry] = session(req);
    await settle(entry);
    if (entry.done) throw new Refused(409, "upload already finished", { offset: entry.offset });
    const offset = Number(req.headers["upload-offset"]);
    const length = Number(req.headers["content-length"]);
    if (offset !== entry.offset) throw new Refused(409, "wrong offset", { offset: entry.offset });
    if (!Number.isInteger(length) || length < 1) throw new Refused(411, "need content-length");
    if (length > limits.pieceBytes) throw new Refused(413, "piece too large");
    if (offset + length > entry.size) throw new Refused(413, "more than the declared size");

    pieceNumber += 1;
    if (toFail.delete(pieceNumber)) {
      // Keep half the piece, then answer with an error: the page must ask where we are and carry on from there.
      // (Cutting the line instead is not a usable test: browsers silently resend such a request themselves.)
      let got = 0;
      const out = createWriteStream(entry.path, { flags: "a" });
      for await (const chunk of req) {
        if (got < length / 2) out.write(chunk);
        got += chunk.length;
      }
      await new Promise((resolve) => out.end(resolve));
      entry.offset = (await stat(entry.path)).size;
      throw new Refused(503, "test: piece dropped on purpose");
    }

    entry.writing = req;
    entry.touched = now();
    req.setTimeout(limits.stallMs, () => req.destroy());
    entry.finished = pipeline(req, createWriteStream(entry.path, { flags: "a" }));
    try {
      await entry.finished;
    } catch {
      throw new Refused(400, "piece was cut off");
    } finally {
      entry.writing = null;
      req.socket.setTimeout(0);
      entry.offset = (await stat(entry.path).catch(() => ({ size: 0 }))).size;
      entry.touched = now();
    }
    return { offset: entry.offset };
  }

  async function finish(req) {
    const [id, entry] = session(req);
    await settle(entry);
    if (entry.done) return { size: entry.size, sha256: entry.sha256 }; // the first answer got lost
    if (entry.offset !== entry.size) throw new Refused(409, "not all pieces have arrived", { offset: entry.offset });
    const hash = createHash("sha256");
    await pipeline(createReadStream(entry.path), new Transform({ transform: (chunk, _e, cb) => (hash.update(chunk), cb()) }));
    const actual = hash.digest("hex");
    if (actual !== entry.sha256) {
      await remove(id);
      throw new Refused(422, "the file arrived damaged (SHA-256 differs); it was deleted");
    }
    entry.done = true;
    return { size: entry.size, sha256: actual };
  }

  async function view(req, res, id, url) {
    await link(url.searchParams.get("t"), id, "view");
    const entry = files.get(id);
    if (!entry?.done) throw new Refused(404, "no such file");
    const handle = await open(entry.path, "r");
    const head = Buffer.alloc(5);
    await handle.read(head, 0, 5, 0);
    await handle.close();
    const pdf = head.toString() === "%PDF-";

    let start = 0;
    let end = entry.size - 1;
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range && (range[1] || range[2])) {
      if (!range[1]) start = Math.max(0, entry.size - Number(range[2]));
      else {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      }
      if (start > end) {
        res.writeHead(416, { "content-range": `bytes */${entry.size}` }).end();
        return;
      }
      res.statusCode = 206;
      res.setHeader("content-range", `bytes ${start}-${end}/${entry.size}`);
    }
    const attach = !pdf || url.searchParams.get("download") === "1";
    res.setHeader("content-type", pdf ? "application/pdf" : "application/octet-stream");
    res.setHeader("content-disposition", `${attach ? "attachment" : "inline"}; filename="printio-test.${pdf ? "pdf" : "bin"}"`);
    res.setHeader("content-length", end - start + 1);
    res.setHeader("accept-ranges", "bytes");
    res.setHeader("content-security-policy", `frame-ancestors ${allowedOrigin}`);
    if (req.method === "HEAD") return void res.end();
    await pipeline(createReadStream(entry.path, { start, end }), res).catch(() => {}); // viewers drop requests often
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://school");
    const origin = req.headers.origin;
    res.setHeader("vary", "origin");
    res.setHeader("cache-control", "private, no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    if (origin === allowedOrigin) {
      res.setHeader("access-control-allow-origin", allowedOrigin);
      res.setHeader("access-control-expose-headers", "content-length, content-range, accept-ranges");
    }
    if (req.method === "OPTIONS") {
      if (origin !== allowedOrigin) throw new Refused(403, "origin not allowed");
      res.writeHead(204, {
        "access-control-allow-methods": "GET, HEAD, POST, PUT, DELETE",
        "access-control-allow-headers": "authorization, content-type, upload-offset, range",
        "access-control-max-age": "600",
      });
      return void res.end();
    }
    if (url.pathname === "/health") return send(res, 200, { ok: true, server: serverId });
    if (url.pathname === "/pixel.gif") return void res.writeHead(200, { "content-type": "image/gif" }).end(PIXEL);
    if (origin !== undefined && origin !== allowedOrigin) throw new Refused(403, "origin not allowed");

    if (url.pathname === "/uploads") {
      if (req.method === "POST") return send(res, 201, await start(req));
      if (req.method === "GET") {
        const [, entry] = session(req);
        await settle(entry);
        return send(res, 200, { offset: entry.offset, done: entry.done });
      }
      if (req.method === "PUT") {
        return send(res, 200, await piece(req));
      }
    }
    if (url.pathname === "/uploads/finish" && req.method === "POST") return send(res, 200, await finish(req));
    const id = /^\/files\/([0-9a-f]{32})$/.exec(url.pathname)?.[1];
    if (id && (req.method === "GET" || req.method === "HEAD")) return view(req, res, id, url);
    if (id && req.method === "DELETE") {
      const claims = await link(bearer(req), id, "delete");
      if (!files.has(id)) throw new Refused(404, "no such file");
      usedLinks.set(claims.jti, (claims.exp + CLOCK_SLACK_SECONDS + 1) * 1000);
      await remove(id);
      return send(res, 200, { deleted: true });
    }
    throw new Refused(404, "not found");
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) return void res.destroy();
      if (!(error instanceof Refused)) console.error(error);
      // Close: the rest of a refused request body is not read.
      res.setHeader("connection", "close");
      send(res, error.status ?? 500, { error: error instanceof Refused ? error.message : "server error", ...error.extra });
    });
  });
  const timer = setInterval(() => sweep().catch(console.error), 30_000).unref();

  return {
    server,
    folder,
    sweep,
    listen: (port = 0) => new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", () => resolve(server.address().port))),
    async close() {
      clearInterval(timer);
      server.closeAllConnections();
      server.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readJson(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 1000) throw new Refused(413, "request too large");
  }
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new Refused(400, "not JSON");
  }
}

// Run alone (the end-to-end test does this): PORT, SERVER_ID, ALLOWED_ORIGIN, PUBLIC_JWK.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const school = await createSchoolServer({
    serverId: process.env.SERVER_ID,
    publicJwk: JSON.parse(process.env.PUBLIC_JWK),
    allowedOrigin: process.env.ALLOWED_ORIGIN,
    failPieces: (process.env.FAIL_PIECES ?? "").split(",").filter(Boolean).map(Number),
  });
  console.log(`listening http://127.0.0.1:${await school.listen(Number(process.env.PORT ?? 8791))}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => school.close().then(() => process.exit(0)));
}
