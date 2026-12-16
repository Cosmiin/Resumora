import { describe, expect, it } from "vitest";
import { capBullets, emptyCv, relevance, type CvContent, type Experience, type JobExtraction } from "./index.ts";
import { adHash, cvHash, recruiterView, visibleTexts } from "./recruiter-view.ts";

function role(id: string, lines: string[], over: Partial<Experience> = {}): Experience {
  return {
    id, company: `Company ${id}`, title: `Title ${id}`, location: "", startDate: "2020-01", endDate: "2022-06", current: false, description: "",
    bullets: lines.map((text, i) => ({ id: `${id}-b${i + 1}`, text })), notes: [], ...over,
  };
}
const cvWith = (over: Partial<CvContent>): CvContent => ({ ...emptyCv("en"), ...over });
const job = (over: Partial<JobExtraction> = {}): JobExtraction => ({
  title: "Data Analyst", company: null, location: null, workMode: "unknown", employmentType: "unknown", seniority: "mid", salary: null,
  summary: "", responsibilities: [], requirements: [], benefits: [], applyBy: null, isJobPosting: true, ...over,
});
const unconfirmed = (text: string) => ({ kept: true, inferred: true, reviewed: false, text });

describe("recruiterView", () => {
  it("leaves out what a recruiter never receives: notes, facts, skipped marks, role descriptions, unclear skills, contact details", () => {
    const cv = cvWith({
      basics: { ...emptyCv("en").basics, fullName: "Ana Pop", email: "ana@example.com", location: "Cluj", titles: ["Data Analyst"] },
      experience: [role("r1", ["Shipped the payments API"], {
        description: "Scope: the payments platform",
        notes: [{ id: "n1", question: "Have you used Jira?", answer: "Yes, every sprint", via: ["type"], askedAt: "2026-12-01T10:00:00.000Z" }],
        facts: { items: ["Ran the Jira boards"], fromNotes: "n1", updatedAt: "2026-12-01T10:00:00.000Z" },
        skipped: ["tools"],
      })],
      volunteering: [role("v1", ["Ran the food bank shifts"], { description: "Coordinator of volunteers" })],
      projects: [{ ...role("p1", ["Wrote the budget export"]), description: "A budgeting app for families", url: "" }],
      unclearSkills: [{ id: "u1", name: "Synergy" }],
    });
    const view = recruiterView(cv);
    const texts = visibleTexts(view);
    expect(texts).toEqual(expect.arrayContaining(["Data Analyst", "Title r1", "Shipped the payments API", "Ran the food bank shifts", "A budgeting app for families"]));
    for (const hidden of ["Have you used Jira?", "Yes, every sprint", "Ran the Jira boards", "Scope: the payments platform", "Coordinator of volunteers",
      "Synergy", "Ana Pop", "ana@example.com", "Cluj"]) {
      expect(texts.join("\n")).not.toContain(hidden);
    }
    expect(view.experience[0]!.notes).toEqual([]);
    expect(view.experience[0]!.facts).toBeUndefined();
    expect(view.experience[0]!.skipped).toBeUndefined();
  });

  it("leaves out hidden items and every section the layout hides", () => {
    const cv = cvWith({
      courses: [{ id: "c1", name: "Hidden course", provider: "", date: "", hidden: true }, { id: "c2", name: "Shown course", provider: "", date: "" }],
      certifications: [{ id: "x1", name: "PMP", issuer: "PMI", date: "" }],
      technicalSkills: [{ id: "s1", name: "Excel" }],
      layout: { ...emptyCv("en").layout, hidden: ["certifications", "skills"] },
    });
    const view = recruiterView(cv);
    const texts = visibleTexts(view);
    expect(texts).toContain("Shown course");
    expect(texts).not.toContain("Hidden course");
    expect(texts).not.toContain("PMP");
    expect(texts).not.toContain("Excel");
    expect(view.certifications).toEqual([]);
    expect(view.technicalSkills).toEqual([]);
  });

  it("keeps the four lines of a role that the exported CV keeps", () => {
    const cv = cvWith({ experience: [role("r1", ["Kept the wiki", "Answered tickets", "Ran stand-ups", "Wrote notes", "Built SQL reports", "Tuned SQL queries"])] });
    const forJob = job({ keywords: ["SQL"] });
    const kept = capBullets(cv, relevance(cv, { job: forJob })).cv.experience[0]!.bullets.map((line) => line.id);
    const view = recruiterView(cv, { job: forJob });
    expect(view.experience[0]!.bullets.map((line) => line.id)).toEqual(kept);
    expect(kept).toHaveLength(4);
    expect(kept).toEqual(expect.arrayContaining(["r1-b5", "r1-b6"]));
  });

  describe("on a tailored copy", () => {
    const base = cvWith({
      basics: { ...emptyCv("en").basics, titles: ["Data Analyst"], summary: "Analyst with five years in retail." },
      experience: [role("r1", ["Ran weekly reports", "Trained new staff"])],
      technicalSkills: [{ id: "s1", name: "Excel" }],
    });
    const tailored = (): CvContent => cvWith({
      basics: { ...base.basics, titles: ["Senior BI Analyst"], summary: "Analyst with five years in retail. Fluent in SQL and Python." },
      experience: [{ ...role("r1", ["Built weekly Power BI reports for sales", "Trained new staff"]),
        bullets: [{ id: "r1-b1", text: "Built weekly Power BI reports for sales" }, { id: "r1-b2", text: "Trained new staff" },
          { id: "new-bullet:r1:0", text: "Automated the data pipelines" }] }],
      technicalSkills: [{ id: "s1", name: "Excel" }, { id: "s8", name: "Docker" }, { id: "s9", name: "Kubernetes" }],
    });
    const review = () => ({
      experience: { "r1-b1": unconfirmed("Built weekly Power BI reports for sales"), "new-bullet:r1:0": unconfirmed("Automated the data pipelines") },
      summary: {
        summary: { kept: true, inferred: false, reviewed: false, text: "Analyst with five years in retail. Fluent in SQL and Python." },
        "summary#0": unconfirmed("Fluent in SQL and Python."),
      },
      skills: { "new-skill:Kubernetes": unconfirmed("Kubernetes"), "new-skill:Docker": { ...unconfirmed("Docker"), reviewed: true } },
      layout: { headline: unconfirmed("Senior BI Analyst") },
    });

    it("counts no AI change the person has not confirmed", () => {
      const view = recruiterView(tailored(), { review: review(), baseSnapshot: base });
      expect(view.experience[0]!.bullets).toEqual([{ id: "r1-b1", text: "Ran weekly reports" }, { id: "r1-b2", text: "Trained new staff" }]);
      expect(view.basics.summary).toBe("Analyst with five years in retail.");
      expect(view.basics.titles).toEqual(["Data Analyst"]);
      expect(view.technicalSkills.map((skill) => skill.name)).toEqual(["Excel", "Docker"]);
    });

    it("counts a change once the person confirmed it", () => {
      const confirmed = review();
      confirmed.experience["r1-b1"] = { ...confirmed.experience["r1-b1"], reviewed: true };
      const view = recruiterView(tailored(), { review: confirmed, baseSnapshot: base });
      expect(view.experience[0]!.bullets[0]!.text).toBe("Built weekly Power BI reports for sales");
    });

    it("puts back the Base summary for an unconfirmed summary with no guesses of its own", () => {
      const view = recruiterView(tailored(), {
        review: { summary: { summary: unconfirmed("Analyst with five years in retail. Fluent in SQL and Python.") } }, baseSnapshot: base,
      });
      expect(view.basics.summary).toBe("Analyst with five years in retail.");
    });

    it("leaves a skill the Base CV already has, whatever its case", () => {
      const view = recruiterView(tailored(), { review: { skills: { "new-skill:excel": unconfirmed("excel") } }, baseSnapshot: base });
      expect(view.technicalSkills.map((skill) => skill.name)).toContain("Excel");
    });

    it("keeps the person's own text on a line they edited after the change", () => {
      const cv = tailored();
      cv.experience[0]!.bullets[0]!.text = "Built weekly sales reports in Excel";
      const view = recruiterView(cv, { review: review(), baseSnapshot: base });
      expect(view.experience[0]!.bullets[0]!.text).toBe("Built weekly sales reports in Excel");
    });

    it("undoes nothing without the review and the Base CV", () => {
      const view = recruiterView(tailored());
      expect(view.experience[0]!.bullets[0]!.text).toBe("Built weekly Power BI reports for sales");
      expect(view.technicalSkills.map((skill) => skill.name)).toContain("Kubernetes");
    });

    it("never changes the CV it reads", () => {
      const cv = tailored();
      const before = structuredClone(cv);
      recruiterView(cv, { review: review(), baseSnapshot: base, job: job({ keywords: ["SQL"] }) });
      expect(cv).toEqual(before);
    });
  });
});

