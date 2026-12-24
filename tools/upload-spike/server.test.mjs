import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import { after, describe, it } from "node:test";
import { createSchoolServer } from "./server.mjs";
import { createSite } from "./site.mjs";
import { generateKeys, importPrivateKey, importPublicKey, randomHex, signToken } from "./tokens.mjs";

const ORIGIN = "https://website.example";
const keys = await generateKeys();
const key = await importPrivateKey(keys.privateJwk);
const stranger = await importPrivateKey((await generateKeys()).privateJwk);
const nowS = () => Math.floor(Date.now() / 1000);
const open = [];
after(() => Promise.all(open.map((s) => s.close())));

async function school(options = {}) {
  const s = await createSchoolServer({ serverId: "school-A", publicJwk: keys.publicJwk, allowedOrigin: ORIGIN, ...options });
  s.url = `http://127.0.0.1:${await s.listen(0)}`;
  open.push(s);
  return s;
}
const token = (action, file, extra = {}, signer = key) =>
  signToken(signer, { server: extra.server ?? "school-A", file, action }, extra.now ?? nowS(), extra.ttl);
const sha = (b) => createHash("sha256").update(b).digest("hex");

function start(s, tok, data, origin = ORIGIN) {
  return fetch(`${s.url}/uploads`, {
    method: "POST",
    headers: { authorization: `Bearer ${tok}`, origin },
    body: JSON.stringify({ size: data.length, sha256: sha(data) }),
  });
}
const put = (s, session, offset, piece) =>
  fetch(`${s.url}/uploads`, { method: "PUT", headers: { authorization: `Upload ${session}`, "upload-offset": String(offset) }, body: piece });
const finish = (s, session) => fetch(`${s.url}/uploads/finish`, { method: "POST", headers: { authorization: `Upload ${session}` } });
async function store(s, data, file = randomHex(16)) {
  const { session } = await (await start(s, await token("upload", file), data)).json();
  await put(s, session, 0, data);
  assert.equal((await finish(s, session)).status, 200);
  return file;
}
const refused = async (promise, status, pattern) => {
  const res = await promise;
  const body = await res.json();
  assert.equal(res.status, status, JSON.stringify(body));
  assert.match(body.error, pattern);
};

const data = Buffer.from(`%PDF-1.7\n${"x".repeat(5000)}`);

