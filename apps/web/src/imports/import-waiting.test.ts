import { describe, expect, it } from "vitest";
import { waitPercent } from "./ImportWaiting.tsx";

describe("waitPercent", () => {
  it("starts each stage where the last one ends, grows with time and never reaches the end of its share", () => {
    expect(waitPercent("reading", 0)).toBe(10);
    expect(waitPercent("reading", 10_000)).toBeGreaterThan(waitPercent("reading", 2_000));
    expect(waitPercent("reading", 10 * 60_000)).toBe(75);
    expect(waitPercent("scoring", 0)).toBe(75);
    expect(waitPercent("scoring", 10 * 60_000)).toBeLessThanOrEqual(98);
  });
});
