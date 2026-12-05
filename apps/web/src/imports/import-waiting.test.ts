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

  it("moves the scoring share on by each role done, and never past the end of the role it waits on", () => {
    const at = (done: number, elapsed: number) => waitPercent("scoring", elapsed, { done, total: 4 });
    expect(at(0, 0)).toBe(75);
    expect(at(1, 5_000)).toBeGreaterThan(at(1, 0));
    expect(at(2, 0)).toBe(Math.round(75 + 23 * 0.5));
    expect(at(2, 10 * 60_000)).toBeLessThanOrEqual(Math.round(75 + 23 * 0.75));
    expect(at(4, 0)).toBe(98);
  });
});