describe("signed links", () => {
  it("refuses other server, file, action, expired, changed, foreign-signed and over-long links", async () => {
    const s = await school();
    const file = await store(s, data);
    const view = (tok, id = file) => fetch(`${s.url}/files/${id}?t=${tok}`);
    const good = await token("view", file);
    assert.equal((await view(good)).status, 200);
    await refused(view(await token("view", file, { server: "school-B" })), 403, /another server/);
    await refused(view(good, randomHex(16)), 403, /another file/);
    await refused(view(await token("delete", file)), 403, /another action/);
    await refused(view(await token("upload", file)), 403, /another action/);
    await refused(view(await token("view", file, { now: nowS() - 300 - 121 })), 403, /expired/);
    await refused(view(await token("view", file, {}, stranger)), 403, /signature/);
    await refused(view(await token("view", file, { ttl: 3600 })), 403, /too long/);
    await refused(view(""), 403, /bad link/);
    const [body, sig] = good.split(".");
    const claims = JSON.parse(Buffer.from(body, "base64url"));
    const edited = Buffer.from(JSON.stringify({ ...claims, exp: claims.exp + 60 })).toString("base64url");
    await refused(view(`${edited}.${sig}`), 403, /signature/);
    for (let i = 0; i < sig.length; i += 7) await refused(view(`${body}.${sig.slice(0, i)}${sig[i] === "A" ? "B" : "A"}${sig.slice(i + 1)}`), 403, /signature/);
    // The last character has unused bits; another spelling of the same bytes must not pass.
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    await refused(view(`${body}.${sig.slice(0, -1)}${alphabet[alphabet.indexOf(sig.at(-1)) + 1]}`), 403, /signature/);
  });

  it("allows two minutes of clock difference", async () => {
    const s = await school();
    const file = await store(s, data);
    const late = await token("view", file, { now: nowS() - 300 - 100 });
    assert.equal((await fetch(`${s.url}/files/${file}?t=${late}`)).status, 200);
  });

  it("will not take a private key", () => {
    assert.throws(() => importPublicKey(keys.privateJwk), /public key only/);
  });

  it("upload links work once", async () => {
    const s = await school();
    const file = randomHex(16);
    const tok = await token("upload", file);
    const first = await (await start(s, tok, data)).json();
    const again = await (await start(s, tok, data)).json(); // answer lost before any byte: allowed, old session dies
    await refused(put(s, first.session, 0, data), 404, /no such upload/);
    await put(s, again.session, 0, data.subarray(0, 100));
    await refused(start(s, tok, data), 403, /already used/);
    await put(s, again.session, 100, data.subarray(100));
    await finish(s, again.session);
    await refused(start(s, tok, data), 403, /already used/);
    await refused(start(s, await token("upload", file), data), 403, /already used/); // nor overwrite a stored file
    const del = await token("delete", file);
    assert.equal((await fetch(`${s.url}/files/${file}`, { method: "DELETE", headers: { authorization: `Bearer ${del}` } })).status, 200);
    await refused(start(s, tok, data), 403, /already used/);
  });

  it("delete needs a delete link for that file", async () => {
    const s = await school();
    const file = await store(s, data);
    const del = async (tok) => fetch(`${s.url}/files/${file}`, { method: "DELETE", headers: { authorization: `Bearer ${tok}` } });
    await refused(del(await token("view", file)), 403, /another action/);
    await refused(del(await token("delete", randomHex(16))), 403, /another file/);
    assert.equal((await del(await token("delete", file))).status, 200);
    assert.deepEqual(await readdir(s.folder), []);
  });
});

