import { describe, expect, it } from "vitest";
import {
  EnrichParseError,
  MAX_QUESTIONS,
  MAX_ROLE_QUESTIONS,
  ModelScoreSchema,
  hasBlank,
  RoleResultSchema,
  SCORE_POLICY,
  answeredTopics,
  band,
  buildRoleResult,
  bulletScore,
  clearCount,
  conciseGrade,
  fingerprint,
  isAllowedOption,
  isPlaceholder,
  hashText,
  questionKind,
  repeatKey,
  type Grade,
  type ModelBullet,
  type ModelScore,
  worthAdding,
} from "./enrich.ts";
import type { Experience } from "./cv.ts";
import { mergeGrades } from "./enrich-focus.ts";

const g = (a: Grade, b: Grade, c: Grade, d: Grade) => ({
  contribution: a,
  clarity: b,
  specificity: c,
  impact: d,
});

function role(texts: string[], over: Partial<Experience> = {}): Experience {
  return {
    id: "r1",
    company: "Acme",
    title: "Analyst",
    location: "",
    startDate: "2020-01",
    endDate: "2021-01",
    current: false,
    description: "Desc",
    bullets: texts.map((text, i) => ({ id: `b${i + 1}`, text })),
    notes: [],
    ...over,
  };
}

function mb(id: string, over: Partial<ModelBullet> = {}): ModelBullet {
  return {
    id,
    meaningful: true,
    ...g("specific", "specific", "specific", "specific"),
    issue: "none",
    duplicateOf: null,
    tip: null,
    question: null,
    options: [],
    ...over,
  };
}

const model = (bullets: ModelBullet[], nextStepId: string | null = null): ModelScore => ({ bullets, nextStepId, roleQuestions: [], thin: false });

describe("bulletScore", () => {
  it("uses policy score/15", () => {
    expect(SCORE_POLICY).toBe("score/15");
  });

  it("asks for a result only when impact is the remaining gap", () => {
    expect(questionKind(g("specific", "specific", "specific", "missing"))).toBe("result");
    expect(questionKind(g("specific", "specific", "specific", "partial"))).toBe("result");
    expect(questionKind(g("partial", "specific", "specific", "missing"))).toBe("detail");
    expect(questionKind(g("specific", "specific", "specific", "specific"))).toBe("detail");
  });

  it("applies the weights", () => {
    expect(bulletScore(g("specific", "specific", "specific", "specific"))).toBe(100);
    expect(bulletScore(g("specific", "specific", "specific", "missing"))).toBe(80);
    expect(bulletScore(g("partial", "specific", "missing", "missing"))).toBe(45);
    expect(bulletScore(g("partial", "specific", "partial", "partial"))).toBe(65);
    expect(bulletScore(g("missing", "partial", "missing", "partial"))).toBe(20);
    // Concise is the fifth check: 10 points, half for partly.
    expect(bulletScore({ ...g("specific", "specific", "specific", "specific"), concise: "partial" })).toBe(95);
    expect(bulletScore({ ...g("specific", "specific", "specific", "missing"), concise: "missing" })).toBe(70);
  });
});

describe("isPlaceholder", () => {
  it("catches placeholders", () => {
    for (const t of ["", "  ", "TODO", "tbd.", "Lorem ipsum dolor", "asdf", "test", "Exemplu!", "De completat...", "Nimic", "Nimič", "Lórem ípsum dolor", "Éxemplu"]) {
      expect(isPlaceholder(t)).toBe(true);
    }
  });
  it("lets real text through", () => {
    expect(isPlaceholder("Tested payroll exports")).toBe(false);
    expect(isPlaceholder("Testing API endpoints with Postman")).toBe(false);
    expect(isPlaceholder("Test plans written for checkout")).toBe(false);
  });
});

describe("isAllowedOption", () => {
  it("allows ranges and no numbers only", () => {
    for (const o of ["10–50 a week", "10-50", "Under 10", "50+", "Peste 50", "Customs papers", "OVER 5"]) {
      expect(isAllowedOption(o)).toBe(true);
    }
    expect(isAllowedOption("About 40 a week")).toBe(false);
    expect(isAllowedOption("In 2021")).toBe(false);
  });
});

