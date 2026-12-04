import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiBusyError, AiInputRejectedError, AiOutputTooLongError, AiUnavailableError } from "../ai/call-model.ts";

/** Set to make callModel throw this error instead of calling the (fake) provider. */
const forced = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("../ai/call-model.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ai/call-model.ts")>();
  return {
    ...real,
    callModel: (...args: Parameters<typeof real.callModel>) => {
      if (forced.error) return Promise.reject(forced.error);
      return real.callModel(...args);
    },
  };
});
import { RoleResultSchema, SCORE_POLICY, buildRoleResult, emptyCv, fingerprint, type CvContent, type Experience } from "@resumora/shared";
import { ApiError } from "../errors.ts";
import { memoryCvRepo } from "../cv/memory-repo.ts";
import { memoryInsightsRepo } from "./memory-repo.ts";
import { GRADE_TOKENS, aiError, gradeBullets, gradeWithCoverage, scoreRole } from "./score.ts";
import { moreNote, scoreSystemPrompt, scoreUserMessage } from "./prompts.ts";
import { allSpecific, fakeModel, roleWith } from "./fake-model.ts";

let cv: ReturnType<typeof memoryCvRepo>;
let insights: ReturnType<typeof memoryInsightsRepo>;
let content: CvContent;

async function save(...roles: Experience[]) {
  content = { ...emptyCv("en"), experience: roles };
  await cv.save(content, (await cv.get()).version);
}
const fp = (r: Experience) => fingerprint(r, content.locale);

beforeEach(() => {
  forced.error = null;
  cv = memoryCvRepo();
  insights = memoryInsightsRepo("user-1");
});

const run = (model: ReturnType<typeof fakeModel>, role: Experience, sent = fp(role)) =>
  scoreRole({ cv, insights, model: model.deps, userId: "user-1" }, { roleId: role.id, fingerprint: sent });

