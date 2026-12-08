import { describe, expect, it } from "vitest";
import { readBodyCapped } from "./read-capped";

function streamed(parts: number[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const n of parts) c.enqueue(new Uint8Array(n).fill(65));
      c.close();
    },
  });
  return new Request("http://x/", { method: "POST", body, duplex: "half" } as RequestInit);
}

describe("readBodyCapped", () => {
  it("returns the whole body when it fits", async () => {
    expect((await readBodyCapped(streamed([3, 4]), 7))?.length).toBe(7);
  });
  it("stops at the cap without a Content-Length", async () => {
    expect(await readBodyCapped(streamed([5, 5]), 7)).toBeNull();
  });
});
