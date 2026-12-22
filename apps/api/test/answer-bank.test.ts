// The answer bank's rules (design 2026-12-09, 6.8): the key an answer is kept under, what a sent answer keeps for
// later jobs, and the first import of the answers given in earlier runs.
import { describe, expect, it, vi } from "vitest";
import { LEVELS, type Answer, type TailorQuestion as Question, type TailorRun } from "@resumora/shared";
import { bankAnswer, bankKeyOf, bankRowsOf, certificateKey, languageKey, loadBank, skillKey } from "../src/tailor/answer-bank.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../src/tailor/memory-repo.ts";

/** A tick-the-roles row about a tool or skill, as the questions screen gets it. */
const tool = (over: Partial<Question> = {}): Question => ({
  id: "use", section: "experience", roleId: null, text: "Have you used SQL?", kind: "skill", options: [], reason: "SQL",
  gap: "k:SQL", scope: "all", skill: "SQL", bankKey: "sql", ...over,
});
const level = (over: Partial<Question> = {}): Question =>
  tool({ id: "level", kind: "level", text: "English", skill: "English", language: "English", options: [...LEVELS], gap: "r2", bankKey: "lang:english", ...over });
const holds = (over: Partial<Question> = {}): Question =>
  tool({ id: "holds", kind: "holds", text: "PMP", skill: "PMP", gap: "r3", bankKey: "cert:pmp", ...over });

/** The row or answer without some of its fields, as one stored or sent without them. */
function without<T extends object, K extends keyof T>(from: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...from };
  for (const key of keys) delete copy[key];
  return copy;
}

const yes = (over: Partial<Answer> = {}): Answer => ({ questionId: "use", value: "Yes", via: "option", use: "used", roleIds: ["role-1"], ...over });
const no = (over: Partial<Answer> = {}): Answer => ({ questionId: "use", value: "No", via: "option", use: "none", ...over });
const picked = (value: string, over: Partial<Answer> = {}): Answer => ({ questionId: "level", value, via: "option", ...over });

describe("the key an answer is kept under", () => {
  it("is one for a tool or skill however it is spelled: letter case, accents, spaces and hyphens aside", () => {
    expect(skillKey("Power-BI")).toBe(skillKey("power bi"));
    expect(skillKey("Power BI")).toBe("powerbi");
    expect(skillKey("Analiză de date")).toBe(skillKey("analiza de date"));
    expect(skillKey("SQL")).not.toBe(skillKey("NoSQL"));
  });

  it("names a language and a certificate apart from a tool of the same name", () => {
    expect(languageKey("English")).toBe("lang:english");
    expect(certificateKey("PMP")).toBe("cert:pmp");
    expect(certificateKey("ISO 9001")).toBe(certificateKey("iso-9001"));
    // The word for "certificate" is no part of the name, whichever language the ad is in.
    for (const name of ["PMP certification", "PMP Certificate", "PMP certified", "Certificare PMP", "certificat PMP", "PMP-Zertifizierung"]) expect(certificateKey(name)).toBe("cert:pmp");
    // A name that says nothing else keeps a key of its own.
    expect(certificateKey("Certificate")).toBe("cert:certificate");
    expect(new Set([skillKey("English"), languageKey("English"), certificateKey("English")]).size).toBe(3);
  });

  it("is the row's own key, and for a tick-the-roles row stored before the bank its skill's key", () => {
    expect(bankKeyOf(tool())).toBe("sql");
    expect(bankKeyOf(level())).toBe("lang:english");
    expect(bankKeyOf(holds())).toBe("cert:pmp");
    expect(bankKeyOf(without(tool({ skill: "Power BI" }), "bankKey"))).toBe(skillKey("power-bi"));
  });

  it("is none for a row the bank does not keep", () => {
    // Asked for one role, not for every role.
    expect(bankKeyOf(without(tool({ roleId: "role-1" }), "scope"))).toBeNull();
    // Stored before the bank and not about a tool or skill.
    expect(bankKeyOf(without(tool({ kind: "flag" }), "bankKey"))).toBeNull();
    expect(bankKeyOf(without(level(), "bankKey"))).toBeNull();
    // Stored before the bank with no skill to name.
    expect(bankKeyOf(without(tool({ skill: "  " }), "bankKey"))).toBeNull();
    expect(bankKeyOf(without(tool(), "bankKey", "skill"))).toBeNull();
  });
});