describe("visibleTexts", () => {
  it("reads the titles first, then the sections in a fixed order whatever the layout says", () => {
    const cv = cvWith({
      basics: { ...emptyCv("en").basics, titles: ["Data Analyst"], summary: "Five years in retail." },
      experience: [role("r1", ["Ran weekly reports"])],
      technicalSkills: [{ id: "s1", name: "Excel" }],
    });
    const texts = visibleTexts(cv);
    expect(texts.slice(0, 2)).toEqual(["Data Analyst", "Five years in retail."]);
    const moved = { ...cv, layout: { ...cv.layout, order: [...cv.layout.order].reverse() } };
    expect(visibleTexts(moved)).toEqual(texts);
    expect(texts).not.toContain("");
  });
});

describe("cvHash", () => {
  const cv = () => cvWith({
    basics: { ...emptyCv("en").basics, titles: ["Data Analyst"] },
    experience: [role("r1", ["Ran weekly reports"], {
      notes: [{ id: "n1", question: "Which tools?", answer: "Excel", via: ["type"], askedAt: "2026-12-01T10:00:00.000Z" }],
    })],
  });

  it("is the same for the same view, as 16 hex characters", () => {
    expect(cvHash(recruiterView(cv()))).toBe(cvHash(recruiterView(cv())));
    expect(cvHash(recruiterView(cv()))).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes with a line the recruiter reads, and with a role's dates", () => {
    const line = cv();
    line.experience[0]!.bullets[0]!.text = "Ran daily reports";
    expect(cvHash(recruiterView(line))).not.toBe(cvHash(recruiterView(cv())));
    const ended = cv();
    ended.experience[0]!.endDate = "2024-06";
    expect(cvHash(recruiterView(ended))).not.toBe(cvHash(recruiterView(cv())));
  });

  it("stays the same when only a note or the section order changes", () => {
    const noted = cv();
    noted.experience[0]!.notes[0]!.answer = "Excel and Power BI";
    expect(cvHash(recruiterView(noted))).toBe(cvHash(recruiterView(cv())));
    const moved = cv();
    moved.layout.order = [...moved.layout.order].reverse();
    expect(cvHash(recruiterView(moved))).toBe(cvHash(recruiterView(cv())));
  });
});

