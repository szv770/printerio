// printio-watch: every five minutes, one look for trouble at each school (docs/early-warnings.md).
import { DurableObject } from "cloudflare:workers";
import { Client } from "pg";
import { look, type Counts, type Reach } from "./look.ts";

export interface Env {
  HYPERDRIVE: Hyperdrive;
  EMAIL: SendEmail;
  WATCH: DurableObjectNamespace<Watch>;
  ALERT_FROM: string;
  DASHBOARD_URL: string;
  // Secrets.
  ALERT_EMAIL: string;
  TYPESAFE_API_KEY?: string;
  JEV_URL?: string; // local tests only
  TEST_CLOCK?: string; // local tests only: take the mail hours from the trigger's time
}

/** One object by one name, so two looks never overlap. */
export class Watch extends DurableObject<Env> {
  private current?: Promise<Counts>;

  look(scheduledTime: number): Promise<Counts> {
    this.current ??= this.runOnce(scheduledTime).finally(() => (this.current = undefined));
    return this.current;
  }

  private runOnce(scheduledTime: number): Promise<Counts> {
    const env = this.env;
    const now = Date.now();
    return look(
      {
        connect: async () => {
          // Hyperdrive verifies the database's certificate (setup.sh: verify-full with Supabase's CA).
          const client = new Client({ connectionString: env.HYPERDRIVE.connectionString, connectionTimeoutMillis: 8000, query_timeout: 10_000 });
          client.on("error", () => {});
          try {
            await client.connect();
          } catch (error) {
            await client.end().catch(() => {});
            throw error;
          }
          return client;
        },
        send: async (subject, text) => {
          if (!env.ALERT_EMAIL) throw new Error("the secret ALERT_EMAIL is not set");
          await env.EMAIL.send({ from: env.ALERT_FROM, to: env.ALERT_EMAIL, subject, text });
        },
        reach: {
          get: () => this.ctx.storage.get<Reach>("reach"),
          put: (value) => this.ctx.storage.put("reach", value),
          delete: async () => void (await this.ctx.storage.delete("reach")),
        },
        jevKey: env.TYPESAFE_API_KEY,
        jevUrl: env.JEV_URL,
        dashboard: env.DASHBOARD_URL,
      },
      now,
      env.TEST_CLOCK ? scheduledTime : now,
    );
  }
}

export default {
  async scheduled(controller, env) {
    const counts = await env.WATCH.getByName("look").look(controller.scheduledTime);
    console.log(JSON.stringify(counts)); // counts only
  },
} satisfies ExportedHandler<Env>;