describe("buildRoleResult", () => {
  it("parses a stored score/2 row without role questions", () => {
    const stored = {
      roleId: "r1", policy: "score/2", fingerprint: "old", score: null,
      bullets: [], nextStep: null, questions: [],
    };
    expect(RoleResultSchema.parse(stored)).toEqual({ ...stored, roleQuestions: [], thin: false });
  });

  it("a role question may be about a conditional parameter, and a quick check keeps No as its first option", () => {
    const topics = ["leadership", "seniority", "people", "domain"] as const;
    const roleQuestions = topics.map((topic) => ({ text: `About ${topic}?`, options: ["No", "1–5 people", "6–20", "20+"], topic }));
    const result = buildRoleResult(role([]), { ...model([]), roleQuestions }, "fp");
    expect(result.roleQuestions.map((q) => q.topic)).toEqual(topics);
    expect(result.roleQuestions[0]!.options).toEqual(["No", "1–5 people", "6–20", "20+"]);
    expect(RoleResultSchema.parse(result)).toEqual(result);
  });

  it("keeps up to eight role questions with their topics, ids and allowed options, and rejects nine", () => {
    const topics = ["tools", "other", "other", "other", "other", "other", "other", "other"] as const;
    const roleQuestions = topics.map((topic, i) => ({ text: `Question ${i + 1}?`, options: ["No", "Managed 37 people", "20+"], topic }));
    expect(MAX_ROLE_QUESTIONS).toBe(8);
    const result = buildRoleResult(role([]), { ...model([]), roleQuestions }, "fp");
    expect(result.roleQuestions).toHaveLength(8);
    expect(result.roleQuestions[1]).toEqual({ id: "rq2", text: "Question 2?", options: ["No", "20+"], kind: "role", topic: "other" });
    expect(result.roleQuestions.map((q) => q.topic)).toEqual(topics);
    expect(RoleResultSchema.parse(result)).toEqual(result);
    expect(ModelScoreSchema.safeParse({ ...model([]), roleQuestions }).success).toBe(true);
    const nine = [...roleQuestions, { text: "Question 9?", options: [], topic: "other" }];
    expect(ModelScoreSchema.safeParse({ ...model([]), roleQuestions: nine }).success).toBe(false);
    expect(RoleResultSchema.safeParse({ ...result, roleQuestions: [...result.roleQuestions, { ...result.roleQuestions[0]!, id: "rq9" }] }).success).toBe(false);
  });

  it("drops a question about the company or the role's purpose, and a company guess, when a model still sends them", () => {
    const roleQuestions: unknown[] = [
      { text: "What does the company do?", options: ["Tobacco"], topic: "company", proposal: "Makes tobacco and smoke-free products." },
      { text: "What was the role for?", options: ["Ops", "Sales"], topic: "purpose", proposal: null },
      { text: "Which tools?", options: ["Excel", "SAP"], topic: "tools", proposal: null },
    ];
    const parsed = ModelScoreSchema.parse({ ...model([]), roleQuestions });
    const result = buildRoleResult(role([]), parsed, "fp");
    expect(result.roleQuestions).toEqual([{ id: "rq1", text: "Which tools?", options: ["Excel", "SAP"], kind: "role", topic: "tools" }]);
    expect(RoleResultSchema.parse(result)).toEqual(result);
  });

  it("reads a result stored before score/13, with its company guess and its company and purpose marks", () => {
    const stored = { roleId: "r1", policy: "score/12", fingerprint: "old", score: 50, bullets: [], nextStep: null, questions: [],
      roleQuestions: [{ id: "rq1", text: "What does Acme do?", options: [], kind: "role", topic: "company", proposal: "Makes anvils." }],
      coverage: { score: 50, shape: { amount: true, repeats: true, order: false },
        marks: { company: "shown", purpose: "applies", actions: "shown", tools: "shown", results: "applies", scale: "applies", leadership: "na", seniority: "na", people: "na", domain: "na" } } };
    const read = RoleResultSchema.parse(stored);
    expect(read.roleQuestions[0]).not.toHaveProperty("proposal");
    expect(read.coverage?.marks).not.toHaveProperty("company");
  });

  it("reads a stored role question without a topic as other", () => {
    const stored = { roleId: "r1", policy: "score/3", fingerprint: "old", score: null, bullets: [], nextStep: null, questions: [],
      roleQuestions: [{ id: "rq1", text: "Who did you report to?", options: [], kind: "role" }] };
    expect(RoleResultSchema.parse(stored).roleQuestions[0]!.topic).toBe("other");
  });

  it("marks a role thin with one bullet or fewer, or when the model says so; stored results without it read as false", () => {
    expect(buildRoleResult(role([]), model([]), "fp").thin).toBe(true);
    expect(buildRoleResult(role(["a1"]), model([mb("b1")]), "fp").thin).toBe(true);
    expect(buildRoleResult(role(["a1", "a2"]), model([mb("b1"), mb("b2")]), "fp").thin).toBe(false);
    expect(buildRoleResult(role(["a1", "a2"]), { ...model([mb("b1"), mb("b2")]), thin: true }, "fp").thin).toBe(true);
    const stored = { roleId: "r1", policy: "score/3", fingerprint: "old", score: null, bullets: [], nextStep: null, questions: [] };
    expect(RoleResultSchema.parse(stored).thin).toBe(false);
  });

  it("builds bullet-only grade results without role questions", () => {
    const grades = { bullets: [mb("b1")], nextStepId: null };
    expect(buildRoleResult(role(["Prepared payroll files"]), grades, "fp").roleQuestions).toEqual([]);
    expect(ModelScoreSchema.parse(grades).roleQuestions).toEqual([]);
  });

  it("carries the role id", () => {
    expect(buildRoleResult(role(["Led a team"]), model([mb("b1")]), "fp").roleId).toBe("r1");
  });

  it("scores a placeholder 0 with issue example even if graded specific", () => {
    const r = buildRoleResult(role(["TODO"]), model([mb("b1")]), "fp");
    expect(r.bullets[0]).toMatchObject({ score: 0, issue: "example" });
  });

  it("scores an exact repeat 0 as duplicate", () => {
    const r = buildRoleResult(role(["Prepared  contracts", "prepared contracts"]), model([mb("b1"), mb("b2")]), "fp");
    expect(r.bullets[0]?.score).toBe(100);
    expect(r.bullets[1]).toMatchObject({ score: 0, issue: "duplicate" });
  });

  it("honours a model duplicateOf pointing at an earlier bullet", () => {
    const r = buildRoleResult(role(["One thing", "Another thing"]), model([mb("b1"), mb("b2", { duplicateOf: "b1" })]), "fp");
    expect(r.bullets[1]).toMatchObject({ score: 0, issue: "duplicate" });
  });

  it("ignores a duplicateOf pointing at a later id", () => {
    const r = buildRoleResult(role(["One thing", "Another thing"]), model([mb("b1", { duplicateOf: "b2" }), mb("b2")]), "fp");
    expect(r.bullets[0]).toMatchObject({ score: 100, issue: "none" });
  });

  it("scores a not-meaningful bullet 0 as example", () => {
    const r = buildRoleResult(role(["Stuff"]), model([mb("b1", { meaningful: false })]), "fp");
    expect(r.bullets[0]).toMatchObject({ score: 0, issue: "example" });
  });

  it("normalises the issue and drops the tip and question when it differs", () => {
    const r = buildRoleResult(
      role(["Did work"]),
      model([mb("b1", { ...g("partial", "specific", "specific", "specific"), issue: "impact", tip: "t", question: "q?" })]),
      "fp",
    );
    expect(r.bullets[0]).toMatchObject({ issue: "contribution", tip: null, question: null });
    expect(r.questions).toEqual([]);
  });

  it("keeps the tip and question when the issue matches", () => {
    const r = buildRoleResult(
      role(["Did work"]),
      model([mb("b1", { ...g("specific", "specific", "specific", "missing"), issue: "impact", tip: "t", question: "q?" })]),
      "fp",
    );
    expect(r.bullets[0]).toMatchObject({ issue: "impact", tip: "t", question: "q?" });
  });

  it("role score is the rounded mean", () => {
    const r = buildRoleResult(
      role(["a one", "b two", "TODO"]),
      model([mb("b1"), mb("b2", g("specific", "specific", "specific", "missing")), mb("b3")]),
      "fp",
    );
    expect(r.lines).toBe(60);
    expect(r.policy).toBe(SCORE_POLICY);
    expect(r.fingerprint).toBe("fp");
  });

  it("a role with no bullets has no score", () => {
    const r = buildRoleResult(role([]), model([]), "fp");
    expect(r).toMatchObject({ score: null, questions: [], nextStep: null, bullets: [] });
  });

  it("keeps all five questions by issue priority then lower score, non-null only", () => {
    const r = buildRoleResult(
      role(["a1", "a2", "a3", "a4", "a5", "a6"]),
      model([
        mb("b1", { ...g("specific", "specific", "specific", "missing"), issue: "impact", question: "q1" }),
        mb("b2", { ...g("specific", "specific", "partial", "partial"), issue: "specificity", question: "q2" }),
        mb("b3", { ...g("partial", "specific", "specific", "specific"), issue: "contribution", question: "q3" }),
        mb("b4", { ...g("missing", "specific", "specific", "specific"), issue: "contribution", question: "q4" }),
        mb("b5", { ...g("specific", "partial", "specific", "specific"), issue: "clarity", question: null }),
        mb("b6", { ...g("specific", "specific", "partial", "specific"), issue: "specificity", question: "q6" }),
      ]),
      "fp",
    );
    expect(r.questions.map((q) => q.bulletId)).toEqual(["b4", "b3", "b2", "b6", "b1"]);
    expect(r.questions.map((q) => q.kind)).toEqual(["detail", "detail", "detail", "detail", "result"]);
  });

  it("duplicates never ask", () => {
    const r = buildRoleResult(
      role(["same", "same"]),
      model([mb("b1"), mb("b2", { issue: "duplicate", question: "why?" })]),
      "fp",
    );
    expect(r.questions).toEqual([]);
    expect(r.bullets[1]?.question).toBeNull();
  });

  it.each([5, 20])("keeps every question for a role with %i bullets", (count) => {
    const r = role(Array.from({ length: count }, (_, i) => `Handled task ${i}`));
    const bullets = r.bullets.map(({ id }) => mb(id, {
      ...g("specific", "specific", "specific", "missing"), issue: "impact", question: "How often?",
    }));
    const result = buildRoleResult(r, model(bullets), "fp");
    expect(MAX_QUESTIONS).toBe(20);
    expect(result.questions).toHaveLength(count);
    expect(result.questions.every((q) => q.kind === "result")).toBe(true);
    expect(RoleResultSchema.safeParse(result).success).toBe(true);
  });

  it("filters question options", () => {
    const r = buildRoleResult(
      role(["Handled files"]),
      model([
        mb("b1", {
          ...g("specific", "specific", "specific", "missing"),
          issue: "impact",
          question: "How many?",
          options: ["About 40 a week", "10–50 a week", "Under 10", "50+", "Peste 50", "Customs papers"],
        }),
      ]),
      "fp",
    );
    expect(r.questions[0]).toEqual({
      bulletId: "b1",
      text: "How many?",
      kind: "result",
      options: ["10–50 a week", "Under 10", "50+", "Peste 50", "Customs papers"],
    });
  });

  describe("nextStep", () => {
    const three = () => role(["a1", "a2", "a3"]);
    const ms = (nextStepId: string | null) =>
      model(
        [
          mb("b1", { ...g("specific", "specific", "specific", "missing"), issue: "impact", tip: "ti" }),
          mb("b2", { ...g("partial", "specific", "specific", "specific"), issue: "contribution", tip: "t2" }),
          mb("b3", { ...g("missing", "specific", "specific", "specific"), issue: "contribution", tip: "t3" }),
        ],
        nextStepId,
      );

    it("uses the model's pick when it is in the top tier", () => {
      expect(buildRoleResult(three(), ms("b2"), "fp").nextStep).toEqual({
        bulletId: "b2",
        issue: "contribution",
        tip: "t2",
      });
    });
    it("otherwise takes the lowest-scoring bullet of the top tier", () => {
      expect(buildRoleResult(three(), ms("b1"), "fp").nextStep?.bulletId).toBe("b3");
      expect(buildRoleResult(three(), ms(null), "fp").nextStep?.bulletId).toBe("b3");
    });
    it("is null when every issue is none", () => {
      expect(buildRoleResult(role(["a1"]), model([mb("b1")], "b1"), "fp").nextStep).toBeNull();
    });
  });

  it("throws on unknown, missing or repeated ids", () => {
    expect(() => buildRoleResult(role(["a1"]), model([mb("zz")]), "fp")).toThrow(EnrichParseError);
    expect(() => buildRoleResult(role(["a1", "a2"]), model([mb("b1")]), "fp")).toThrow(EnrichParseError);
    expect(() => buildRoleResult(role(["a1"]), model([mb("b1"), mb("b1")]), "fp")).toThrow(EnrichParseError);
  });
});

