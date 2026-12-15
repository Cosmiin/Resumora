import { describe, expect, it } from "vitest";
import {
  applyShorten, bulletIssues, capBullets, emptyCv, fixDiacritics, hasCedilla, MAX_ROLE_BULLETS, relevance, romanianDiacritics, shortenSteps,
  type CvContent, type Experience, type JobExtraction, type MatchLabel,
} from "./index.ts";

function role(id: string, lines: string[], dates: Partial<Pick<Experience, "startDate" | "endDate" | "current">> = {}): Experience {
  return {
    id, company: `Company ${id}`, title: `Title ${id}`, location: "", startDate: "2020-01", endDate: "2021-01", current: false, description: "",
    bullets: lines.map((text, i) => ({ id: `${id}-b${i + 1}`, text })), notes: [], ...dates,
  };
}
function cvWith(experience: Experience[], extra: Partial<CvContent> = {}): CvContent {
  return { ...emptyCv("en"), experience, ...extra };
}
const job = (over: Partial<JobExtraction> = {}): JobExtraction => ({
  title: "Data Analyst", company: null, location: null, workMode: "unknown", employmentType: "unknown", seniority: "mid", salary: null,
  summary: "", responsibilities: [], requirements: [], benefits: [], applyBy: null, isJobPosting: true, ...over,
});
const ids = (cv: CvContent, roleId: string) => cv.experience.find((r) => r.id === roleId)!.bullets.map((b) => b.id);

describe("bulletIssues", () => {
  it("names the roles with no line and with more than four, and counts only lines with text", () => {
    const cv = cvWith([role("a", []), role("b", ["1", "2", "3", "4", "5"]), role("c", ["1", "2", "3", "4", " "]), role("d", ["1"])]);
    expect(bulletIssues(cv)).toEqual([
      { roleId: "a", list: "experience", lines: 0, issue: "none" },
      { roleId: "b", list: "experience", lines: 5, issue: "many" },
    ]);
  });
});

describe("relevance", () => {
  it("ranks a line that names the ad's keyword above one that does not, in a Romanian ad with English terms", () => {
    const cv = cvWith([role("a", [
      "Am organizat ședințele săptămânale ale echipei",
      "Am construit rapoarte în Power BI pentru conducere",
      "Am scris interogări SQL pentru raportare financiară",
    ])], { locale: "ro" });
    const rank = relevance(cv, { job: job({ keywords: ["SQL", "Power BI", "raportare financiară"] }) });
    expect(rank.get("a-b3")!).toBeGreaterThan(rank.get("a-b2")!);
    expect(rank.get("a-b2")!).toBeGreaterThan(rank.get("a-b1")!);
  });

  it("counts a keyword whatever its case or diacritics, but not inside another word", () => {
    const cv = cvWith([role("a", ["Raportare financiara lunara", "Am folosit Javascript zilnic", "Am scris cod Java"])]);
    const rank = relevance(cv, { job: job({ keywords: ["raportare financiară", "Java"] }) });
    expect(rank.get("a-b1")!).toBeGreaterThan(rank.get("a-b2")!);
    expect(rank.get("a-b3")!).toBeGreaterThan(rank.get("a-b2")!);
  });

  it("counts a keyword written with a hyphen or together as the ad's words", () => {
    const cv = cvWith([role("a", ["Wrote the weekly notes", "Built Power-BI reports for sales", "Kept PowerBI dashboards current"])]);
    const rank = relevance(cv, { job: job({ keywords: ["Power BI"] }) });
    expect(rank.get("a-b2")!).toBeGreaterThan(rank.get("a-b1")! + 5);
    expect(rank.get("a-b3")!).toBeGreaterThan(rank.get("a-b1")! + 5);
  });

  it("puts a line the score quoted as evidence for a must-have first", () => {
    const cv = cvWith([role("a", ["Led the weekly planning", "Handled supplier contracts end to end", "Wrote reports"])]);
    const labels: MatchLabel[] = [{ ref: "r0", kind: "requirement", status: "met", evidence: "supplier contracts", inferred: false }];
    const rank = relevance(cv, { job: job({ requirements: [{ text: "Vendor management", kind: "must", category: "experience" }] }), score: { labels } });
    expect([...rank.entries()].sort((x, y) => y[1] - x[1])[0]![0]).toBe("a-b2");
  });

  it("without a job, prefers the stronger line, then a line with a number, then the earlier one", () => {
    const cv = cvWith([role("a", ["Answered tickets", "Cut response time by 30%", "Trained new colleagues", "Kept the wiki"])]);
    const rank = relevance(cv, { strength: new Map([["a-b4", 100]]) });
    const order = [...rank.entries()].sort((x, y) => y[1] - x[1]).map(([id]) => id);
    expect(order).toEqual(["a-b4", "a-b2", "a-b1", "a-b3"]);
  });
});

