// Manual evaluation: which lines does the grader read as a repeat of an earlier line? The answer changes from one
// grading to the next, so each sample role is graded several times, the way the whole-role step has a role graded
// (every line asked for, the role's answers as context). Two things are counted, as the app counts them (a line is a
// repeat only when the grader names an EARLIER line as its original):
//   - good lines wrongly read as a repeat: different tasks that share a tool, a scale or a number;
//   - real repeats that were caught: a later line that tells an earlier line's task again.
// Fictional roles only. The score prompt's rule on repeats was worded against these counts (2 Dec 2026, RESULTS.md).
// Run from apps/api: npx vitest run --config vitest.eval.config.ts eval/enrich/repeat-rule
// EVAL_RUNS=<n> sets the gradings for each role (10). EVAL_CASE=<id,id> runs only those roles.
// The report is saved to node_modules/.cache/eval/repeat-rule-last.txt.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Experience, Note } from "@resumora/shared";
import { providersFromEnv, type ModelDeps } from "../../src/ai/call-model.ts";
import { memoryCvRepo } from "../../src/cv/memory-repo.ts";
import { memoryInsightsRepo } from "../../src/enrich/memory-repo.ts";
import { gradeWithCoverage } from "../../src/enrich/score.ts";

const OUT = join(import.meta.dirname, "../../node_modules/.cache/eval/repeat-rule-last.txt");
const envPick = (k: string) => process.env[k] ?? "";
const RUNS = Number(process.env.EVAL_RUNS ?? "10");

const note = (id: string, question: string, answer: string): Note => ({ id, question, answer, via: ["type"], askedAt: "2026-12-02T10:00:00.000Z" });
const role = (id: string, title: string, lines: string[], notes: Note[] = []): Experience => ({
  id, title, company: "Fictional Group", location: "", startDate: "2019-03", endDate: "2022-06", current: false, description: "",
  bullets: lines.map((text, i) => ({ id: `${id}b${i + 1}`, text })), notes,
});

/** repeats: the lines (counted from 1) a careful reader calls a repeat of an earlier line. */
const ROLES: { about: string; repeats: number[]; role: Experience }[] = [
  {
    about: "different tasks, same scale and tool", repeats: [],
    role: role("accounting", "Accountant", [
      "Processed supplier invoices for 30 stores in SAP.",
      "Reconciled bank statements for 30 stores in SAP.",
      "Prepared monthly VAT returns in SAP.",
    ]),
  },
  {
    about: "different tasks, same scale and tool", repeats: [],
    role: role("hiring", "Recruitment Coordinator", [
      "Screened CVs for 12 open roles in Workday.",
      "Scheduled interviews for 12 open roles in Workday.",
      "Prepared offer letters for 12 open roles.",
    ]),
  },
  {
    about: "different tasks, same tool", repeats: [],
    role: role("support", "Customer Service Agent", [
      "Answered customer emails about late deliveries in Zendesk.",
      "Handled customer calls about returns in Zendesk.",
      "Trained 4 new agents on the Zendesk macros.",
    ]),
  },
  {
    about: "different tasks, same client count", repeats: [],
    role: role("agency", "Account Manager", [
      "Planned monthly content calendars for 8 retail clients.",
      "Ran paid social campaigns for 8 retail clients on Meta.",
      "Presented quarterly results to the marketing leads of 8 retail clients.",
    ]),
  },
  {
    about: "different tasks that share scale, tools and period, with the role's answers as context", repeats: [],
    role: role("planning", "Demand Planner", [
      "Consolidated quarterly sales forecasts and gathered order data from 14 regional teams in Anaplan and Excel.",
      "Led weekly and quarter-end stock reviews, using Power BI dashboards to check sell-through and prepare summaries.",
      "Investigated forecast misses and corrected the figures.",
    ], [
      note("pn1", "What did a normal week here look like?", "I gathered the order data from the regional teams, put the forecasts together and led the weekly and quarter-end stock reviews."),
      note("pn2", "Which tools did you use in this role?", "Anaplan and Excel, Power BI dashboards"),
      note("pn3", "How many teams did you cover?", "14 regional teams"),
    ]),
  },
  {
    about: "line 2 tells line 1 again, in other words", repeats: [2],
    role: role("support-again", "Customer Service Agent", [
      "Answered customer emails about late deliveries.",
      "Replied to customers' emails regarding late deliveries.",
      "Updated the order tracking sheet every day.",
    ]),
  },
  {
    about: "line 2 tells line 1 again, in other words", repeats: [2],
    role: role("ads-again", "Ecommerce Manager", [
      "Ran paid campaigns on Meta and TikTok with a monthly budget of 5,000 EUR.",
      "Managed Meta and TikTok advertising, spending 5,000 EUR a month.",
      "Set up Omnisend email flows for abandoned carts.",
    ]),
  },
  {
    about: "lines 4 and 5 tell lines 1 and 2 again as \"managed\" and \"coordinated\" (the harder kind)", repeats: [4, 5],
    role: role("planning-again", "Demand Planner", [
      "Consolidated quarterly sales forecasts for 14 regional teams in Anaplan.",
      "Led weekly stock reviews, using Power BI dashboards to check sell-through.",
      "Negotiated delivery terms with 6 carriers.",
      "Managed forecast consolidation for 14 regional teams, keeping figures consistent in Anaplan.",
      "Coordinated the weekly stock review process and checked sell-through in Power BI.",
    ]),
  },
];

