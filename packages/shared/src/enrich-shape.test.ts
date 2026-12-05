import { describe, expect, it } from "vitest";
import type { Experience } from "./cv.ts";
import { fingerprint } from "./enrich.ts";
import { applyChanges, type Change } from "./enrich-shape.ts";

const role = (texts: string[], over: Partial<Experience> = {}): Experience => ({
  id: "r1", company: "Vevol Media", title: "Ecommerce Specialist", location: "Dublin", startDate: "2024-01", endDate: "2026-01",
  current: false, description: "", notes: [], bullets: texts.map((text, i) => ({ id: `b${i + 1}`, text })), ...over,
});
describe("applyChanges", () => {
  const base = role(["One", "Two", "Three"]);

  it("replaces a line's text, removes a line and appends a new one with the change's id", () => {
    const changes: Change[] = [
      { id: "c1", kind: "bullet", bulletId: "b1", text: "One and two" },
      { id: "c2", kind: "remove", bulletId: "b2" },
      { id: "new-1", kind: "new", text: "Four" },
    ];
    expect(applyChanges(base, changes).bullets).toEqual([
      { id: "b1", text: "One and two" }, { id: "b3", text: "Three" }, { id: "new-1", text: "Four" },
    ]);
  });

  it("reorders lines, keeping ids it doesn't name after the named ones, and never touches the description", () => {
    const out = applyChanges(base, [
      { id: "o", kind: "order", ids: ["b3", "nope", "b1"] },
    ]);
    expect(out.description).toBe(base.description);
    expect(out.bullets.map((b) => b.id)).toEqual(["b3", "b1", "b2"]);
  });

  it("names a line once even when an order change repeats it", () => {
    expect(applyChanges(base, [{ id: "o", kind: "order", ids: ["b2", "b2", "b1"] }]).bullets.map((b) => b.id)).toEqual(["b2", "b1", "b3"]);
  });

  it("ignores changes to lines that don't exist and leaves the input untouched", () => {
    const before = structuredClone(base);
    const out = applyChanges(base, [{ id: "x", kind: "bullet", bulletId: "zz", text: "?" }, { id: "y", kind: "remove", bulletId: "zz" }]);
    expect(out.bullets).toEqual(base.bullets);
    expect(base).toEqual(before);
  });

  it("gives the same fingerprint every time for the same changes", () => {
    const changes: Change[] = [{ id: "new-1", kind: "new", text: "Four" }, { id: "o", kind: "order", ids: ["new-1"] }];
    expect(fingerprint(applyChanges(base, changes), "en")).toBe(fingerprint(applyChanges(base, changes), "en"));
  });
});