describe("mergeGrades role questions", () => {
  it("preserves stored role questions and their ids when a bullet is re-graded", () => {
    const r = role(["Prepared payroll files"]);
    const stored = buildRoleResult(r, model([mb("b1")]), "old");
    stored.roleQuestions = [{ id: "rq2", text: "Who did you report to?", options: ["The CEO", "The owner"], kind: "role", topic: "other" }];
    const result = mergeGrades(r, stored, [mb("b1", { impact: "missing", issue: "impact" })], "new");
    expect(result.roleQuestions).toEqual([
      { id: "rq2", text: "Who did you report to?", options: ["The CEO", "The owner"], kind: "role", topic: "other" },
    ]);
    expect(result.lines).toBe(80);
    expect(result.fingerprint).toBe("new");
  });
});

describe("answeredTopics", () => {
  const note = (over: object) => ({ id: "n", question: "Q", answer: "A", via: ["type" as const], askedAt: "2026-11-05T00:00:00Z", ...over });
  it("lists the topics the role's enrichment notes cover", () => {
    const topics = answeredTopics({ notes: [note({ topic: "company" }), note({ topic: "leadership" }), note({ bulletId: "b1" })] });
    expect([...topics].sort()).toEqual(["company", "leadership"]);
  });
  it("knows an older tools note by its question, in either language", () => {
    expect(answeredTopics({ notes: [note({ question: "Which tools did you use?" })] }).has("tools")).toBe(true);
    expect(answeredTopics({ notes: [note({ question: "Ce instrumente ai folosit?" })] }).has("tools")).toBe(true);
  });

  it("leaves out \"other\" and the notes given for a job", () => {
    const topics = answeredTopics({ notes: [note({ topic: "other" }), note({ topic: "tools", jobId: "7d9f3c1e-1b1a-4c58-9f0e-0d2c7c1a2b3c" })] });
    expect(topics.size).toBe(0);
  });
});

