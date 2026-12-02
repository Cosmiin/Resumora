import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyCv, type JobExtraction, type MatchLabel, type MatchScore } from "@resumora/shared";
import { fakeModel } from "./fake-model.ts";
import { memoryTailorRepo, type MemoryTailorStore } from "./memory-repo.ts";
import { scoreMatch } from "./score.ts";
import { supabaseTailorAdmin, supabaseTailorRepo } from "./supabase-repo.ts";

const job: JobExtraction = {
  title: "Engineer", company: "Acme", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "unknown", salary: null, summary: "Build software", responsibilities: ["Use SQL"],
  requirements: [{ text: "TypeScript", kind: "must", category: "skill" }],
  benefits: ["Private insurance"], applyBy: null, isJobPosting: true,
};
const label = (ref = "r0", changes: Partial<MatchLabel> = {}): MatchLabel => ({
  ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status: "met",
  evidence: "Built TypeScript services with SQL.", inferred: false, ...changes,
});
const input = () => {
  const cv = emptyCv();
  cv.basics.summary = "Built TypeScript services with SQL.";
  return { userId: "user-a", cv, job, keptInferred: new Set<string>() };
};
const answer = () => ({ labels: [label(), label("k:TypeScript"), label("k:SQL")], cvSeniority: "unknown" });

