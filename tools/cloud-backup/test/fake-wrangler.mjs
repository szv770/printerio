#!/usr/bin/env node
// Stands in for wrangler when testing setup.sh: remembers what it was asked to do, in $FAKE_DIR.
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
const command = args.filter((a) => !a.startsWith("--")).join(" ");
appendFileSync(`${dir}/calls.log`, `${args.join(" ")}\n`);
const file = (name) => `${dir}/${name}`;
const secrets = () => (existsSync(file("secrets.json")) ? JSON.parse(readFileSync(file("secrets.json"), "utf8")) : {});

if (command.startsWith("r2 bucket info")) process.exit(existsSync(file("bucket")) ? 0 : 1);
else if (command.startsWith("r2 bucket create")) {
  if (existsSync(file("bucket"))) process.exit(1); // the real one refuses a second time
  writeFileSync(file("bucket"), "");
} else if (/^r2 bucket (lifecycle|lock) set/.test(command)) {
  const json = args[args.indexOf("--file") + 1];
  JSON.parse(readFileSync(json, "utf8"));
  copyFileSync(json, file(`${args[2]}.json`));
} else if (command === "deploy") writeFileSync(file("deployed"), "");
else if (command === "secret list") {
  if (process.env.FAKE_LIST_FAILS) process.exit(1);
  console.log(JSON.stringify(Object.keys(secrets()).map((name) => ({ name, type: "secret_text" })), null, 2));
} else if (command === "secret bulk") {
  writeFileSync(file("secrets.json"), JSON.stringify({ ...secrets(), ...JSON.parse(readFileSync(0, "utf8")) }));
} else {
  console.error(`fake wrangler: unexpected ${command}`);
  process.exit(2);
}