describe("fingerprint", () => {
  const base = role(["one", "two"]);
  const fp = fingerprint(base, "en");
  it("is stable", () => {
    expect(fingerprint(role(["one", "two"]), "en")).toBe(fp);
    expect(fp).toMatch(/^[0-9a-f]+$/);
  });
  it("changes with scored inputs", () => {
    expect(fingerprint(role(["one", "twO"]), "en")).not.toBe(fp);
    expect(fingerprint(role(["one", "two"], { description: "x" }), "en")).not.toBe(fp);
    expect(fingerprint(role(["one", "two"], { title: "Other" }), "en")).not.toBe(fp);
    // The company proposal is written from the company and its location.
    expect(fingerprint(role(["one", "two"], { company: "Nordlane Logistics" }), "en")).not.toBe(fp);
    expect(fingerprint(role(["one", "two"], { location: "Cluj" }), "en")).not.toBe(fp);
    expect(fingerprint(base, "ro")).not.toBe(fp);
  });
  it("changes when a bullet keeps its text but gets a new id", () => {
    const retyped = { ...base, bullets: [base.bullets[0]!, { id: "b9", text: "two" }] };
    expect(fingerprint(retyped, "en")).not.toBe(fp);
  });
  it("changes with the role's period, because questions are written for the time the work happened", () => {
    expect(fingerprint(role(["one", "two"], { startDate: "2000", endDate: "", current: true }), "en")).not.toBe(fp);
  });
  it("ignores hidden notes and facts", () => {
    expect(fingerprint({
      ...base,
      notes: [{ id: "n1", question: "Q", answer: "A", via: ["type"], askedAt: "2026-11-05T00:00:00Z" }],
      facts: { items: ["Used SQL"], fromNotes: "hash", updatedAt: "2026-11-05T00:00:00Z" },
    }, "en")).toBe(fp);
  });
});

