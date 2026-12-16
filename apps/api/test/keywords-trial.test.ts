// The keywords trial's own checks (design 2026-12-09, sections 6.6 and 9), with no provider: its control and the check
// that fails a run. The trial itself is `npm run eval:keywords` (real AI, paid).
import { describe, expect, it } from "vitest";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { jobKeywordsPrompt } from "../src/jobs/prompts.ts";
import { countProblem, nameHits, todayKeywords, todayKeywordsPrompt } from "../eval/keywords/control.ts";

describe("the keywords trial's control", () => {
  it("is the keyword call as it was live before job.v6: its own prompt, a plain list, 800 tokens", async () => {
    const model = fakeModel(() => ({ keywords: ["Power BI", " SQL ", "power bi", "", "picking", "Power  BI"] }));
    expect(await todayKeywords(model.deps, "Page text:\nAn ad")).toEqual(["Power BI", "SQL", "picking"]);
    const request = model.requests[0] as { max_completion_tokens: number; messages: { role: string; content: string }[]; response_format: { json_schema: { name: string; schema: { properties: { keywords: { items: { type: string } } } } } } };
    expect(request.messages[0]!.content).toBe(todayKeywordsPrompt);
    expect(request.messages[1]!.content).toBe("Page text:\nAn ad");
    expect(request.max_completion_tokens).toBe(800);
    expect(request.response_format.json_schema.name).toBe("job_keywords");
    expect(request.response_format.json_schema.schema.properties.keywords.items.type).toBe("string");
    expect(model.logged.map((call) => call.task)).toEqual(["job_keywords"]);
  });

  it("still asks for the role's own name and takes the title as the page's own words, which the new prompt does not", () => {
    expect(todayKeywordsPrompt).toContain("and the role's own name");
    expect(todayKeywordsPrompt).toContain("its title, requirements and duties");
    expect(todayKeywordsPrompt).not.toBe(jobKeywordsPrompt);
    expect(jobKeywordsPrompt).not.toContain("and the role's own name");
  });

  it("fails as the call fails: the trial reports it", async () => {
    await expect(todayKeywords(fakeModel(() => ({}), 500).deps, "Page text:\nAn ad")).rejects.toThrow();
  });
});

describe("countProblem", () => {
  it("fails a list of more than 20 keywords or of fewer than 5, and nothing between", () => {
    expect(countProblem(4)).toBe("4 keywords, expected 5 to 20");
    expect(countProblem(0)).toBe("0 keywords, expected 5 to 20");
    expect(countProblem(21)).toBe("21 keywords, expected 5 to 20");
    // A short ad has fewer than the 8 terms the prompt asks for: that is no failure of the list.
    for (const count of [5, 7, 8, 20]) expect(countProblem(count), String(count)).toBeNull();
  });

  it("leaves the prompt's own range as it is", () => {
    expect(jobKeywordsPrompt).toContain("the 8 to 20 terms");
  });
});

describe("nameHits", () => {
  it("names the keywords that are the job's title or its company, letter case, accents and spacing aside", () => {
    const keywords = ["SQL", "operations  specialist", "Cloudberry Pressworks", "Inginer Automatizări", "Operations"];
    expect(nameHits(keywords, ["Operations Specialist", "cloudberry pressworks", "Inginer automatizari"]))
      .toEqual(["operations  specialist", "Cloudberry Pressworks", "Inginer Automatizări"]);
  });

  it("is no hit for a keyword that only stands inside the title, nor for a missing or blank name", () => {
    expect(nameHits(["Python", "Backend"], ["Senior Backend Engineer (Python)"])).toEqual([]);
    expect(nameHits(["SQL", ""], [null, undefined, "", "  "])).toEqual([]);
  });
});
