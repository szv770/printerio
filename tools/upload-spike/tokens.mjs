// Signed links: base64url(JSON claims) "." base64url(Ed25519 signature). Web APIs only, so the signer can run in a Cloudflare Worker.
// The website signs with the private key; the school server only ever gets the public key.

export const TOKEN_SECONDS = 300;
export const CLOCK_SLACK_SECONDS = 120;
export const ACTIONS = ["upload", "view", "delete"];

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Strict: only the one canonical spelling is accepted, so no edited token decodes to the same bytes. */
function unb64(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("not base64url");
  const bytes = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  if (b64(bytes) !== text) throw new Error("not canonical");
  return bytes;
}

export const randomHex = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function generateKeys() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  return {
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
    publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
  };
}

export const importPrivateKey = (jwk) => crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);

export function importPublicKey(jwk) {
  if (jwk.d) throw new Error("the school server must be given the public key only");
  return crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
}

export async function signToken(privateKey, { server, file, action }, nowSeconds = Math.floor(Date.now() / 1000), ttl = TOKEN_SECONDS) {
  const body = b64(enc.encode(JSON.stringify({ aud: server, file, act: action, exp: nowSeconds + ttl, jti: randomHex(16) })));
  return `${body}.${b64(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, enc.encode(body)))}`;
}

/** Returns the claims, or throws an Error whose message says why the link is refused. */
export async function verifyToken(publicKey, token, { server, file, action }, nowSeconds = Math.floor(Date.now() / 1000)) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 2 || token.length > 2000) throw new Error("bad link");
  let claims;
  try {
    const ok = await crypto.subtle.verify({ name: "Ed25519" }, publicKey, unb64(parts[1]), enc.encode(parts[0]));
    if (!ok) throw new Error("signature");
    claims = JSON.parse(new TextDecoder().decode(unb64(parts[0])));
  } catch {
    throw new Error("bad signature");
  }
  if (claims.aud !== server) throw new Error("link is for another server");
  if (claims.file !== file) throw new Error("link is for another file");
  if (claims.act !== action) throw new Error("link is for another action");
  if (!Number.isFinite(claims.exp) || nowSeconds > claims.exp + CLOCK_SLACK_SECONDS) throw new Error("link has expired");
  if (claims.exp > nowSeconds + TOKEN_SECONDS + CLOCK_SLACK_SECONDS) throw new Error("link lasts too long");
  if (typeof claims.jti !== "string") throw new Error("bad link");
  return claims;
}