describe("text keys", () => {
  it("normalizes repeats and returns stable base-36 hashes", () => {
    expect(repeatKey("  Prepared   contracts ")).toBe(repeatKey("prepared contracts"));
    expect(hashText("hello")).toBe("19jqrdkps12");
    expect(hashText("hello!")).not.toBe(hashText("hello"));
  });
});

describe("band and clearCount", () => {
  it("bands", () => {
    expect(band(39)).toBe("needsWork");
    expect(band(40)).toBe("goodStart");
    expect(band(79)).toBe("goodStart");
    expect(band(80)).toBe("clear");
  });
  it("counts clear bullets", () => {
    const r = buildRoleResult(
      role(["a1", "a2", "TODO"]),
      model([mb("b1"), mb("b2", g("partial", "partial", "partial", "partial")), mb("b3")]),
      "fp",
    );
    expect(clearCount(r)).toEqual({ clear: 1, total: 3 });
  });
});

describe("blank tip and question", () => {
  it("become null", () => {
    const r = buildRoleResult(
      role(["Did work"]),
      model([mb("b1", { ...g("specific", "specific", "specific", "missing"), issue: "impact", tip: "  ", question: "" })]),
      "fp",
    );
    expect(r.bullets[0]).toMatchObject({ tip: null, question: null });
    expect(r.questions).toEqual([]);
  });
});