describe("capBullets", () => {
  it("keeps the four most relevant lines of a role, in the order the person wrote them", () => {
    const cv = cvWith([role("a", ["one", "two", "three", "four", "five", "six"]), role("b", ["one", "two"])]);
    const rank = new Map([["a-b1", 1], ["a-b2", 9], ["a-b3", 0], ["a-b4", 5], ["a-b5", 7], ["a-b6", 8]]);
    const { cv: capped, cut } = capBullets(cv, rank);
    expect(ids(capped, "a")).toEqual(["a-b2", "a-b4", "a-b5", "a-b6"]);
    expect(cut.map((c) => [c.roleId, c.bullet.id, c.index])).toEqual([["a", "a-b1", 0], ["a", "a-b3", 2]]);
    expect(ids(capped, "b")).toEqual(["b-b1", "b-b2"]);
    expect(bulletIssues(capped)).toEqual([]);
  });

  it("returns the same CV when no role is over the limit, and caps volunteering roles too", () => {
    const short = cvWith([role("a", ["1", "2", "3", "4"])]);
    expect(capBullets(short, new Map()).cv).toBe(short);
    const cv = cvWith([], { volunteering: [role("v", ["1", "2", "3", "4", "5"])] });
    expect(capBullets(cv, new Map()).cv.volunteering[0]!.bullets).toHaveLength(MAX_ROLE_BULLETS);
  });

  it("with equal relevance keeps the first four", () => {
    const cv = cvWith([role("a", ["1", "2", "3", "4", "5"])]);
    expect(ids(capBullets(cv, new Map()).cv, "a")).toEqual(["a-b1", "a-b2", "a-b3", "a-b4"]);
  });
});