describe("what a sent answer keeps", () => {
  it("nothing for a row that is not asked for every role", () => {
    const oneRole = without(tool({ roleId: "role-1" }), "scope");
    expect(bankAnswer(oneRole, yes())).toBeNull();
    expect(bankAnswer(oneRole, no())).toBeNull();
  });

  it("nothing for a skip or an empty answer", () => {
    expect(bankAnswer(tool(), { questionId: "use", value: null, via: "skip" })).toBeNull();
    expect(bankAnswer(tool(), yes({ via: "skip" }))).toBeNull();
    expect(bankAnswer(tool(), yes({ value: null }))).toBeNull();
    expect(bankAnswer(tool(), no({ value: "  " }))).toBeNull();
    expect(bankAnswer(level(), picked(""))).toBeNull();
  });

  it("a tool or skill: yes with the roles ticked, each once", () => {
    expect(bankAnswer(tool(), yes({ roleIds: ["role-1", "role-2", "role-1"] }))).toEqual({ answer: "yes", roleIds: ["role-1", "role-2"] });
  });

  it("a tool or skill: nothing for a yes with no role ticked, or with no word on how it was used", () => {
    expect(bankAnswer(tool(), yes({ roleIds: [] }))).toBeNull();
    expect(bankAnswer(tool(), without(yes(), "roleIds"))).toBeNull();
    expect(bankAnswer(tool(), without(yes(), "use"))).toBeNull();
  });

  it("a tool or skill: no for a no, and for 'something similar', as one tap or as it was stored with its tool and roles", () => {
    expect(bankAnswer(tool(), no())).toEqual({ answer: "no", roleIds: [] });
    expect(bankAnswer(tool(), no({ use: "similar" }))).toEqual({ answer: "no", roleIds: [] });
    expect(bankAnswer(tool(), { questionId: "use", value: "Nomad", via: "typed", use: "similar", roleIds: ["role-2"] })).toEqual({ answer: "no", roleIds: [] });
  });

  it.each(LEVELS)("a language: the level picked (%s)", (value) => {
    expect(bankAnswer(level(), picked(value))).toEqual({ answer: value, roleIds: [] });
  });

  it("a language: no for 'I don't speak it', and nothing for anything that is no level", () => {
    expect(bankAnswer(level(), no({ questionId: "level" }))).toEqual({ answer: "no", roleIds: [] });
    expect(bankAnswer(level(), picked("C3"))).toBeNull();
    expect(bankAnswer(level(), picked("Fluent"))).toBeNull();
    expect(bankAnswer(level(), picked("No"))).toBeNull();
    expect(bankAnswer(level(), picked("B2", { use: "similar" }))).toBeNull();
  });

  it("a language shown as a tick-the-roles row by a tab opened before the deploy: a yes with roles keeps nothing", () => {
    expect(bankAnswer(level(), yes({ questionId: "level" }))).toBeNull();
    expect(bankAnswer(level(), picked("B2", { use: "used", roleIds: ["role-1"] }))).toBeNull();
  });

  it("a certificate: yes or no", () => {
    expect(bankAnswer(holds(), { questionId: "holds", value: "Yes", via: "option" })).toEqual({ answer: "yes", roleIds: [] });
    expect(bankAnswer(holds(), no({ questionId: "holds" }))).toEqual({ answer: "no", roleIds: [] });
    expect(bankAnswer(holds(), { questionId: "holds", value: "No", via: "option" })).toBeNull();
    expect(bankAnswer(holds(), { questionId: "holds", value: "B2", via: "option" })).toBeNull();
    expect(bankAnswer(holds(), { questionId: "holds", value: "Yes", via: "option", use: "similar" })).toBeNull();
  });

  it("a certificate shown as a tick-the-roles row by a tab opened before the deploy: a yes with roles keeps nothing", () => {
    expect(bankAnswer(holds(), yes({ questionId: "holds" }))).toBeNull();
  });

  it("nothing for a row of another kind, even asked for every role", () => {
    expect(bankAnswer(tool({ kind: "options", options: ["Yes", "No"] }), yes())).toBeNull();
    expect(bankAnswer(tool({ kind: "flag" }), no())).toBeNull();
  });
});