it("which lines the grader reads as a repeat", async () => {
  const model: ModelDeps = {
    providers: providersFromEnv({
      OPENROUTER_API_KEY: envPick("OPENROUTER_API_KEY"), OPENROUTER_MODEL: envPick("OPENROUTER_MODEL"),
      OPENAI_API_KEY: envPick("OPENAI_API_KEY"), OPENAI_MODEL: envPick("OPENAI_MODEL"),
    }),
    fetch,
    logCall: async () => undefined,
  };
  const only = process.env.EVAL_CASE?.split(",");
  const report: string[] = ["=== which lines the grader reads as a repeat ==="];
  const total = { goodLines: 0, wronglyRepeat: 0, repeats: 0, caught: 0, wrongWay: 0 };
  for (const r of ROLES.filter((x) => !only || only.includes(x.role.id))) {
    const ids = r.role.bullets.map((b) => b.id);
    const counted = new Map<string, number>();
    const wrongWay = new Map<string, number>();
    let graded = 0;
    for (let i = 0; i < RUNS; i++) {
      const deps = { cv: memoryCvRepo(), insights: memoryInsightsRepo("eval"), model, userId: "eval" };
      try {
        const answer = await gradeWithCoverage(deps, r.role, "en", ids);
        graded++;
        for (const b of answer.bullets) {
          if (b.duplicateOf === null) continue;
          // As buildRoleResult reads it: only an earlier line can be the original.
          const earlier = ids.indexOf(b.duplicateOf) >= 0 && ids.indexOf(b.duplicateOf) < ids.indexOf(b.id);
          const into = earlier ? counted : wrongWay;
          into.set(b.id, (into.get(b.id) ?? 0) + 1);
        }
      } catch (err) {
        report.push(`  ! a grading of ${r.role.id} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    report.push("", `${r.role.id} · ${r.about} · ${graded} gradings`);
    r.role.bullets.forEach((b, i) => {
      const real = r.repeats.includes(i + 1);
      const n = counted.get(b.id) ?? 0;
      const away = wrongWay.get(b.id) ?? 0;
      if (real) { total.repeats += graded; total.caught += n; } else { total.goodLines += graded; total.wronglyRepeat += n; }
      total.wrongWay += away;
      report.push(`    ${i + 1}. ${real ? "a repeat" : "its own task"} · read as a repeat in ${n} of ${graded}${away ? ` · named as the repeat of a LATER line in ${away} (not counted by the app)` : ""} · ${b.text}`);
    });
  }
  report.push(
    "",
    `good lines wrongly read as a repeat: ${total.wronglyRepeat} of ${total.goodLines} gradings`,
    `real repeats caught: ${total.caught} of ${total.repeats} gradings`,
    `flags that named a later line as the original (ignored by the app): ${total.wrongWay}`,
  );
  mkdirSync(join(OUT, ".."), { recursive: true });
  writeFileSync(OUT, report.join("\n"));
  console.log(report.join("\n"));
  expect(total.goodLines + total.repeats).toBeGreaterThan(0);
});