describe("scoreRole", () => {
  it.each(["cached", "pending", "fresh"])("drops answered role questions from %s results without changing the fingerprint", async (source) => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const answer = {
      ...allSpecific(role),
      roleQuestions: [
        { text: "  Which tools did you use?  ", options: ["Excel", "SAP", "Workday"] },
        { text: "Who did you report to?", options: ["The CEO", "A department head", "The owner"] },
      ],
    };
    const stored = buildRoleResult(role, answer, fp(role));
    if (source === "cached") await insights.put(role.id, stored);
    if (source === "pending") {
      await insights.put(role.id, { ...stored, fingerprint: "old" });
      await insights.putPending(role.id, stored);
    }
    role.notes.push({ id: "n1", question: "  WHICH TOOLS DID YOU USE?  ", answer: "SAP", via: ["type"], askedAt: "2026-11-06T00:00:00Z" });
    await save(role);
    expect(fp(role)).toBe(stored.fingerprint);
    const model = fakeModel(() => answer);
    const result = await run(model, role);
    expect(result.roleQuestions).toEqual([
      { id: "rq2", text: "Who did you report to?", options: ["The CEO", "A department head", "The owner"], kind: "role", topic: "other" },
    ]);
    expect(result.fingerprint).toBe(stored.fingerprint);
    role.notes.push({ id: "n2", question: "who did you report to?", answer: "The CEO", via: ["type"], askedAt: "2026-11-06T00:01:00Z" });
    await save(role);
    expect((await run(model, role)).roleQuestions).toEqual([]);
    expect(model.requests).toHaveLength(source === "fresh" ? 1 : 0);
  });

  it("re-scores a row stored under the old policy once", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const stored = buildRoleResult(role, allSpecific(role), fp(role));
    await insights.put(role.id, { ...stored, policy: "score/3" });
    const model = fakeModel(() => allSpecific(role));
    expect((await run(model, role)).policy).toBe(SCORE_POLICY);
    await run(model, role);
    expect(model.requests).toHaveLength(1);
  });

  it("the prompt covers tools, never asks about the company or the role's purpose, and allows at most 5 more", async () => {
    const role = roleWith(["Prepared payroll files."]);
    role.notes.push({ id: "n1", question: "What does the company do?", answer: "Acme runs payroll for small firms", via: ["type"], askedAt: "2026-11-06T00:00:00Z" });
    await save(role);
    const model = fakeModel(() => ({ ...allSpecific(role), thin: true,
      roleQuestions: [{ text: "What was the role for?", options: ["Payroll", "HR", "Finance"], topic: "purpose" },
        { text: "Which tools did you use?", options: ["SAP", "Excel"], topic: "tools" }] }));
    const result = await run(model, role);
    const sent = JSON.stringify(model.requests[0]?.messages);
    expect(sent).toContain("Never ask what the company does or what the role was for");
    expect(sent).toContain("First, topic tools");
    expect(sent).toContain("at most 5 more");
    expect(sent).toContain("Acme runs payroll for small firms");
    // A question about a retired topic is dropped even when a model still sends one.
    expect(result.roleQuestions.map((q) => q.topic)).toEqual(["tools"]);
    expect(result.thin).toBe(true);
  });

  it("tells the model the company and location, and never asks it to guess what the company does", async () => {
    const role = roleWith(["Prepared payroll files."], { company: "Philip Morris International", location: "Bucharest, Romania" });
    await save(role);
    const model = fakeModel(() => ({ ...allSpecific(role),
      roleQuestions: [{ text: "What does the company do?", options: [], topic: "company", proposal: "Makes tobacco and smoke-free products." }] }));
    const result = await run(model, role);
    const sent = JSON.stringify(model.requests[0]?.messages);
    expect(sent).toContain('Company (context only, not graded): \\"Philip Morris International\\"');
    expect(sent).toContain('Location (context only, not graded): \\"Bucharest, Romania\\"');
    expect(sent).not.toContain("proposal");
    expect(result.roleQuestions).toEqual([]);
  });

  it("leaves the company and location lines out when they are empty", () => {
    const user = scoreUserMessage(roleWith(["Prepared payroll files."], { company: "", location: "" }));
    expect(user).not.toContain("Company (context only");
    expect(user).not.toContain("Location (context only");
  });

  it("asks the model once for a missing row and stores the result", async () => {
    const role = roleWith(["Prepared employment contracts for temporary workers."]);
    await save(role);
    const model = fakeModel(() => allSpecific(role));
    const result = await run(model, role);
    expect(result.lines).toBe(100);
    // One perfect bullet with nothing known about the role: Lines 100, Coverage 50 (actions and results of the four).
    expect(result.score).toBe(80);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({ temperature: 0, max_completion_tokens: 1700 });
    expect(model.logged.map((l) => l.task)).toEqual(["enrich_score"]);
    expect(await insights.get(role.id)).toEqual(result);
  });

  it("returns a cached row with the same fingerprint and policy without a model call", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    await run(fakeModel(() => allSpecific(role)), role);
    const second = fakeModel(() => {
      throw new Error("should not be called");
    });
    expect((await run(second, role)).policy).toBe(SCORE_POLICY);
    expect(second.requests).toHaveLength(0);
  });

  it("promotes a matching pending result without a model call", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const predicted = buildRoleResult(role, allSpecific(role), fp(role));
    await insights.put(role.id, { ...predicted, fingerprint: "old" });
    await insights.putPending(role.id, predicted);
    const model = fakeModel(() => ({}));
    expect(await run(model, role)).toEqual(predicted);
    expect(model.requests).toHaveLength(0);
    expect(model.logged).toHaveLength(0);
    expect(await insights.get(role.id)).toEqual(predicted);
  });

  it("the matching main result wins over pending", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const main = buildRoleResult(role, allSpecific(role), fp(role));
    await insights.put(role.id, main);
    await insights.putPending(role.id, { ...main, score: 80 });
    const model = fakeModel(() => ({}));
    expect(await run(model, role)).toEqual(main);
    expect(model.requests).toHaveLength(0);
  });

  it("ignores pending results from score/1 or a different fingerprint", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const predicted = buildRoleResult(role, allSpecific(role), fp(role));
    await insights.put(role.id, { ...predicted, fingerprint: "old" });
    await insights.putPending(role.id, { ...predicted, policy: "score/1" });
    await insights.putPending(role.id, { ...predicted, fingerprint: "other" });
    const model = fakeModel(() => allSpecific(role));
    expect((await run(model, role)).policy).toBe(SCORE_POLICY);
    expect(model.requests).toHaveLength(1);
  });

  it("re-grades a stored score/2 row once", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const old = await run(fakeModel(() => allSpecific(role)), role);
    const stored = {
      roleId: role.id, policy: "score/2", fingerprint: old.fingerprint, score: old.score,
      bullets: old.bullets, nextStep: old.nextStep, questions: old.questions,
    };
    await insights.put(role.id, RoleResultSchema.parse(stored));
    const model = fakeModel(() => allSpecific(role));
    const result = await run(model, role);
    expect(result.policy).toBe(SCORE_POLICY);
    expect(await run(model, role)).toEqual(result);
    expect(model.requests).toHaveLength(1);
  });

  it("409 not_saved for a stale fingerprint, with no call", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const model = fakeModel(() => allSpecific(role));
    await expect(run(model, role, "stale")).rejects.toMatchObject({ status: 409, code: "not_saved" });
    expect(model.requests).toHaveLength(0);
  });

  it("409 not_saved for a role that is not in the saved CV", async () => {
    await save(roleWith(["x"]));
    const other = roleWith(["y"]);
    const failure = run(fakeModel(() => ({})), other);
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({ status: 409, code: "not_saved" });
  });

  it("scores and stores role questions for a role with no bullets", async () => {
    const role = roleWith([]);
    await save(role);
    const model = fakeModel(() => ({
      ...allSpecific(role),
      roleQuestions: [
        { text: "Which tools did you use?", options: ["Excel", "SAP", "Workday"] },
        { text: "Who did you report to?", options: ["The CEO", "A department head", "The owner"] },
      ],
    }));
    const result = await run(model, role);
    expect(result).toMatchObject({
      score: null, bullets: [], nextStep: null, questions: [],
      roleQuestions: [
        { id: "rq1", text: "Which tools did you use?", options: ["Excel", "SAP", "Workday"], kind: "role" },
        { id: "rq2", text: "Who did you report to?", options: ["The CEO", "A department head", "The owner"], kind: "role", topic: "other" },
      ],
    });
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({ max_completion_tokens: 1400 });
    expect(JSON.stringify(model.requests[0]?.messages)).toContain("[]");
    expect(await insights.get(role.id)).toEqual(result);
    expect(await run(model, role)).toEqual(result);
    expect(model.requests).toHaveLength(1);
  });

  it("502 and nothing stored when the model grades an id that was not sent or skips one", async () => {
    const role = roleWith(["One", "Two"]);
    await save(role);
    const extra = allSpecific(role);
    extra.bullets.push({ ...extra.bullets[0]!, id: "invented" });
    await expect(run(fakeModel(() => extra), role)).rejects.toMatchObject({ status: 502, code: "ai_bad_answer" });
    const missing = allSpecific(role);
    missing.bullets.pop();
    await expect(run(fakeModel(() => missing), role)).rejects.toMatchObject({ status: 502, code: "ai_bad_answer" });
    expect(await insights.list()).toEqual([]);
  });

  it("503 when every provider fails", async () => {
    const role = roleWith(["One"]);
    await save(role);
    await expect(run(fakeModel(() => ({}), 500), role)).rejects.toMatchObject({ status: 503 });
  });

  it("502 when the answer is cut off at the output limit", async () => {
    const role = roleWith(["One"]);
    await save(role);
    forced.error = new AiOutputTooLongError();
    await expect(run(fakeModel(() => ({})), role)).rejects.toMatchObject({ status: 502, code: "ai_bad_answer" });
  });

  it("503 when every provider rejects the input", async () => {
    const role = roleWith(["One"]);
    await save(role);
    forced.error = new AiInputRejectedError();
    await expect(run(fakeModel(() => ({})), role)).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });
  });

  it("removes rows for roles that are no longer in the saved CV", async () => {
    const gone = roleWith(["Old"]);
    const kept = roleWith(["New"]);
    await save(gone);
    await run(fakeModel(() => allSpecific(gone)), gone);
    await save(kept);
    await run(fakeModel(() => allSpecific(kept)), kept);
    expect((await insights.list()).map((r) => r.roleId)).toEqual([kept.id]);
  });
});

