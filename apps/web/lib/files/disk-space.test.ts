import { describe, expect, it } from "vitest";
import { formatBytes, readDiskSpace, summarizeDiskSpace } from "./disk-space";

const GB = 1024 ** 3;
const reserve = 1 * GB;

describe("summarizeDiskSpace", () => {
  it("adds the drives and says ok with plenty free", () => {
    const s = summarizeDiskSpace(
      [
        { drive: "C:\\", freeBytes: 20 * GB, totalBytes: 237 * GB },
        { drive: "D:\\", freeBytes: 3.4 * GB, totalBytes: 100 * GB },
      ],
      reserve,
    );
    expect(s?.level).toBe("ok");
    expect(s?.text).toBe("23.4 GB free of 337 GB");
  });

  it("is low under 5 GB and critical within 1 GB of the reserve", () => {
    expect(summarizeDiskSpace([{ drive: "C:\\", freeBytes: 4 * GB, totalBytes: 100 * GB }], reserve)?.level).toBe("low");
    expect(summarizeDiskSpace([{ drive: "C:\\", freeBytes: 1.5 * GB, totalBytes: 100 * GB }], reserve)?.level).toBe("critical");
  });

  it("returns null when no drive could be read", () => {
    expect(summarizeDiskSpace([], reserve)).toBeNull();
    expect(summarizeDiskSpace([{ drive: "C:\\", freeBytes: Infinity, totalBytes: 0 }], reserve)).toBeNull();
  });

  it("formats small amounts in MB", () => {
    expect(formatBytes(512 * 1024 ** 2)).toBe("512 MB");
  });
});

describe("readDiskSpace", () => {
  it("reads the real drive of a root once, even when listed twice", async () => {
    const s = await readDiskSpace([process.cwd(), process.cwd()]);
    expect(s?.drives).toHaveLength(1);
    expect(s!.totalBytes).toBeGreaterThan(0);
  });
});
