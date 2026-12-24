import { DurableObject } from "cloudflare:workers";
import { findProblems, isStale, parseManifest, type LastGood, type Manifest } from "./checks.ts";

export interface Env {
  BUCKET: R2Bucket;
  EMAIL: SendEmail;
  BACKUP: DurableObjectNamespace<Backup>;
  WATCHDOG_CRON: string;
  ALERT_FROM: string;
  // Secrets, set in the dashboard. See docs/backup-restore.md.
  DATABASE_URL: string;
  AGE_RECIPIENT: string;
  ALERT_EMAIL: string;
  DB_CA_CERT?: string;
  DB_SSLMODE?: string; // local tests only
  HEARTBEAT_URL?: string;
}

const LAST_GOOD = "status/last-good.json";
const TIMEOUT_MS = 10 * 60 * 1000;

interface Result {
  key: string;
  bytes: number;
  manifest: Manifest;
  problems: string[];
  first: boolean;
}

async function readLastGood(env: Env): Promise<LastGood | null> {
  const object = await env.BUCKET.get(LAST_GOOD);
  return object ? await object.json<LastGood>() : null;
}

/** One container per run: start it, run backup.sh, take the encrypted bytes from stdout, destroy it. */
export class Backup extends DurableObject<Env> {
  private current?: Promise<Result>;

  run(): Promise<Result> {
    this.current ??= this.runOnce().finally(() => (this.current = undefined));
    return this.current;
  }

  private async runOnce(): Promise<Result> {
    const env = this.env;
    for (const name of ["DATABASE_URL", "AGE_RECIPIENT"] as const) {
      if (!env[name]) throw new Error(`the secret ${name} is not set`);
    }
    const container = this.ctx.container!;
    if (container.running) await container.destroy();
    // The image only sleeps (at most 15 minutes, so it cannot run up a bill); the work is the exec below.
    container.start({ image: container.images.base, instance: "basic", enableInternet: true });
    let data: ArrayBuffer;
    let log: string;
    try {
      const vars: Record<string, string> = { DATABASE_URL: env.DATABASE_URL, AGE_RECIPIENT: env.AGE_RECIPIENT };
      if (env.DB_CA_CERT) vars.DB_CA_CERT = env.DB_CA_CERT;
      if (env.DB_SSLMODE) vars.PGSSLMODE = env.DB_SSLMODE;
      const process = await container.exec(["bash", "/app/backup.sh"], { env: vars, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const output = await process.output();
      log = new TextDecoder().decode(output.stderr);
      if (output.exitCode !== 0) throw new Error(`the dump failed (exit ${output.exitCode}): ${log.slice(-1500)}`);
      data = output.stdout;
    } finally {
      await container.destroy();
    }

    const manifest = parseManifest(log);
    const last = await readLastGood(env);
    const problems = findProblems(manifest, data.byteLength, last);
    const at = new Date().toISOString();
    const name = `${at.slice(0, 19).replaceAll(":", "-")}Z${problems.length ? "-SUSPECT" : ""}.tar.age`;
    const key = `daily/${name}`;
    // Only row counts are stored beside the file, never names or other contents.
    const meta = { customMetadata: { rows: String(Object.values(manifest.tables).reduce((a, b) => a + b, 0)) } };
    await env.BUCKET.put(key, data, meta);
    await env.BUCKET.put(key.replace(/\.tar\.age$/, ".counts.json"), JSON.stringify({ at, problems, ...manifest }, null, 2));

    if (!problems.length) {
      const month = at.slice(0, 7);
      const have = await env.BUCKET.list({ prefix: `monthly/${month}`, limit: 1 });
      if (!have.objects.length) await env.BUCKET.put(`monthly/${name}`, data, meta);
      const good: LastGood = { at, key, bytes: data.byteLength, tables: manifest.tables };
      await env.BUCKET.put(LAST_GOOD, JSON.stringify(good));
    }
    return { key, bytes: data.byteLength, manifest, problems, first: !last };
  }
}

async function mail(env: Env, subject: string, text: string): Promise<void> {
  if (!env.ALERT_EMAIL) throw new Error("the secret ALERT_EMAIL is not set");
  await env.EMAIL.send({ from: env.ALERT_FROM, to: env.ALERT_EMAIL, subject: `Printio backup: ${subject}`, text });
}

const HELP = "What to do: docs/backup-restore.md, section 'When an email says something is wrong'.";

function summary(tables: Record<string, number>): string {
  return Object.entries(tables)
    .sort()
    .map(([table, rows]) => `${table}: ${rows}`)
    .join("\n");
}

async function backup(env: Env): Promise<void> {
  let result: Result;
  try {
    result = await env.BACKUP.getByName("nightly").run();
  } catch (error) {
    await mail(env, "FAILED, no copy tonight", `${error instanceof Error ? error.message : String(error)}\n\n${HELP}`);
    throw error; // also shows as a failed run in the dashboard
  }
  console.log(JSON.stringify({ key: result.key, bytes: result.bytes, problems: result.problems }));
  if (result.problems.length) {
    await mail(env, "CHECK NEEDED", `A file was saved (${result.key}). Restore tested: ${result.manifest.restore_tested ? "yes" : "NO"}. But:\n- ${result.problems.join("\n- ")}\n\n${HELP}`);
    throw new Error(`suspect backup: ${result.problems.join("; ")}`);
  }
  if (result.first) {
    await mail(env, "first copy saved", `${result.key}, ${result.bytes} bytes. Restore tested: yes.\n\n${summary(result.manifest.tables)}`);
  }
  if (env.HEARTBEAT_URL) await fetch(env.HEARTBEAT_URL).catch((e) => console.error("heartbeat failed", e));
}

async function watchdog(env: Env, now: Date): Promise<void> {
  const last = await readLastGood(env);
  if (isStale(last, now)) {
    await mail(env, "MISSED, no good copy in the last day", `Last good copy: ${last ? `${last.at} (${last.key})` : "none"}.\n\n${HELP}`);
  } else if (now.getUTCDay() === 0) {
    // A weekly "still fine". If this stops arriving on Sundays, something is wrong even though no alarm came.
    await mail(env, "weekly all-good", `Last copy ${last!.at}, ${last!.bytes} bytes. Restore tested: yes (every good copy is).\n\n${summary(last!.tables)}`);
  }
}

export default {
  async scheduled(controller, env) {
    // Any other schedule runs a backup, so a temporary trigger added in the dashboard works as "run now".
    if (controller.cron === env.WATCHDOG_CRON) await watchdog(env, new Date(controller.scheduledTime));
    else await backup(env);
  },
} satisfies ExportedHandler<Env>;