describe("gradeBullets", () => {
  const role = roleWith([], { bullets: [{ id: "b1", text: "Prepared payroll files." }, { id: "b2", text: "Checked staff records." }] });
  const grade = (model: ReturnType<typeof fakeModel>, ids: readonly string[] = ["b2"]) =>
    gradeBullets({ cv, insights, model: model.deps, userId: "user-1" }, role, "ro", ids);

  it("grades only the requested bullet with context and logs enrich_score", async () => {
    const answer = { ...allSpecific(role), bullets: [allSpecific(role).bullets[1]!] };
    const model = fakeModel(() => answer);
    expect(await grade(model)).toEqual(answer.bullets);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({
      max_completion_tokens: 1700,
      messages: [
        { role: "system", content: scoreSystemPrompt("ro") },
        { role: "user", content: expect.stringContaining("Grade only these bullets: b2. Return entries for those ids only; the other bullets are context.") },
      ],
    });
    expect(JSON.stringify(model.requests[0]?.messages)).toContain("Prepared payroll files.");
    expect(model.logged).toMatchObject([{ task: "enrich_score", userId: "user-1", status: "ok" }]);
  });

  it.each(["extra", "missing", "duplicate", "wrong"])("maps %s bullet ids to 502 ai_bad_answer without retries", async (kind) => {
    const answer = allSpecific(role);
    const b2 = answer.bullets[1]!;
    answer.bullets = kind === "extra" ? answer.bullets : kind === "missing" ? [] : kind === "duplicate" ? [b2, b2] : [answer.bullets[0]!];
    const model = fakeModel(() => answer);
    await expect(grade(model)).rejects.toMatchObject({ status: 502, code: "ai_bad_answer" });
    expect(model.requests).toHaveLength(1);
    expect(model.logged).toMatchObject([{ task: "enrich_score", status: "ok" }]);
  });

  it("accepts a corrected schema-invalid answer on retry", async () => {
    let calls = 0;
    const model = fakeModel(() => {
      if (calls++ === 0) return {};
      const answer = allSpecific(role);
      return { ...answer, bullets: [answer.bullets[1]!] };
    });
    expect(await grade(model)).toHaveLength(1);
    expect(model.requests).toHaveLength(2);
  });

  it("grades several ids in any order using the proportional token limit", async () => {
    const answer = allSpecific(role);
    const model = fakeModel(() => answer);
    expect(await grade(model, ["b2", "b1"])).toEqual(answer.bullets);
    expect(model.requests[0]).toMatchObject({ max_completion_tokens: 2000 });
    expect(JSON.stringify(model.requests[0]?.messages)).toContain("Grade only these bullets: b2, b1.");
  });

  it("keeps provider failures as 503 ai_unavailable", async () => {
    await expect(grade(fakeModel(() => ({}), 500))).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });
  });

  it("answers a busy AI service as 503 ai_busy, and a down one as 503 ai_unavailable", () => {
    expect(() => aiError(new AiBusyError())).toThrow(expect.objectContaining({ status: 503, code: "ai_busy" }));
    expect(() => aiError(new AiUnavailableError())).toThrow(expect.objectContaining({ status: 503, code: "ai_unavailable" }));
  });
});

