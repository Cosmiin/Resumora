import { describe, expect, it } from "vitest";
import { liftText, percentOf, shareOf } from "./lift-text.ts";

describe("what will raise the score, in plain words", () => {
  it("says a share instead of a count: 38 of 45 lines is most of them, about 85%", () => {
    expect(liftText({ kind: "results", count: 38, of: 45 })).toBe("Most of your lines (about 85%) don't show a result, like a number or what changed.");
  });

  it("speaks of roles for scale and tools", () => {
    expect(liftText({ kind: "tools", count: 2, of: 4 })).toBe("About half of your roles don't name the tools you used.");
  });

  it("keeps its own sentences for all of them and for just one", () => {
    expect(liftText({ kind: "results", count: 45, of: 45 })).toBe("No line shows a result, like a number or what changed.");
    expect(liftText({ kind: "concise", count: 1, of: 30 })).toBe("One of your lines is longer than a recruiter will read.");
  });

  it("names the bands and never rounds to 0% or 100%", () => {
    expect([shareOf(44, 45), shareOf(30, 45), shareOf(20, 45), shareOf(10, 45), shareOf(2, 45)]).toEqual(["almostAll", "most", "half", "some", "few"]);
    expect(percentOf(44, 45)).toBe(95);
    expect(percentOf(1, 60)).toBe(5);
  });
});