describe("scoreMatch", () => {
  it.each([
    ["missing", false, false, false, "previous"],
    ["met", true, false, false, "previous"],
    ["missing", false, true, false, "missing"],
    // A guess made from words that are still on the CV stands against "missing" (it stays a guess, counted half).
    ["missing", false, false, true, "previous"],
    // Against a new guess or partial match it is no stronger: the new label is kept.
    ["partial", false, false, true, "new"],
  ] as const)("rescores r4 (%s, inferred=%s, rewritten=%s, previously inferred=%s): %s", async (status, inferred, rewritten, previouslyInferred, expected) => {
    const evidence = "Designed onboarding workflows";
    const cv = input().cv;
    cv.experience = [{ id: "role", company: "Example", title: "Designer", location: "", startDate: "2020", endDate: "2022",
      current: false, description: "", notes: [], bullets: [{ id: "bullet", text: rewritten ? "Improved the onboarding process" : evidence }] }];
    const work = { ...input(), cv, job: { ...job, requirements: Array.from({ length: 5 }, (_, i) => ({ ...job.requirements[0]!, text: `Requirement ${i}` })) },
      previous: [label("r4", { evidence, inferred: previouslyInferred })] };
    const model = fakeModel(() => ({ cvSeniority: "unknown", labels: [
      ...work.job.requirements.map((_, i) => label(`r${i}`, { status, inferred, evidence: status === "missing" ? null : evidence })), label("k:SQL"),
    ] }));
    const result = await scoreMatch({ model: model.deps }, work);
    expect(result.labels.find((item) => item.ref === "r4")).toEqual(expected === "previous" ? work.previous[0]
      : expected === "new" ? label("r4", { status, inferred, evidence }) : label("r4", { status: "missing", evidence: null }));
  });

  it("lets the strongest earlier label still quoted stand, wherever it is in the list", async () => {
    const work = { ...input(), previous: [label("k:sql", { status: "partial" }), label("k:SQL", { evidence: "words no longer on the CV" }), label("k:SQL")] };
    const model = fakeModel(() => ({ cvSeniority: "unknown", labels: [label(), label("k:SQL", { status: "missing", evidence: null })] }));
    const result = await scoreMatch({ model: model.deps }, { ...work, job: { ...job, keywords: ["SQL"] } });
    expect(result.labels.find((item) => item.ref === "k:SQL")).toEqual(label("k:SQL"));
  });

  it("uses the level it is given instead of the model's reading, and keeps it on the score", async () => {
    const senior = { ...job, seniority: "senior" as const };
    const model = fakeModel(() => ({ ...answer(), cvSeniority: "junior" }));
    const given = await scoreMatch({ model: model.deps }, { ...input(), job: senior, seniority: "senior" });
    expect(given.cvSeniority).toBe("senior");
    expect(given.parts.seniority).toMatchObject({ points: 1 });
    const read = await scoreMatch({ model: model.deps }, { ...input(), job: senior });
    expect(read.cvSeniority).toBe("junior");
    expect(read.parts.seniority).toMatchObject({ points: 0 });
  });

  it.each([["missing", "partial"], ["partial", "partial"], ["met", "met"]] as const)(
    "keeps a previous partial match while its evidence remains, when the new label is %s", async (status, expected) => {
      const work = input();
      work.cv.basics.summary = "Designed onboarding workflows";
      const previous = label("k:sql", { status: "partial", evidence: "Designed onboarding workflows" });
      const model = fakeModel(() => ({ ...answer(), labels: [label(), label("k:SQL", status === "missing"
        ? { status, evidence: null } : { status, evidence: "Designed onboarding workflows" })] }));
      const result = await scoreMatch({ model: model.deps }, { ...work, previous: [previous] });
      expect(result.labels.find((item) => item.ref === "k:SQL")?.status).toBe(expected);
    });

  it.each([true, false])("keeps previous keyword matches only while every evidence part remains (all present=%s)", async (present) => {
    const work = input();
    work.cv.basics.summary = present ? "Designed onboarding workflows using SQL" : "Designed onboarding workflows";
    const previous = label("k:sql", { evidence: "Designed onboarding workflows | SQL" });
    const model = fakeModel(() => ({ ...answer(), labels: [label(), label("k:SQL", { status: "missing", evidence: null })] }));
    const result = await scoreMatch({ model: model.deps }, { ...work, previous: [previous] });
    expect(result.labels.find((item) => item.ref === "k:SQL")).toEqual(present
      ? { ...previous, ref: "k:SQL" } : label("k:SQL", { status: "missing", evidence: null }));
  });

  it("labels exactly the job's own ATS keywords when it has them: extras are dropped, skipped ones are missing", async () => {
    const work = { ...input(), job: { ...job, keywords: ["SQL", "Power BI", "Kanban"] } };
    // "Kanban" is in no requirement or duty; "TypeScript" is not one of the job's keywords; "Power BI" is skipped.
    const model = fakeModel(() => ({ cvSeniority: "unknown", labels: [label(), label("k:SQL"), label("k:TypeScript"),
      label("k:Kanban", { status: "missing", evidence: null })] }));
    const result = await scoreMatch({ model: model.deps }, work);
    expect(result.labels.filter((item) => item.kind === "keyword")).toEqual([
      label("k:SQL"), label("k:Kanban", { status: "missing", evidence: null }), label("k:Power BI", { status: "missing", evidence: null }),
    ]);
    const sent = JSON.parse((model.requests[0]!.messages as { content: string }[])[1]!.content);
    expect(sent.keywords).toEqual([{ ref: "k:SQL", term: "SQL" }, { ref: "k:Power BI", term: "Power BI" }, { ref: "k:Kanban", term: "Kanban" }]);
  });

  it("scores requirement and keyword labels using the cheap model and logs the task", async () => {
    const model = fakeModel(answer);
    model.deps.providers[0]!.strongModel = "expensive";
    const score = await scoreMatch({ model: model.deps }, input());
    expect(score).toMatchObject({ policy: "match/1", total: 100, band: "excellent", capped: false });
    expect(score.labels).toEqual(answer().labels);
    expect(model.requests[0]?.model).toBe("m");
    expect(model.logged[0]).toMatchObject({ task: "tailor_score", userId: "user-a", status: "ok" });
  });

  it("scores a junior CV lower than a senior CV for a senior job", async () => {
    const work = { ...input(), job: { ...job, seniority: "senior" as const } };
    const juniorModel = fakeModel(() => ({ ...answer(), cvSeniority: "junior" }));
    const seniorModel = fakeModel(() => ({ ...answer(), cvSeniority: "senior" }));
    const junior = await scoreMatch({ model: juniorModel.deps }, work);
    const senior = await scoreMatch({ model: seniorModel.deps }, work);
    expect(junior.total).toBe(89);
    expect(senior.total).toBe(100);
  });

  it.each(["met", "partial"] as const)("downgrades invented %s evidence, including inferred claims", async (status) => {
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, status, evidence: "Managed 50 engineers.", inferred: true })) }));
    const score = await scoreMatch({ model: model.deps }, input());
    expect(score.labels).toEqual(answer().labels.map((label) => ({ ...label, status: "missing", evidence: null, inferred: false })));
    expect(score).toMatchObject({ total: 0, capped: true });
  });

  it.each([null, ""])("does not award points without evidence (%s)", async (evidence) => {
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, evidence })) }));
    expect((await scoreMatch({ model: model.deps }, input())).total).toBe(0);
  });

  it("keeps the header out of the user message and evidence check", async () => {
    const work = input();
    const privateFields = {
      fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.test",
      phone: "+40 123456789", location: "Private address", website: "https://ada.example.test",
      linkedin: "https://linkedin.com/in/ada",
    };
    Object.assign(work.cv.basics, privateFields, { titles: ["Software Engineer"] });
    const original = structuredClone(work.cv);
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, evidence: privateFields.fullName })) }));
    const score = await scoreMatch({ model: model.deps }, work);
    const messages = model.requests[0]?.messages as { role: string; content: string }[];
    const user = messages.find((message) => message.role === "user")!.content;
    for (const value of Object.values(privateFields)) expect(user).not.toContain(value);
    expect(user).toContain("Software Engineer");
    expect(score.labels[0]?.status).toBe("missing");
    expect(work.cv).toEqual(original);
  });

  it("rejects layout-only evidence in an empty CV and omits layout from the user message", async () => {
    const work = { ...input(), cv: emptyCv() };
    const model = fakeModel(() => ({
      ...answer(), labels: answer().labels.map((label) => ({ ...label, evidence: "languages" })),
    }));
    const score = await scoreMatch({ model: model.deps }, work);
    expect(score.labels[0]).toMatchObject({ status: "missing", evidence: null });
    expect(score.total).toBe(0);
    const messages = model.requests[0]?.messages as { role: string; content: string }[];
    const user = JSON.parse(messages.find((message) => message.role === "user")!.content);
    expect(user.cv).not.toHaveProperty("layout");
  });

  it("checks evidence against unescaped CV text", async () => {
    const work = input();
    work.cv.basics.summary = 'Built "TypeScript" services.\nUsed SQL.';
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, evidence: work.cv.basics.summary })) }));
    expect((await scoreMatch({ model: model.deps }, work)).total).toBe(100);
  });

  it("accepts evidence quoted from several CV values joined with \" | \", only when every part is in the CV", async () => {
    const work = input();
    work.job = { ...job, requirements: [{ text: "English and Romanian", kind: "must", category: "language" }] };
    work.cv.languages = [{ id: "l1", name: "Romanian", level: "Native" }, { id: "l2", name: "English", level: "C1" }];
    const reply = (evidence: string) => () => ({ labels: [label("r0", { evidence }), label("k:SQL")], cvSeniority: "unknown" });
    const both = await scoreMatch({ model: fakeModel(reply("Romanian | English")).deps }, work);
    expect(both.labels[0]).toMatchObject({ status: "met", evidence: "Romanian | English" });
    const invented = await scoreMatch({ model: fakeModel(reply("Romanian | German")).deps }, work);
    expect(invented.labels[0]).toMatchObject({ status: "missing", evidence: null });
    const model = fakeModel(reply("Romanian"));
    await scoreMatch({ model: model.deps }, work);
    expect(JSON.stringify(model.requests[0])).toContain(' | ');
  });

  describe("fluent or advanced language requirements", () => {
    const languageJob = (text: string): JobExtraction => ({ ...job, requirements: [{ text, kind: "must", category: "language" }] });
    const missing = () => ({ labels: [label("r0", { status: "missing", evidence: null }), label("k:SQL")], cvSeniority: "unknown" });
    const run = async (text: string, languages: { name: string; level: string }[], reply = missing) => {
      const work = { ...input(), job: languageJob(text) };
      work.cv.languages = languages.map((language, i) => ({ id: `l${i}`, ...language }));
      return (await scoreMatch({ model: fakeModel(reply).deps }, work)).labels[0];
    };

    it.each(["C2", "C1", "Native", "Fluent", "Advanced", "c1 (advanced)"])("counts English at %s as met, whatever the AI said", async (level) => {
      expect(await run("Fluent English, both spoken and written (advanced level).", [{ name: "English", level }]))
        .toEqual({ ref: "r0", kind: "requirement", status: "met", evidence: `English | ${level}`, inferred: false });
    });

    it("needs every language the requirement names", async () => {
      const text = "Fluent English and Romanian";
      expect(await run(text, [{ name: "English", level: "C2" }])).toMatchObject({ status: "missing" });
      expect(await run(text, [{ name: "English", level: "C2" }, { name: "Romanian", level: "B1" }])).toMatchObject({ status: "missing" });
      expect(await run(text, [{ name: "English", level: "C2" }, { name: "Romanian", level: "Native" }]))
        .toMatchObject({ status: "met", evidence: "English | C2 | Romanian | Native" });
    });

    it.each([
      ["a lower level", "Fluent English", "B2"],
      ["a requirement that is not fluent or advanced", "Basic English", "C2"],
      ["a language the requirement does not name", "Fluent German", "C2"],
    ])("leaves the AI's label for %s", async (_, text, level) => {
      expect(await run(text, [{ name: "English", level }])).toMatchObject({ status: "missing", evidence: null });
    });

    it("applies only to language requirements, not a skill that also names a language", async () => {
      const work = { ...input(), job: { ...job, requirements: [{ text: "Advanced English and Excel skills", kind: "must" as const, category: "skill" as const }] } };
      work.cv.languages = [{ id: "l0", name: "English", level: "C2" }];
      const score = await scoreMatch({ model: fakeModel(missing).deps }, work);
      expect(score.labels[0]).toMatchObject({ status: "missing", evidence: null });
    });
  });

  it("tells the AI that clear work evidence is a full match and inferred is only for real guesses", async () => {
    const model = fakeModel(answer);
    await scoreMatch({ model: model.deps }, input());
    const system = (model.requests[0]?.messages as { role: string; content: string }[]).find((m) => m.role === "system")!.content;
    expect(system).toContain("high confidence");
    expect(system).toContain("label it met with inferred false");
    expect(system).toContain("inferred to true only for a real guess");
  });

  it("awards no points for missing labels even if the model marks them inferred", async () => {
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, status: "missing", evidence: null, inferred: true })) }));
    expect(await scoreMatch({ model: model.deps }, input())).toMatchObject({ total: 0, capped: true });
  });

  it("passes kept inferred labels to the shared scorer", async () => {
    const model = fakeModel(() => ({ ...answer(), labels: answer().labels.map((label) => ({ ...label, inferred: true })) }));
    const work = input();
    expect((await scoreMatch({ model: model.deps }, work)).total).toBe(50);
    work.keptInferred = new Set(["r0", "k:TypeScript", "k:SQL"]);
    expect((await scoreMatch({ model: model.deps }, work)).total).toBe(100);
  });

  it("drops invalid and duplicate keyword labels instead of failing, and matches keyword terms case-insensitively", async () => {
    const work = input();
    work.job = { ...job, title: "Business Analyst, Process Automation", responsibilities: ["Use SQL", "Drive process automation"] };
    const model = fakeModel(() => ({
      ...answer(),
      labels: [label(), label("k:Process Automation"), label("k:Insurance"), label("k:SQL"), label("k:sql"), label("k:TypeScript")],
    }));
    const score = await scoreMatch({ model: model.deps }, work);
    expect(score.labels.map((item) => item.ref)).toEqual(["r0", "k:Process Automation", "k:SQL", "k:TypeScript"]);
  });

  it("scores on requirements alone when every keyword label is dropped", async () => {
    const model = fakeModel(() => ({ ...answer(), labels: [label(), label("k:insurance")] }));
    const score = await scoreMatch({ model: model.deps }, input());
    expect(score.labels.map((item) => item.ref)).toEqual(["r0"]);
  });

  it.each([
    [], [label(), label()], [label("r9")], [label(), label("r9"), label("k:SQL")],
  ])("rejects missing, duplicate or unknown requirement labels: %j", async (...labels) => {
    const model = fakeModel(() => ({ ...answer(), labels }));
    await expect(scoreMatch({ model: model.deps }, input())).rejects.toMatchObject({ code: "ai_failed" });
  });

  it("rejects requirement-only replies when the job has requirements", async () => {
    const model = fakeModel(() => ({ ...answer(), labels: [label()] }));
    await expect(scoreMatch({ model: model.deps }, input())).rejects.toMatchObject({ code: "ai_failed" });
  });

  it("reports fake provider failures as ai_failed", async () => {
    const model = fakeModel(answer, 503);
    await expect(scoreMatch({ model: model.deps }, input())).rejects.toMatchObject({ code: "ai_failed" });
  });
});