describe("grading output limits", () => {
  it("leave room for the role questions and about 300 tokens a line (a live answer was cut off at 800 + 180 a line)", async () => {
    expect(GRADE_TOKENS(0)).toBe(1400);
    expect(GRADE_TOKENS(3)).toBe(2300);
    expect(GRADE_TOKENS(40)).toBe(8000);
    const role = roleWith([], { bullets: [{ id: "b1", text: "Prepared payroll files." }] });
    const model = fakeModel(() => ({ ...allSpecific(role), bullets: [] }));
    await gradeWithCoverage({ cv, insights, model: model.deps, userId: "user-1" }, role, "en", []);
    expect(model.requests[0]).toMatchObject({ max_completion_tokens: 1400 });
  });
});

describe("score prompt", () => {
  it("prioritizes the seven topics, and role questions cover tools, then at most 5 more", () => {
    const prompt = scoreSystemPrompt("en");
    const topics = ["| Tools |", "| Reporting line |", "| Leading people |", "| Who they worked with |", "| Processes |", "| Scope |", "| Results |"];
    let previous = -1;
    for (const topic of topics) {
      const position = prompt.indexOf(topic);
      expect(position).toBeGreaterThan(previous);
      previous = position;
    }
    expect(prompt).toContain("First, topic tools: one question on the tools");
    expect(prompt).not.toContain("topic company:");
    expect(prompt).not.toContain("topic purpose:");
    expect(prompt).toContain("at most 5 more");
    expect(prompt).not.toContain("Role questions ask only about");
  });

  it("asks one role question for each conditional parameter it cannot tell or the page leaves out, a quick check when it cannot tell", () => {
    const prompt = scoreSystemPrompt("en");
    const at = (text: string) => prompt.indexOf(text);
    expect(at("one question for each of leadership, seniority, people and domain")).toBeGreaterThan(at("topic tools: the tools"));
    expect(prompt).toContain('marked unknown: a quick check. Ask whether it happened, so that "No" is\n  a full answer');
    expect(prompt).toContain('in the language of the questions, as the first option: that one word');
    expect(prompt).toContain("marked applies: ask for the fact itself");
    expect(prompt).toContain("Never ask one for a parameter you mark shown or na.");
    expect(at("Then any other role-wide fact that is still needed (topic other).")).toBeGreaterThan(at("marked applies"));
  });

  it("requires options for every question and avoids facts already answered", () => {
    const prompt = scoreSystemPrompt("en");
    expect(prompt).toContain("up to 4 options for every question");
    expect(prompt).toContain("Do not add an option\n  meaning other, something else or none of the above");
    expect(prompt).toContain("Never ask about something the CV or the notes already answer.");
    expect(prompt).not.toContain("Use an empty list when the question is open");
  });

  it("asks for options that give a gradeable fact, with a blank and its amounts for a result (score/12)", () => {
    for (const prompt of [scoreSystemPrompt("en"), scoreSystemPrompt("en") + moreNote(true)]) {
      expect(prompt).not.toContain("Faster, Fewer errors, Lower cost");
      expect(prompt).toContain("Increased sales by …%");
    }
    const prompt = scoreSystemPrompt("en");
    expect(prompt).toContain("Each option, picked on its own, must give the line the fact that makes the asked part specific");
    expect(prompt).toContain("When any option holds a blank, set amounts to 3 or 4\n  ranges for it");
    expect(moreNote(true)).toContain("a result option may hold one blank … with amounts");
  });

  it("includes the role's notes so known facts are not asked again", () => {
    const role = roleWith([], {
      notes: [{ id: "n1", question: "Which tools did you use?", answer: "SAP", via: ["type"], askedAt: "2026-11-06T00:00:00Z" }],
    });
    expect(scoreUserMessage(role)).toContain(JSON.stringify({ question: "Which tools did you use?", answer: "SAP" }));
  });

  it("sends title and company as context, never the description, and every bullet as { id, text }, and its period", () => {
    const role = roleWith(["First", "Second"], { company: "Nordlane Logistics", startDate: "2019-03" });
    const message = scoreUserMessage(role);
    expect(message).toContain("context only");
    expect(message).toContain("Payroll Specialist");
    expect(message).not.toContain("Payroll for 40 staff.");
    for (const b of role.bullets) expect(message).toContain(JSON.stringify({ id: b.id, text: b.text }));
    expect(message).toContain('Company (context only, not graded): "Nordlane Logistics"');
    expect(message).toContain("Role period (context only, not graded): 2019-03 – ");
  });

  it("contains all 7 calibration lines and no unsupported-language escape", () => {
    const prompt = scoreSystemPrompt("en");
    for (const line of [
      "Responsible for various administrative tasks.",
      "Prepared employment contracts for temporary workers.",
      "Supported Romanian market-entry planning through partner outreach.",
      "Coordinated onboarding documentation between recruiters and payroll teams.",
      "Increased efficiency by 75% using advanced solutions.",
      "Investigated failed API requests using application logs.",
      "Cut onboarding time from 3 days to 20 minutes by introducing video ID checks.",
    ]) expect(prompt).toContain(line);
    expect(prompt).not.toContain("unsupported-language");
    expect(prompt).toContain("10–50");
  });

  it("names the CV language and keeps the output rule", () => {
    expect(scoreSystemPrompt("ro")).toContain("CV locale: ro");
    expect(scoreSystemPrompt("en")).toContain("every supplied bullet id exactly once");
  });
});

