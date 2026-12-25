import net from "node:net";

/** Rate limit for invite-code redemption / lookup (security review F13): stops
 *  guessing codes. Uses the existing DB-backed check_rate_limit() RPC; fails
 *  open on a database error like the other limiters. */
interface RpcClient {
  rpc(fn: "check_rate_limit", args: { p_key: string; p_max_count: number; p_window_seconds: number }): PromiseLike<{
    data: boolean | null;
    error: { message: string } | null;
  }>;
}

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_USER = 10;
const MAX_PER_IP = 30;

export async function checkInviteRateLimit(
  client: RpcClient,
  who: { userId?: string; ip?: string },
): Promise<boolean> {
  const buckets: Array<[string, number]> = [];
  if (who.userId) buckets.push([`invite_redeem:user:${who.userId}`, MAX_PER_USER]);
  if (who.ip) buckets.push([`invite_redeem:ip:${who.ip}`, ipLimit(who.ip, MAX_PER_IP)]);
  for (const [key, max] of buckets) {
    const { data, error } = await client.rpc("check_rate_limit", {
      p_key: key,
      p_max_count: max,
      p_window_seconds: WINDOW_SECONDS,
    });
    if (error) continue;
    if (data === false) return false;
  }
  return true;
}

export const UNKNOWN_IP = "unknown";

/**
 * The address to rate-limit on. The live site listens on 127.0.0.1 behind a Cloudflare tunnel, and Cloudflare sets
 * CF-Connecting-IP to the one address that connected to it. X-Forwarded-For is never used: Cloudflare appends to
 * whatever the visitor sent, so a visitor could choose a new "address" for every request. Without a valid header
 * (local development, a caller on the same computer) everyone shares one bucket, see ipLimit().
 */
export function clientIpFrom(headers: { get(name: string): string | null }): string {
  const value = headers.get("cf-connecting-ip")?.trim().toLowerCase() ?? "";
  if (!net.isIP(value)) return UNKNOWN_IP;
  return value.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, "$1");
}

/** The shared bucket holds everyone whose address is not known, so it gets ten times the room: still bounded, but one
 *  person cannot easily lock a whole school out (e.g. if Cloudflare's "Remove visitor IP headers" were switched on). */
export function ipLimit(ip: string, perAddress: number): number {
  return ip === UNKNOWN_IP ? perAddress * 10 : perAddress;
}
