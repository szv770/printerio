import { describe, expect, it, vi } from "vitest";
import { checkInviteRateLimit, clientIpFrom, ipLimit, UNKNOWN_IP } from "./invite-rate-limit";

const from = (h: Record<string, string>) => clientIpFrom(new Headers(h));

describe("clientIpFrom", () => {
  it("believes cf-connecting-ip over anything a visitor can write", () => {
    expect(from({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1, 203.0.113.7", "x-vercel-forwarded-for": "2.2.2.2" })).toBe("203.0.113.7");
  });
  it("takes IPv6, lower-cased, and unwraps a mapped IPv4", () => {
    expect(from({ "cf-connecting-ip": " 2001:DB8::1 " })).toBe("2001:db8::1");
    expect(from({ "cf-connecting-ip": "::ffff:203.0.113.7" })).toBe("203.0.113.7");
  });
  it("gives one shared bucket, not a fresh one, when there is no valid header", () => {
    for (const h of [
      {},
      { "x-forwarded-for": "1.1.1.1" },
      { "x-vercel-forwarded-for": "2.2.2.2" },
      { "cf-connecting-ip": "1.1.1.1, 2.2.2.2" },
      { "cf-connecting-ip": "abc" },
      { "cf-connecting-ip": "" },
    ] as Record<string, string>[]) {
      expect(from(h)).toBe(UNKNOWN_IP);
    }
  });
});

describe("the shared unknown bucket", () => {
  it("gets a much higher ceiling, so it cannot lock a school out, but still has one", () => {
    expect(ipLimit("203.0.113.7", 30)).toBe(30);
    expect(ipLimit(UNKNOWN_IP, 30)).toBeGreaterThanOrEqual(300);
    expect(Number.isFinite(ipLimit(UNKNOWN_IP, 30))).toBe(true);
  });
  it("is what the invite limiter uses", async () => {
    const client = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }) };
    await checkInviteRateLimit(client, { ip: UNKNOWN_IP });
    expect(client.rpc.mock.calls[0]![1].p_max_count).toBeGreaterThanOrEqual(300);
  });
});