describe("adHash", () => {
  const ad = () => job({
    requirements: [{ text: "SQL", kind: "must", category: "skill" }, { text: "Fluent English", kind: "nice", category: "language" }],
    keywords: ["BI", "SQL"], keywordForms: { BI: ["Business Intelligence"] },
  });

  it("is the same for the same lines and keywords, as 16 hex characters", () => {
    expect(adHash(ad())).toBe(adHash(ad()));
    expect(adHash(ad())).toMatch(/^[0-9a-f]{16}$/);
    expect(adHash({ ...ad(), keywordForms: { SQL: [], BI: ["Business Intelligence"] } })).toBe(adHash({ ...ad(), keywordForms: { BI: ["Business Intelligence"], SQL: [] } }));
  });

  it("changes with a line's text, kind or category, with a keyword and with a keyword's other form", () => {
    const changed: Partial<JobExtraction>[] = [
      { requirements: [{ text: "PostgreSQL", kind: "must", category: "skill" }, ad().requirements[1]!] },
      { requirements: [{ text: "SQL", kind: "nice", category: "skill" }, ad().requirements[1]!] },
      { requirements: [{ text: "SQL", kind: "must", category: "experience" }, ad().requirements[1]!] },
      { requirements: [ad().requirements[1]!, ad().requirements[0]!] },
      { requirements: [ad().requirements[0]!] },
      { keywords: ["BI"] },
      { keywords: ["SQL", "BI"] },
      { keywordForms: { BI: ["Business intelligence tools"] } },
      { keywordForms: undefined },
    ];
    for (const over of changed) expect(adHash({ ...ad(), ...over }), JSON.stringify(over)).not.toBe(adHash(ad()));
  });

  it("does not read the job's title, summary or anything else of the ad", () => {
    const other: JobExtraction = { ...ad(), title: "BI Analyst", summary: "Another summary.", company: "Nord", responsibilities: ["Build reports"] };
    expect(adHash(other)).toBe(adHash(ad()));
  });

  it("counts a job without keywords like one with an empty list", () => {
    const bare = job({ requirements: ad().requirements });
    expect(bare).not.toHaveProperty("keywords");
    expect(adHash(bare)).toBe(adHash({ ...bare, keywords: [] }));
    expect(adHash(bare)).toBe(adHash({ ...bare, keywords: [], keywordForms: {} }));
  });
});