describe("shortenSteps", () => {
  const cv = cvWith([
    role("new", ["n1", "n2", "n3"], { startDate: "2022-01", endDate: "", current: true }),
    role("mid", ["m1", "m2"], { startDate: "2018-01", endDate: "2021-12" }),
    role("old", ["o1", "o2"], { startDate: "2012-01", endDate: "2017-12" }),
    role("oldest", ["x1"], { startDate: "2008-01", endDate: "2011-12" }),
  ], { basics: { ...emptyCv().basics, summary: "First sentence. Second sentence. Third sentence. Fourth one." } });
  const rank = new Map([["n1", 5], ["n2", 1], ["n3", 3], ["m1", 4], ["m2", 2], ["o1", 2], ["o2", 2], ["x1", 9]].map(([id, value]) => {
    const [, role, n] = /^(\w)(\d)$/.exec(id as string)!;
    const roleId = { n: "new", m: "mid", o: "old", x: "oldest" }[role!]!;
    return [`${roleId}-b${n}`, value as number] as const;
  }));
  const steps = shortenSteps(cv, rank);

  it("leaves out lines first, then the oldest roles, then shortens the summary", () => {
    const kinds = steps.map((step) => step.kind);
    const lastLine = kinds.lastIndexOf("line");
    const firstRole = kinds.indexOf("role");
    expect(lastLine).toBeLessThan(firstRole);
    expect(kinds.at(-1)).toBe("summary");
    expect(steps.filter((step) => step.kind === "role").map((step) => step.roleId)).toEqual(["oldest"]);
  });

  it("starts with the least relevant line, an older role's before a newer role's at the same relevance", () => {
    // n2 is the least relevant (1) but stands in the newest role, which keeps its lines longer than older ones.
    const lines = steps.flatMap((step) => (step.kind === "line" ? [step.bulletId] : []));
    expect(lines.slice(0, 2).sort()).toEqual(["new-b2", "old-b2"]);
    expect(lines.indexOf("old-b2")).toBeLessThan(lines.indexOf("mid-b2"));
  });

  it("never leaves a kept role without a line, and keeps the three newest roles", () => {
    const short = applyShorten(cv, steps);
    expect(short.experience.map((r) => r.id)).toEqual(["new", "mid", "old"]);
    for (const r of short.experience) expect(r.bullets.length).toBe(1);
    expect(short.experience[0]!.bullets[0]!.id).toBe("new-b1");
    expect(short.basics.summary).toBe("First sentence. Second sentence.");
  });

  it("applies only the steps given, and leaves the CV it was given alone", () => {
    const some = applyShorten(cv, steps.slice(0, 1));
    expect(some.experience.flatMap((r) => r.bullets).length).toBe(7);
    expect(cv.experience.flatMap((r) => r.bullets).length).toBe(8);
  });

  it("leaves the lighter sections for last: items hidden from the end, volunteering and projects taken out", () => {
    const full = cvWith([role("a", ["one"])], {
      interests: [{ id: "i1", name: "Chess" }, { id: "i2", name: "Hiking" }],
      courses: [{ id: "c1", name: "SQL", provider: "", date: "" }, { id: "c2", name: "Old", provider: "", date: "", hidden: true }],
      volunteering: [role("v", ["helped", "taught"])],
      projects: [{ ...role("p", ["built"]), url: "" }],
    });
    const all = shortenSteps(full, new Map());
    expect(all.map((step) => (step.kind === "item" ? `${step.section}:${step.id}` : step.kind))).toEqual(
      ["line", "interests:i2", "interests:i1", "courses:c1", "volunteering:v", "projects:p"]);
    const short = applyShorten(full, all);
    expect(short.interests.every((item) => item.hidden)).toBe(true);
    expect(short.courses.every((item) => item.hidden)).toBe(true);
    expect(short.volunteering).toEqual([]);
    expect(short.projects).toEqual([]);
    expect(short.experience[0]!.bullets).toHaveLength(1);
  });
});

describe("Romanian diacritics", () => {
  it("turns the cedilla letters into the comma-below ones", () => {
    expect(romanianDiacritics("Şef de secţie în Timişoara, soluţii")).toBe("Șef de secție în Timișoara, soluții");
    expect(hasCedilla("soluţii")).toBe(true);
    expect(hasCedilla("soluții și ținte")).toBe(false);
    // The same letters written as a plain letter and a combining cedilla.
    expect(romanianDiacritics("şi ţara")).toBe("și țara");
    expect("şţŞŢ".split("").every(hasCedilla)).toBe(true);
    expect(romanianDiacritics("şţŞŢ")).toBe("șțȘȚ");
  });

  it("fixes the prose of a Romanian CV and leaves names, employers and other languages alone", () => {
    const cv = cvWith([{ ...role("a", ["Am condus o echipă de 5 ingineri şi am redus costurile"]), company: "Şişecam", title: "Inginer şef" }], {
      locale: "ro", basics: { ...emptyCv().basics, fullName: "Şerban Ţuţea", summary: "Specialist în achiziţii" },
    });
    const fixed = fixDiacritics(cv);
    expect(fixed.experience[0]!.bullets[0]!.text).toBe("Am condus o echipă de 5 ingineri și am redus costurile");
    expect(fixed.experience[0]!.title).toBe("Inginer șef");
    expect(fixed.basics.summary).toBe("Specialist în achiziții");
    expect(fixed.experience[0]!.company).toBe("Şişecam");
    expect(fixed.basics.fullName).toBe("Şerban Ţuţea");
    const english = { ...cv, locale: "en" as const };
    expect(fixDiacritics(english)).toBe(english);
  });

  it("returns the same CV when there is nothing to fix", () => {
    const cv = cvWith([role("a", ["Am condus o echipă și am redus costurile"])], { locale: "ro" });
    expect(fixDiacritics(cv)).toBe(cv);
  });
});