// score/10: a role's score is 60% its bullets (Lines) and 40% the four core items shown on the page (Coverage).
// The four conditional items and the shape are a checklist only: they never move the number.
describe("coverage and the role score", () => {
  const texts = ["Planned routes for 14 depots in Excel", "Built the weekly delivery report", "Trained colleagues"];
  const bullets = [
    mb("b1", g("specific", "specific", "specific", "missing")),
    mb("b2", g("specific", "specific", "specific", "missing")),
    mb("b3", g("specific", "specific", "missing", "missing")),
  ];
  const marks = { tools: "shown", scale: "shown", leadership: "shown", seniority: "na", people: "na", domain: "na" } as const;
  const allCore = { tools: "shown", scale: "shown", leadership: "na", seniority: "na", people: "na", domain: "na" } as const;
  const withResult = [mb("b1"), bullets[1]!, bullets[2]!];

  it("adds up lines 73 and coverage 75 (3 of 4 core items shown) to 74", () => {
    const r = buildRoleResult(role(texts), { ...model(bullets), coverage: marks }, "fp");
    expect(r.bullets.map((b) => b.score)).toEqual([80, 80, 60]);
    expect(r.lines).toBe(73);
    // Core shown: actions (from the grades), tools, scale. Results is not.
    expect(r.coverage).toMatchObject({ score: 75, marks: { actions: "shown", results: "applies" }, shape: { amount: true, repeats: true, order: false } });
    expect(r.score).toBe(74);
  });

  it("gives full coverage when all four core items are shown", () => {
    const r = buildRoleResult(role(texts), { ...model(withResult), coverage: allCore }, "fp");
    expect(r.coverage?.score).toBe(100);
    expect(r.score).toBe(Math.round(0.6 * r.lines! + 40));
  });

  it("never moves the number for the four conditional items", () => {
    const base = buildRoleResult(role(texts), { ...model(withResult), coverage: allCore }, "fp").score;
    for (const mark of ["shown", "applies", "unknown", "na"] as const) {
      const r = buildRoleResult(role(texts), { ...model(withResult), coverage: { ...allCore, leadership: mark, seniority: mark, people: mark, domain: mark } }, "fp");
      expect(r.score).toBe(base);
    }
  });

  it("counts 3 to 4 lines as the right amount (score/14)", () => {
    const amount = (n: number) => {
      const lines = Array.from({ length: n }, (_, i) => `Did task ${i}`);
      return buildRoleResult(role(lines), { ...model(lines.map((_, i) => mb(`b${i + 1}`))), coverage: allCore }, "fp").coverage?.shape.amount;
    };
    expect([2, 3, 4, 5].map(amount)).toEqual([false, true, true, false]);
  });

  it("never moves the number for the shape", () => {
    // Eight lines, one repeated, no result first: every shape check fails, the score is the same formula.
    const many = Array.from({ length: 8 }, (_, i) => `Did task ${i}`);
    const graded = many.map((_, i) => mb(`b${i + 1}`, g("specific", "specific", "specific", "missing")));
    const r = buildRoleResult(role(many), { ...model(graded), coverage: allCore }, "fp");
    expect(r.coverage?.shape).toMatchObject({ amount: false, order: false });
    // results not shown (no specific impact): 3 of 4 core items.
    expect(r.coverage?.score).toBe(75);
    expect(r.score).toBe(Math.round(0.6 * r.lines! + 0.4 * 75));
  });

  it("drops a core item that is not shown: 3 of 4 is 75", () => {
    const r = buildRoleResult(role(texts), { ...model(withResult), coverage: { ...allCore, tools: "applies" } }, "fp");
    expect(r.coverage?.score).toBe(75);
  });

  it("counts a result first, and a core parameter the model calls not applicable as not shown", () => {
    const r = buildRoleResult(role(texts), { ...model(withResult), coverage: { ...marks, scale: "na" } }, "fp");
    expect(r.coverage).toMatchObject({ marks: { scale: "applies", results: "shown" }, shape: { order: true } });
    // actions, tools, results: 3 of 4.
    expect(r.coverage?.score).toBe(75);
  });

  it("lists the conditional items worth adding, leaving out those that don't apply", () => {
    const r = buildRoleResult(role(texts), { ...model(bullets), coverage: { ...marks, leadership: "na", seniority: "applies", people: "shown", domain: "unknown" } }, "fp");
    expect(worthAdding(r.coverage!)).toEqual([
      { param: "seniority", shown: false },
      { param: "people", shown: true },
      { param: "domain", shown: false },
    ]);
  });

  it("caps concise by length, whatever the model says", () => {
    expect(conciseGrade("x".repeat(440), "specific")).toBe("specific");
    expect(conciseGrade("x".repeat(441), "specific")).toBe("missing");
    expect(conciseGrade("short", "partial")).toBe("partial");
    const r = buildRoleResult(role(["y".repeat(441)]), model([mb("b1")]), "fp");
    expect(r.bullets[0]).toMatchObject({ concise: "missing", score: 90 });
  });

  it("keeps the role-wide marks when one bullet is graded again", () => {
    const stored = buildRoleResult(role(texts), { ...model(bullets), coverage: marks }, "old");
    const again = mergeGrades(role(texts), stored, [mb("b3")], "new");
    expect(again.coverage?.marks).toMatchObject({ tools: "shown", scale: "shown", leadership: "shown", results: "shown" });
  });
});

