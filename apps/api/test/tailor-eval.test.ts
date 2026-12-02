// The tailoring eval in CI mode: the whole pipeline on all 6 fixture pairs with the fake model, as the web runs it.
// Every check passes for every pair. The 6-role, 48-bullet long-career CV, which no layout brings under 3 pages,
// ends at 2: the finish keeps four lines a role and the fit leaves out what fits the job least.
import { describe, expect, it } from "vitest";
import { emptyCv, type JobExtraction } from "@resumora/shared";
import { fakeTailorModel, inventedFacts, loadPairs, report, runPair } from "../eval/tailor/run.ts";
import { reviewPairs } from "../eval/review/pairs.ts";
import { readable, timings } from "../eval/review/readable.ts";

describe("tailoring eval (fake model)", () => {
  it("validates all 6 fixture pairs against the CV and job schemas", () => {
    expect(loadPairs().map((pair) => pair.id)).toHaveLength(6);
  });

  it("runs every pair through the full pipeline with all checks passing: two pages and four lines a role for every CV", async () => {
    const rows = await Promise.all(loadPairs().map((pair) => runPair(pair, fakeTailorModel)));
    for (const row of rows) {
      expect(row.problems, row.id).toEqual([]);
      expect(row.invented, row.id).toEqual([]);
      expect(row.score1, row.id).toHaveLength(3);
      expect(row.score2, row.id).not.toBeNull();
      expect(row.pages, row.id).toBeGreaterThanOrEqual(1);
      expect(row.pages, row.id).toBeLessThanOrEqual(2);
    }
    // The long career: 48 lines in 6 roles. Four lines a role already bring it to two pages, so the fit had nothing more to leave out.
    expect(rows.find((row) => row.id === "en-engineering-manager-long-career")).toMatchObject({ pages: 2, left: 0 });
    expect(report(rows)).toContain("6/6 pairs pass");
  }, 120_000);

  it("holds tool names against the translation too, for a CV tailored into another language", () => {
    const role = (title: string, line: string) => ({ id: "r1", company: "Acme", title, location: "", startDate: "2020-01", endDate: "", current: true, description: "", bullets: [{ id: "b1", text: line }], notes: [] });
    const own = { ...emptyCv("ro"), experience: [role("Asistentă contabilitate", "Am verificat facturile în SAGA.")] };
    const translated = { ...emptyCv("en"), experience: [role("Accounting Assistant", "Checked invoices in SAGA.")] };
    const job = { title: "Accountant", requirements: [], responsibilities: [] } as unknown as JobExtraction;
    expect(inventedFacts(own, job, translated)).toEqual(["tool: Assistant"]);
    expect(inventedFacts(own, job, translated, translated)).toEqual([]);
    const withTool = { ...translated, experience: [role("Accounting Assistant", "Checked invoices in SAGA and Oracle.")] };
    expect(inventedFacts(own, job, withTool, translated)).toEqual(["tool: Oracle"]);
  });

  it("counts a new number or a new employer as an invented fact", () => {
    const base = { ...emptyCv("en"), experience: [{ id: "r1", company: "Acme", title: "Dev", location: "", startDate: "2020-01", endDate: "", current: true, description: "Cut costs by 10%.", bullets: [], notes: [] }] };
    const job = { title: "Dev", requirements: [], responsibilities: ["Grow 3 teams"] } as unknown as JobExtraction;
    expect(inventedFacts(base, job, base)).toEqual([]);
    const tailored = { ...base, experience: [{ ...base.experience[0]!, company: "Globex", description: "Cut costs by 40% across 3 teams." }] };
    expect(inventedFacts(base, job, tailored)).toEqual(["number: Cut costs by 40% across 3 teams.", "employer: Globex"]);
  });
});

describe("review eval pairs", () => {
  it("adds a Romanian technical ad with English terms and CVs tailored into another language to the six", () => {
    const pairs = reviewPairs();
    expect(pairs).toHaveLength(9);
    expect(pairs.slice(6).map((pair) => [pair.id, pair.cv.locale, pair.language])).toEqual([
      ["ro-qa-mixed-ad", "ro", undefined], ["ro-contabil-en-ad", "ro", "en"], ["en-backend-ro-ad", "en", "ro"],
    ]);
  });

  it("takes them through the whole pipeline: translated first where the language differs, two pages, four lines a role", async () => {
    const rows = [];
    for (const pair of reviewPairs().slice(6)) rows.push({ pair, row: await runPair(pair, fakeTailorModel) });
    for (const { pair, row } of rows) {
      expect(row.problems, row.id).toEqual([]);
      expect(row.pages, row.id).toBeLessThanOrEqual(2);
      expect(row.tailored, row.id).not.toBeNull();
      // The other-language pairs went through the translation; the same-language one did not.
      expect(row.calls.some((call) => call.task === "tailor_translate"), row.id).toBe(pair.language !== undefined);
      expect(row.tailored!.locale, row.id).toBe(pair.language ?? pair.cv.locale);
      expect(timings(row).map((item) => item.task)).toContain("tailor_score");
      const page = readable(pair, row);
      expect(page).toContain(`# ${pair.id}`);
      expect(page).toContain("Hard rules: roles over four lines: 0 · cedilla letters (ş, ţ) in the text: no");
    }
  }, 120_000);
});