describe("volunteering is scored like a role; projects are not scored", () => {
  const project = () => ({ ...roleWith(["Built a Python forecast script."], { title: "Budget forecast", company: "Personal project" }), url: "" });

  it("scores a volunteering item, saying which kind it is", async () => {
    const v = roleWith(["Mentored 12 students."], { title: "Mentor", company: "Junior Achievement" });
    content = { ...emptyCv("en"), volunteering: [v] };
    await cv.save(content, (await cv.get()).version);
    const model = fakeModel(() => allSpecific(v));
    const result = await scoreRole({ cv, insights, model: model.deps, userId: "user-1" }, { roleId: v.id, fingerprint: fingerprint(v, "en") });
    expect(result.score).toBeGreaterThan(0);
    expect(JSON.stringify(model.requests[0]?.messages)).toContain("This is a volunteering role");
  });

  it("answers 400 not_scored for a project, without calling the model", async () => {
    const p = project();
    content = { ...emptyCv("en"), projects: [p] };
    await cv.save(content, (await cv.get()).version);
    const model = fakeModel(() => allSpecific(p));
    const err = await scoreRole({ cv, insights, model: model.deps, userId: "user-1" }, { roleId: p.id, fingerprint: fingerprint(p, "en") }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: "not_scored", message: "Projects aren't scored." });
    expect(model.requests).toHaveLength(0);
  });

  it("removes a stored score of a project that is still on the CV on the next score call", async () => {
    const p = project();
    const role = roleWith(["Prepared payroll files."]);
    await insights.put(p.id, buildRoleResult(p, allSpecific(p), fingerprint(p, "en")));
    content = { ...emptyCv("en"), experience: [role], projects: [p] };
    await cv.save(content, (await cv.get()).version);
    await run(fakeModel(() => allSpecific(role)), role);
    expect(await insights.get(p.id)).toBeNull();
  });

  it("a role's message names no kind", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    const model = fakeModel(() => allSpecific(role));
    await run(model, role);
    expect(JSON.stringify(model.requests[0]?.messages)).not.toContain("This is a");
  });

  it("keeps a volunteering item's cached score while it is on the CV and removes it once deleted", async () => {
    const v = roleWith(["Mentored 12 students."], { title: "Mentor", company: "Junior Achievement" });
    const role = roleWith(["Prepared payroll files."]);
    await insights.put(v.id, buildRoleResult(v, allSpecific(v), fingerprint(v, "en")));
    content = { ...emptyCv("en"), experience: [role], volunteering: [v] };
    await cv.save(content, (await cv.get()).version);
    await run(fakeModel(() => allSpecific(role)), role);
    expect(await insights.get(v.id)).not.toBeNull();
    await save(role);
    await run(fakeModel(() => allSpecific(role)), role);
    expect(await insights.get(v.id)).toBeNull();
  });
});