describe("score repositories", () => {
  afterEach(() => vi.unstubAllGlobals());

  const storedScore: MatchScore = {
    policy: "match/1", total: 0, band: "low", capped: true, cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior",
    parts: { requirements: { points: 0, max: 100 }, keywords: null, seniority: null, langEdu: null },
    labels: [label("r0", { status: "missing", evidence: null })],
  };

  it("isolates users, jobs, targets and tailored copies and returns independent scores", async () => {
    const store: MemoryTailorStore = new Map();
    const repo = memoryTailorRepo("a", store);
    expect(await repo.getScore("job", "base")).toBeNull();
    const score = structuredClone(storedScore);
    await repo.saveScore("job", "base", null, score);
    score.total = 99;
    expect(await repo.getScore("job", "base")).toEqual(storedScore);
    expect(await memoryTailorRepo("b", store).getScore("job", "base")).toBeNull();
    expect(await repo.getScore("other", "base")).toBeNull();
    expect(await repo.getScore("job", "tailored")).toBeNull();
    await repo.saveScore("job", "tailored", "copy-a", storedScore);
    await repo.saveScore("job", "tailored", "copy-b", { ...storedScore, total: 50 });
    expect(await repo.getScore("job", "tailored", "copy-a")).toEqual(storedScore);
    expect((await repo.getScore("job", "tailored"))?.total).toBe(50);
    expect(await repo.getScore("job", "tailored", "copy-c")).toBeNull();
    const read = (await repo.getScore("job", "base"))!;
    read.labels.length = 0;
    expect(await repo.getScore("job", "base")).toEqual(storedScore);
    await repo.saveScore("job", "base", null, { ...storedScore, total: 60 });
    expect((await repo.getScore("job", "base"))?.total).toBe(60);
  });

  it("round-trips all score fields through Supabase using the user's token", async () => {
    let row: Record<string, unknown> | null = null;
    const urls: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer user-token");
      urls.push(new URL(url));
      if (init.method === "POST") {
        row = JSON.parse(String(init.body));
        return new Response(null, { status: 201 });
      }
      return Response.json(row);
    }));
    const repo = supabaseTailorRepo(
      { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" },
      { id: "a", token: "user-token" },
    );
    expect(await repo.getScore("job", "base")).toBeNull();
    await repo.saveScore("job", "tailored", "copy-a", storedScore);
    expect(row).toMatchObject({ user_id: "a", job_id: "job", target: "tailored", tailored_cv_id: "copy-a" });
    // The level the score read is kept with the other metadata: the tailored score of the same career reuses it.
    expect(row).toHaveProperty("parts", { ...storedScore.parts, capped: true, cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior" });
    expect(await repo.getScore("job", "tailored", "copy-a")).toEqual(storedScore);
    const params = urls.at(-1)!.searchParams;
    expect(params.get("job_id")).toBe("eq.job");
    expect(params.get("target")).toBe("eq.tailored");
    expect(params.get("tailored_cv_id")).toBe("eq.copy-a");
    expect(params.get("order")).toBe("created_at.desc");
    expect(params.get("limit")).toBe("1");
  });

  it("surfaces Supabase read and write failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "permission denied" }, { status: 403 })));
    const repo = supabaseTailorRepo(
      { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" },
      { id: "a", token: "user-token" },
    );
    await expect(repo.getScore("job", "base")).rejects.toThrow("match_scores select failed");
    await expect(repo.saveScore("job", "base", null, storedScore)).rejects.toThrow("match_scores insert failed");
  });

  it("round-trips base score metadata through the queue repository", async () => {
    let row: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        row = JSON.parse(String(init.body));
        return new Response(null, { status: 201 });
      }
      return Response.json(row);
    }));
    const repo = supabaseTailorAdmin({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" }).tailorRepo("a");
    await repo.saveScore("job", storedScore);
    expect(row).toMatchObject({ target: "base", parts: { cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior" } });
    expect(await repo.getScore("job")).toEqual(storedScore);
    expect((await repo.getScore("job"))?.parts).toEqual(storedScore.parts);
  });

  it("loads older scores without the new metadata in both repositories", async () => {
    const older = { ...storedScore };
    delete older.cappedBy;
    delete older.requirementTexts;
    delete older.cvSeniority;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...older, parts: { ...older.parts, capped: older.capped } })));
    const repo = supabaseTailorRepo({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" }, { id: "a", token: "user-token" });
    const admin = supabaseTailorAdmin({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" }).tailorRepo("a");
    expect(await repo.getScore("job", "base")).toEqual(older);
    expect(await admin.getScore("job")).toEqual(older);
  });
});
