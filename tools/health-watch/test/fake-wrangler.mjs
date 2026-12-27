#!/usr/bin/env node
// Stands in for wrangler when testing setup.sh: remembers what it was asked to do, in $FAKE_DIR.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
appendFileSync(`${dir}/calls.log`, `${args.join(" ")}\n`);
const file = `${dir}/secrets.json`;
const secrets = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
const command = args.slice(0, args.indexOf("-c")).join(" ");

if (command === "deploy") writeFileSync(`${dir}/deployed.jsonc`, readFileSync(args[args.indexOf("-c") + 1], "utf8"));
else if (command === "secret list") console.log(JSON.stringify(Object.keys(secrets()).map((name) => ({ name, type: "secret_text" })), null, 2));
else if (command === "secret bulk") writeFileSync(file, JSON.stringify({ ...secrets(), ...JSON.parse(readFileSync(0, "utf8")) }));
else {
  console.error(`fake wrangler: unexpected ${command}`);
  process.exit(2);
}
