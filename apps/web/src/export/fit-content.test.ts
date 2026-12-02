import { describe, expect, it, vi } from "vitest";
import { emptyCv, type CvContent, type Experience, type JobExtraction, type ShortenStep } from "@resumora/shared";
import { fewestSteps, leftOut, missingFrom, outgoing } from "./fit-content.ts";

describe("fewestSteps", () => {
  /** A CV that is `over` pages too long until at least `needed` steps are left out. */
  const pagesWith = (needed: number) => vi.fn(async (n: number) => (n >= needed ? 2 : 3));

  it.each([1, 2, 7, 13, 20])("finds that %s of 20 steps are needed, in a handful of renders", async (needed) => {
    const render = pagesWith(needed);
    expect(await fewestSteps(20, render, 2)).toEqual({ applied: needed, pages: 2, fits: true });
    // Halving 20 steps: the whole list once, then at most five more.
    expect(render.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("says so when even every step leaves the CV too long", async () => {
    const render = vi.fn(async () => 3);
    expect(await fewestSteps(8, render, 2)).toEqual({ applied: 8, pages: 3, fits: false });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("with no steps to try, reports the CV as it is", async () => {
    expect(await fewestSteps(0, async () => 4, 2)).toEqual({ applied: 0, pages: 4, fits: false });
  });
});

function role(id: string, lines: string[], over: Partial<Experience> = {}): Experience {
  return { id, company: `Company ${id}`, title: `Title ${id}`, location: "", startDate: "2020-01", endDate: "2021-01", current: false, description: "",
    bullets: lines.map((text, i) => ({ id: `${id}-b${i + 1}`, text })), notes: [], ...over };
}
const cvWith = (experience: Experience[], extra: Partial<CvContent> = {}): CvContent => ({ ...emptyCv("en"), experience, ...extra });
const job = (keywords: string[]): JobExtraction => ({
  title: "Analyst", company: null, location: null, workMode: "unknown", employmentType: "unknown", seniority: "mid", salary: null,
  summary: "", responsibilities: [], requirements: [], benefits: [], applyBy: null, isJobPosting: true, keywords,
});

describe("outgoing", () => {
  it("gives a file at most four lines a role, the ones that fit the job best, and the steps a 2-page fit may still use", () => {
    const cv = cvWith([role("a", ["Kept the wiki", "Built SQL reports", "Ran standups", "Wrote SQL checks", "Planned sprints", "Tuned SQL queries"]), role("b", ["One line"])]);
    const out = outgoing(cv, job(["SQL"]));
    // Three lines name the keyword; the fourth place goes to the earliest of the rest.
    expect(out.content.experience[0]!.bullets.map((line) => line.id)).toEqual(["a-b1", "a-b2", "a-b4", "a-b6"]);
    expect(out.capped.map((step) => step.kind === "line" && step.bulletId)).toEqual(["a-b3", "a-b5"]);
    expect(out.steps.filter((step) => step.kind === "line")).toHaveLength(3);
    // The CV it was given is the person's: untouched.
    expect(cv.experience[0]!.bullets).toHaveLength(6);
  });

  it("leaves a CV within the rules as it is, with or without a job", () => {
    const cv = cvWith([role("a", ["One", "Two"])]);
    expect(outgoing(cv, null).content).toBe(cv);
    expect(outgoing(cv, null).capped).toEqual([]);
  });

  it("writes a Romanian CV with the comma-below letters", () => {
    const cv = cvWith([role("a", ["Am pregătit soluţii şi rapoarte"])], { locale: "ro" });
    expect(outgoing(cv, null).content.experience[0]!.bullets[0]!.text).toBe("Am pregătit soluții și rapoarte");
  });
});

describe("leftOut", () => {
  const before = cvWith([role("new", ["n1", "n2", "n3"], { current: true, endDate: "" }), role("old", ["o1"])],
    { basics: { ...emptyCv().basics, summary: "One. Two. Three." }, interests: [{ id: "i1", name: "Chess" }] });

  it("names what the steps left out: lines by role, whole roles, the shorter summary, lighter items", () => {
    const steps: ShortenStep[] = [
      { kind: "line", list: "experience", roleId: "new", bulletId: "new-b3" },
      { kind: "line", list: "experience", roleId: "new", bulletId: "new-b2" },
      { kind: "role", roleId: "old" },
      { kind: "summary", text: "One. Two." },
      { kind: "item", section: "interests", id: "i1" },
    ];
    expect(leftOut(before, steps)).toEqual({
      lines: [{ roleId: "new", role: "Title new · Company new", texts: ["n2", "n3"] }],
      roles: ["Title old · Company old"],
      summary: true,
      items: 1,
      count: 5,
    });
  });

  it("is empty when nothing was left out", () => {
    expect(leftOut(before, [])).toEqual({ lines: [], roles: [], summary: false, items: 0, count: 0 });
  });
});

describe("missingFrom", () => {
  const own = cvWith([role("new", ["n1", "n2", "n3", " "]), role("mid", ["m1"]), role("old", ["o1"])]);

  it("names the lines and the whole roles a copy no longer shows, in the person's own wording", () => {
    const copy = cvWith([role("new", ["n1 reworded", "n3"]), role("mid", ["m1"])]);
    // The copy kept the ids of the lines it reworded: only a line that is gone counts, and a blank one never does.
    copy.experience[0]!.bullets = [{ id: "new-b1", text: "n1 reworded" }, { id: "new-b3", text: "n3" }];
    expect(missingFrom(own, copy)).toEqual({
      lines: [{ roleId: "new", role: "Title new · Company new", texts: ["n2"] }],
      roles: ["Title old · Company old"],
      summary: false, items: 0, count: 2,
    });
  });

  it("is empty for a copy that shows everything", () => {
    expect(missingFrom(own, own).count).toBe(0);
  });
});