describe("options with a blank and its amounts (score/12)", () => {
  const ask = (options: string[], amounts?: string[]) =>
    mb("b1", { ...g("specific", "specific", "specific", "partial"), issue: "impact", question: "What changed?", options, ...(amounts ? { amounts } : {}) });

  it("finds a blank", () => {
    expect(hasBlank("Increased sales by …%")).toBe(true);
    expect(hasBlank("Orders shipped same day")).toBe(false);
  });

  it("accepts amounts on the model's answer and keeps it optional", () => {
    expect(ModelScoreSchema.safeParse(model([ask(["Increased sales by …%"], ["Under 10", "10–25"])])).success).toBe(true);
    expect(ModelScoreSchema.safeParse(model([ask(["Increased sales by …%"])])).success).toBe(true);
    expect(ModelScoreSchema.safeParse(model([ask(["x"], ["a", "b", "c", "d", "e"])])).success).toBe(false);
  });

  it("passes amounts through to the bullet question when an option has a blank", () => {
    const r = buildRoleResult(role(["Ran the store."]), model([ask(["Increased sales by …%", "Orders shipped same day"], ["Under 10", "10–25", "25–50", "50+"])]), "fp");
    expect(r.questions[0]).toMatchObject({ options: ["Increased sales by …%", "Orders shipped same day"], amounts: ["Under 10", "10–25", "25–50", "50+"] });
  });

  it("drops amounts when no option has a blank, and an option with two blanks", () => {
    const r = buildRoleResult(role(["Ran the store."]), model([ask(["Orders shipped same day", "Cut … by …%"], ["Under 10"])]), "fp");
    expect(r.questions[0]!.options).toEqual(["Orders shipped same day"]);
    expect(r.questions[0]!.amounts).toBeUndefined();
  });

  it("drops an amount without a number, since the answer box only knows a filled blank by its digits", () => {
    const r = buildRoleResult(role(["Ran the store."]), model([ask(["Increased sales by …%"], ["Dozens", "10–25"])]), "fp");
    expect(r.questions[0]!.amounts).toEqual(["10–25"]);
  });

  it("drops an amount that is an exact number", () => {
    const r = buildRoleResult(role(["Ran the store."]), model([ask(["Increased sales by …%"], ["15", "10–25", "50+"])]), "fp");
    expect(r.questions[0]!.amounts).toEqual(["10–25", "50+"]);
  });

  it("passes amounts through on role questions", () => {
    const r = buildRoleResult(role(["Ran the store."]), { ...model([mb("b1")]), roleQuestions: [
      { text: "How big was the work?", options: ["About … stores"], topic: "other", amounts: ["Under 10", "10–50", "50+"] },
    ] }, "fp");
    expect(r.roleQuestions[0]).toMatchObject({ options: ["About … stores"], amounts: ["Under 10", "10–50", "50+"] });
  });

  it("reads a stored result from before score/12 without amounts", () => {
    const r = buildRoleResult(role(["Ran the store."]), model([ask(["Orders shipped same day"])]), "fp");
    const old = JSON.parse(JSON.stringify(r));
    expect(RoleResultSchema.safeParse(old).success).toBe(true);
  });
});