describe("the rows a run's answers keep", () => {
  const run = { jobId: "job-1", questions: [tool(), tool({ id: "lead", text: "Have you led a team?", skill: "Team lead", gap: "r1", bankKey: "teamlead" }), level(), holds()] };

  it("one per answer that keeps something: its key, its kind, what it is about, the answer and the run's job", () => {
    expect(bankRowsOf(run, [
      yes({ roleIds: ["role-1", "role-2"] }),
      no({ questionId: "lead" }),
      picked("C1"),
      { questionId: "holds", value: "Yes", via: "option" },
    ])).toEqual([
      { key: "sql", kind: "use", name: "SQL", answer: "yes", roleIds: ["role-1", "role-2"], jobId: "job-1" },
      { key: "teamlead", kind: "use", name: "Team lead", answer: "no", roleIds: [], jobId: "job-1" },
      { key: "lang:english", kind: "level", name: "English", answer: "C1", roleIds: [], jobId: "job-1" },
      { key: "cert:pmp", kind: "holds", name: "PMP", answer: "yes", roleIds: [], jobId: "job-1" },
    ]);
  });

  it("none for a skip, an answer that keeps nothing, or an answer to a row the run does not have", () => {
    expect(bankRowsOf(run, [
      { questionId: "use", value: null, via: "skip" },
      yes({ questionId: "level" }),
      yes({ questionId: "gone" }),
    ])).toEqual([]);
    expect(bankRowsOf({ jobId: "job-1", questions: null }, [yes()])).toEqual([]);
  });

  it("a language row is about its language, by its English name, whatever the screen called it", () => {
    const romanian = level({ text: "Engleză", skill: "Engleză" });
    expect(bankRowsOf({ jobId: "job-1", questions: [romanian] }, [picked("B2")])).toEqual([
      { key: "lang:english", kind: "level", name: "English", answer: "B2", roleIds: [], jobId: "job-1" },
    ]);
  });

  it("the last answer of a key wins, also when two rows share the key", () => {
    const twice = { jobId: "job-1", questions: [tool(), tool({ id: "again", skill: "sql", gap: "r5" })] };
    expect(bankRowsOf(twice, [yes(), no()])).toEqual([{ key: "sql", kind: "use", name: "SQL", answer: "no", roleIds: [], jobId: "job-1" }]);
    expect(bankRowsOf(twice, [no(), yes({ questionId: "again", roleIds: ["role-3"] })])).toEqual([
      { key: "sql", kind: "use", name: "sql", answer: "yes", roleIds: ["role-3"], jobId: "job-1" },
    ]);
  });

  it("a row stored before the bank is kept under its skill's key", () => {
    const before = without(tool({ skill: "Power BI" }), "bankKey");
    expect(bankRowsOf({ jobId: "job-1", questions: [before] }, [yes()])).toEqual([
      { key: "powerbi", kind: "use", name: "Power BI", answer: "yes", roleIds: ["role-1"], jobId: "job-1" },
    ]);
  });

  it("leaves out a row with no name, or one the table would not take, and keeps the others", () => {
    const unnamed = without(tool({ id: "unnamed", bankKey: "unnamed" }), "skill");
    const noLanguage = without(level(), "language");
    const long = tool({ id: "long", skill: "x".repeat(201), bankKey: "long" });
    const longKey = tool({ id: "long-key", bankKey: "k".repeat(201) });
    const rows = bankRowsOf({ jobId: "job-1", questions: [unnamed, noLanguage, long, longKey, holds()] }, [
      yes({ questionId: "unnamed" }), picked("B2"), yes({ questionId: "long" }), yes({ questionId: "long-key" }),
      { questionId: "holds", value: "Yes", via: "option" },
    ]);
    expect(rows.map(({ key }) => key)).toEqual(["cert:pmp"]);
  });
});

