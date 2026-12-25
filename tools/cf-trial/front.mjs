// Local test only: the Supabase-style front door (/auth/v1, /rest/v1 with CORS), a mail sink (mail.log) and the sign-in
// email template for GoTrue. Ports match stack.sh.
import net from "node:net";
import http from "node:http";
import { appendFileSync, readFileSync } from "node:fs";

const work = process.argv[2];
const template = new URL("../../docs/email-templates/magic-link.html", import.meta.url);

net.createServer((s) => {
  let data = false, buf = "", msg = "";
  s.on("error", () => {});
  s.write("220 local\r\n");
  s.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data) {
        if (l === ".") { data = false; appendFileSync(`${work}/mail.log`, `${msg}\n=====END=====\n`); msg = ""; s.write("250 ok\r\n"); }
        else msg += `${l}\n`;
      } else if (/^DATA/i.test(l)) { data = true; s.write("354 go\r\n"); }
      else if (/^QUIT/i.test(l)) s.end("221 bye\r\n");
      else s.write("250 ok\r\n");
    }
  });
}).listen(58325, "0.0.0.0");

http.createServer((_q, r) => { r.writeHead(200, { "content-type": "text/html" }); r.end(readFileSync(template)); }).listen(58326, "0.0.0.0");

http.createServer((req, res) => {
  const m = /^\/(auth|rest)\/v1(\/.*)?$/.exec(req.url ?? "");
  const cors = {
    "access-control-allow-origin": req.headers.origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "access-control-expose-headers": "*",
  };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  if (!m) { res.writeHead(404); return res.end(); }
  const up = http.request({ host: "127.0.0.1", port: m[1] === "auth" ? 58399 : 58398, path: m[2] || "/", method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode, { ...r.headers, ...cors });
    r.pipe(res);
  });
  up.on("error", () => { res.writeHead(502); res.end(); });
  req.pipe(up);
}).listen(58321, "127.0.0.1");