describe("a number earns the Result points once (score/15)", () => {
  const three = ["Consolidated budgets across 10–25 departments.", "Led reporting across 10–25 departments.", "Analysed variances in Excel."];
  const marks = { tools: "shown", scale: "shown", leadership: "na", seniority: "na", people: "na", domain: "na" } as const;

  it("scores a later line that only says the number again as a line with no result, and says where the number is", () => {
    const r = buildRoleResult(role(three), { ...model([mb("b1"), mb("b2"), mb("b3")]), coverage: marks }, "fp");
    expect(r.bullets[0]).toMatchObject({ score: 100, impact: "specific", issue: "none" });
    expect(r.bullets[0]).not.toHaveProperty("said");
    expect(r.bullets[1]).toMatchObject({
      score: 80, impact: "missing", issue: "impact", tip: null, question: null,
      said: { text: "10–25", line: 1, impact: "specific" },
    });
    expect(r.bullets[2]).toMatchObject({ score: 100, impact: "specific" });
    expect(r.bullets[2]).not.toHaveProperty("said");
    expect(r.lines).toBe(93);
    // The role still shows a result: what the role shows is read from the grader's own grades.
    expect(r.coverage?.marks.results).toBe("shown");
    expect(r.score).toBe(96);
  });

  it("keeps the grader's tip when another part of the line is the bigger gap", () => {
    const r = buildRoleResult(role(three), model([
      mb("b1"), mb("b2", { ...g("specific", "specific", "partial", "specific"), issue: "specificity", tip: "Name the reports.", question: "Which reports?" }), mb("b3"),
    ]), "fp");
    expect(r.bullets[1]).toMatchObject({ impact: "missing", issue: "specificity", tip: "Name the reports.", question: "Which reports?", said: { text: "10–25", line: 1, impact: "specific" } });
    expect(r.bullets[1]?.score).toBe(70);
  });

  it("leaves a number that counts something else alone", () => {
    const r = buildRoleResult(role(["Managed 3 projects.", "Led a team of 3."]), model([mb("b1"), mb("b2")]), "fp");
    expect(r.bullets.map((b) => b.score)).toEqual([100, 100]);
    expect(r.bullets[1]).not.toHaveProperty("said");
  });

  it("marks a range said again in other words", () => {
    const r = buildRoleResult(role(["Served 40–60 outbound shipments a week.", "Booked carriers for the 40–60 weekly shipments."]), model([mb("b1"), mb("b2")]), "fp");
    expect(r.bullets[1]).toMatchObject({ score: 80, said: { text: "40–60", line: 1, impact: "specific" } });
  });

  it("keeps the points of a line with a number of its own", () => {
    const r = buildRoleResult(role(["Planned stock for 12 stores.", "Ran promotions for 12 stores, cutting returns by 8%."]), model([mb("b1"), mb("b2")]), "fp");
    expect(r.bullets[1]).toMatchObject({ score: 100, impact: "specific" });
    expect(r.bullets[1]).not.toHaveProperty("said");
  });

  it("does not mark a duplicate or a placeholder", () => {
    const r = buildRoleResult(
      role(["Planned stock for 12 stores.", "Handled stock planning for 12 stores.", "Lorem ipsum for 12 stores"]),
      model([mb("b1"), mb("b2", { duplicateOf: "b1", issue: "duplicate" }), mb("b3")]), "fp",
    );
    expect(r.bullets[1]).toMatchObject({ score: 0, issue: "duplicate", impact: "specific" });
    expect(r.bullets[1]).not.toHaveProperty("said");
    expect(r.bullets[2]).toMatchObject({ score: 0, issue: "example" });
    expect(r.bullets[2]).not.toHaveProperty("said");
  });

  it("does not count a number that only sample text above the line says", () => {
    const r = buildRoleResult(role(["Lorem ipsum for 12 stores", "Planned stock for 12 stores.", "Ran promotions for 12 stores."]), model([mb("b1"), mb("b2"), mb("b3")]), "fp");
    expect(r.bullets[0]).toMatchObject({ score: 0, issue: "example" });
    expect(r.bullets[1]).toMatchObject({ score: 100, impact: "specific" });
    expect(r.bullets[1]).not.toHaveProperty("said");
    // The position is still the line's place in the role.
    expect(r.bullets[2]).toMatchObject({ score: 80, said: { text: "12", line: 2, impact: "specific" } });
  });

  it("gives a line graded with the others its Result grade back when the earlier line no longer holds the number", () => {
    const stored = buildRoleResult(role(three), model([mb("b1"), mb("b2"), mb("b3")]), "old");
    expect(stored.bullets[1]?.said).toBeDefined();
    const changed = role(["Consolidated the operating budgets.", three[1]!, three[2]!]);
    const merged = mergeGrades(changed, stored, [mb("b1", { impact: "missing", issue: "impact" })], "new");
    expect(merged.bullets[1]).toMatchObject({ score: 100, impact: "specific", issue: "none" });
    expect(merged.bullets[1]).not.toHaveProperty("said");
  });

  it("marks a stored line when an earlier line gains its number", () => {
    const before = role(["Consolidated the operating budgets.", three[1]!, three[2]!]);
    const stored = buildRoleResult(before, model([mb("b1", { impact: "missing", issue: "impact" }), mb("b2"), mb("b3")]), "old");
    expect(stored.bullets[1]).not.toHaveProperty("said");
    const merged = mergeGrades(role(three), stored, [mb("b1")], "new");
    expect(merged.bullets[1]).toMatchObject({ score: 80, impact: "missing", said: { text: "10–25", line: 1, impact: "specific" } });
  });

  it("reads a stored result with and without the mark, and refuses a line 0", () => {
    const r = buildRoleResult(role(three), model([mb("b1"), mb("b2"), mb("b3")]), "fp");
    expect(RoleResultSchema.parse(r).bullets[1]?.said).toEqual({ text: "10–25", line: 1, impact: "specific" });
    const plain = { ...r, bullets: r.bullets.map(({ said: _said, ...b }) => b) };
    expect(RoleResultSchema.parse(plain).bullets[1]).not.toHaveProperty("said");
    const broken = { ...r, bullets: r.bullets.map((b) => (b.said ? { ...b, said: { ...b.said, line: 0 } } : b)) };
    expect(RoleResultSchema.safeParse(broken).success).toBe(false);
  });
});