describe("pieces", () => {
  it("resumes, checks the hash and serves ranges", async () => {
    const s = await school();
    const file = randomHex(16);
    const { session } = await (await start(s, await token("upload", file), data)).json();
    await put(s, session, 0, data.subarray(0, 1000));
    await refused(put(s, session, 0, data.subarray(0, 1000)), 409, /wrong offset/);
    await refused(finish(s, session), 409, /not all pieces/);
    const where = await (await fetch(`${s.url}/uploads`, { headers: { authorization: `Upload ${session}` } })).json();
    assert.equal(where.offset, 1000);
    await put(s, session, 1000, data.subarray(1000));
    assert.equal((await finish(s, session)).status, 200);
    assert.equal((await finish(s, session)).status, 200); // lost answer
    const url = `${s.url}/files/${file}?t=${await token("view", file)}`;
    const part = await fetch(url, { headers: { range: "bytes=5-8" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 5-8/${data.length}`);
    assert.equal(await part.text(), "1.7\n");
    assert.equal(await (await fetch(url, { headers: { range: "bytes=-3" } })).text(), "xxx");
    assert.equal((await fetch(url, { headers: { range: "bytes=999999-" } })).status, 416);
    const whole = await fetch(`${url}&download=1`);
    assert.equal(whole.headers.get("content-type"), "application/pdf");
    assert.match(whole.headers.get("content-disposition"), /^attachment/);
    assert.equal(whole.headers.get("set-cookie"), null);
    assert.deepEqual(Buffer.from(await whole.arrayBuffer()), data);
  });

  it("deletes a file whose hash is wrong", async () => {
    const s = await school();
    const { session } = await (await start(s, await token("upload", randomHex(16)), data)).json();
    await put(s, session, 0, Buffer.alloc(data.length, 1));
    await refused(finish(s, session), 422, /damaged/);
    assert.deepEqual(await readdir(s.folder), []);
  });

  it("limits piece, file, total and unfinished uploads", async () => {
    const s = await school({ limits: { pieceBytes: 100, fileBytes: 10_000, totalBytes: 12_000, unfinished: 2 } });
    const begin = async (size) => start(s, await token("upload", randomHex(16)), Buffer.alloc(size));
    await refused(begin(10_001), 413, /file too large/);
    const { session } = await (await begin(6000)).json();
    await refused(put(s, session, 0, Buffer.alloc(101)), 413, /piece too large/);
    await refused(begin(6001), 507, /full/);
    await (await begin(10)).json();
    await refused(begin(10), 429, /unfinished/);
    const t = await school();
    const small = await (await start(t, await token("upload", randomHex(16)), Buffer.alloc(10))).json();
    await refused(put(t, small.session, 0, Buffer.alloc(11)), 413, /declared size/);
  });

  it("a newer request takes over from a stalled one", async () => {
    const s = await school();
    const { session } = await (await start(s, await token("upload", randomHex(16)), data)).json();
    const stuck = http.request(`${s.url}/uploads`, { method: "PUT", headers: { authorization: `Upload ${session}`, "upload-offset": "0", "content-length": data.length } });
    stuck.on("error", () => {});
    stuck.write(data.subarray(0, 700));
    await new Promise((r) => setTimeout(r, 200));
    const where = await (await fetch(`${s.url}/uploads`, { headers: { authorization: `Upload ${session}` } })).json();
    assert.equal(where.offset, 700);
    await put(s, session, 700, data.subarray(700));
    assert.equal((await finish(s, session)).status, 200);
  });

  it("expires unfinished uploads, then finished files, and cleans up on close", async () => {
    let t = Date.now();
    const s = await school({ now: () => t });
    await store(s, data);
    const { session } = await (await start(s, await token("upload", randomHex(16)), data)).json();
    t += 16 * 60_000;
    await s.sweep();
    assert.equal((await readdir(s.folder)).length, 1);
    await refused(put(s, session, 0, data), 404, /no such upload/);
    t += 45 * 60_000;
    await s.sweep();
    assert.deepEqual(await readdir(s.folder), []);
    await s.close();
    assert.equal(existsSync(s.folder), false);
  });
});

describe("cross-origin rules", () => {
  it("answers one exact origin, never *", async () => {
    const s = await school();
    const preflight = (origin) => fetch(`${s.url}/uploads`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "PUT" } });
    const ok = await preflight(ORIGIN);
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get("access-control-allow-origin"), ORIGIN);
    for (const origin of ["https://evil.example", `${ORIGIN}.evil.example`, "null", "http://website.example"]) {
      const res = await preflight(origin);
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
      await refused(start(s, await token("upload", randomHex(16)), data, origin), 403, /origin/);
    }
    await assert.rejects(createSchoolServer({ serverId: "a", publicJwk: keys.publicJwk, allowedOrigin: "*" }), /exact allowed origin/);
  });
});

describe("the website's signer", () => {
  it("signs only with the test code and picks new file ids itself", async () => {
    const s = await school();
    const site = await createSite({ TEST_CODE: "GOODCODE", PRIVATE_JWK: keys.privateJwk, SERVER_ID: "school-A", SERVER_URL: s.url });
    open.push(site);
    const url = `http://127.0.0.1:${await site.listen(0)}`;
    const post = (path, body) => fetch(url + path, { method: "POST", body: JSON.stringify(body) });
    await refused(post("/api/sign", { code: "BADCODE", action: "upload" }), 401, /wrong test code/);
    await refused(post("/api/probe", {}), 401, /wrong test code/);
    const mine = "0".repeat(32);
    const signed = await (await post("/api/sign", { code: "goodcode", action: "upload", file: mine })).json();
    assert.notEqual(signed.file, mine);
    assert.equal((await start(s, signed.token, data)).status, 201);
    assert.equal((await (await post("/api/probe", { code: "GOODCODE" })).json()).reachable, true);
    assert.equal((await fetch(`${url}/../tokens.mjs`)).status, 404);
  });
});