describe("the bank as the questions read it", () => {
  const seed = (docs: ReturnType<typeof memoryTailorDocs>, run: { userId?: string; jobId: string; questions: Question[]; answers: Answer[] | null; updatedAt: string }) => {
    const id = crypto.randomUUID();
    docs.runs.set(id, {
      id, userId: run.userId ?? "user-a", jobId: run.jobId, tailoredCvId: null, kind: "tailor", sections: ["experience"], status: "done",
      currentSection: null, questions: run.questions, answers: run.answers, proposals: null, errorCode: null,
      createdAt: run.updatedAt, updatedAt: run.updatedAt,
    } as TailorRun);
  };
  /** A row as runs stored it before the bank: no key of its own. */
  const before = (skill: string, id = "q"): Question =>
    without(tool({ id, skill, text: `Did you use ${skill}?`, gap: `k:${skill}` }), "bankKey");
  const open = () => {
    const docs = memoryTailorDocs();
    const store = memoryTailorRepo("user-a", new Map(), docs);
    return { docs, store, saves: vi.spyOn(store, "saveBankRows"), runs: vi.spyOn(store, "answeredRuns") };
  };

  it("is the kept answers, with no look at earlier runs", async () => {
    const { docs, store, saves, runs } = open();
    seed(docs, { jobId: "job-1", questions: [before("Terraform")], answers: [yes({ questionId: "q" })], updatedAt: "2026-11-20T10:00:00.000Z" });
    await store.saveBankRows([{ key: "sql", kind: "use", name: "SQL", answer: "no", roleIds: [], jobId: null }]);
    saves.mockClear();
    expect((await loadBank(store)).map(({ key, answer }) => [key, answer])).toEqual([["sql", "no"]]);
    expect(runs).not.toHaveBeenCalled();
    expect(saves).not.toHaveBeenCalled();
  });

  it("takes in the answers of earlier runs when it is empty: the newer answer of a skill, saved once and returned", async () => {
    const { docs, store, saves } = open();
    seed(docs, { jobId: "job-old", updatedAt: "2026-11-20T10:00:00.000Z",
      questions: [before("Power BI", "bi"), before("Terraform", "tf")],
      answers: [no({ questionId: "bi" }), yes({ questionId: "tf", roleIds: ["role-2"] })] });
    seed(docs, { jobId: "job-new", updatedAt: "2026-12-01T10:00:00.000Z",
      questions: [before("power-bi", "bi")], answers: [yes({ questionId: "bi", roleIds: ["role-1"] })] });
    seed(docs, { userId: "user-b", jobId: "job-b", updatedAt: "2026-12-05T10:00:00.000Z",
      questions: [before("Excel", "xl")], answers: [yes({ questionId: "xl" })] });

    const bank = await loadBank(store);
    expect(bank.map(({ updatedAt: _at, ...row }) => row).sort((a, b) => a.key.localeCompare(b.key))).toEqual([
      { key: "powerbi", kind: "use", name: "power-bi", answer: "yes", roleIds: ["role-1"], jobId: "job-new" },
      { key: "terraform", kind: "use", name: "Terraform", answer: "yes", roleIds: ["role-2"], jobId: "job-old" },
    ]);
    expect(saves).toHaveBeenCalledTimes(1);
    expect(await store.bankRows()).toEqual(bank);

    // A second call reads what was kept: nothing is taken in again.
    expect(await loadBank(store)).toEqual(bank);
    expect(saves).toHaveBeenCalledTimes(1);
  });

  it("takes in a stored 'something similar' as a no", async () => {
    const { docs, store } = open();
    seed(docs, { jobId: "job-1", updatedAt: "2026-11-20T10:00:00.000Z", questions: [before("Kubernetes")],
      answers: [{ questionId: "q", value: "Nomad", via: "typed", use: "similar", roleIds: ["role-2"] }] });
    expect((await loadBank(store)).map(({ key, answer, roleIds }) => [key, answer, roleIds])).toEqual([["kubernetes", "no", []]]);
  });

  it("stays empty, with nothing saved, when no earlier run kept an answer", async () => {
    const { docs, store, saves } = open();
    expect(await loadBank(store)).toEqual([]);
    seed(docs, { jobId: "job-1", updatedAt: "2026-11-20T10:00:00.000Z", questions: [before("Kubernetes")], answers: [{ questionId: "q", value: null, via: "skip" }] });
    seed(docs, { jobId: "job-2", updatedAt: "2026-11-21T10:00:00.000Z", questions: [before("Kubernetes")], answers: null });
    expect(await loadBank(store)).toEqual([]);
    expect(saves).not.toHaveBeenCalled();
  });
});