describe("scoreRole asked for more questions", () => {
  it("asks the model again, for a question with options for all that is still short of 100", async () => {
    const role = roleWith(["Prepared payroll files."]);
    await save(role);
    await insights.put(role.id, buildRoleResult(role, allSpecific(role), fp(role)));
    const model = fakeModel(() => allSpecific(role));
    await scoreRole({ cv, insights, model: model.deps, userId: "user-1" }, { roleId: role.id, fingerprint: fp(role), more: true });
    expect(model.requests).toHaveLength(1);
    const sent = JSON.stringify(model.requests[0]);
    expect(sent).toContain("as close to 100 as it can go");
    expect(sent).toContain("3 or 4 answer options the person can pick");
  });

  it("keeps the stored grades and score, and takes only the new questions", async () => {
    const role = roleWith(["Prepared payroll files.", "Answered staff questions."]);
    await save(role);
    const stored = buildRoleResult(role, allSpecific(role), fp(role));
    await insights.put(role.id, stored);
    // The model grades lower this time and asks about the first bullet.
    const model = fakeModel(() => {
      const answer = allSpecific(role);
      Object.assign(answer.bullets[0]!, { impact: "missing", issue: "impact", question: "How many payroll files a month?", options: ["Under 50", "50–200", "200+"] });
      return answer;
    });
    const result = await scoreRole({ cv, insights, model: model.deps, userId: "user-1" }, { roleId: role.id, fingerprint: fp(role), more: true });
    expect(result.score).toBe(stored.score);
    expect(result.bullets).toEqual(stored.bullets);
    expect(result.questions).toEqual([{ bulletId: role.bullets[0]!.id, text: "How many payroll files a month?", options: ["Under 50", "50–200", "200+"], kind: "result" }]);
    expect((await insights.get(role.id))?.score).toBe(stored.score);
  });
});
