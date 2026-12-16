// The stores behind the tailoring questions (design 2026-12-09, 6.8 and 6.10): the person's kept answers, the questions
// prepared for a job, and the answers of earlier runs. The same cases run on the memory repo and on the Supabase repo
// behind a stand-in PostgREST that keeps each person's rows apart, as row level security does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, TailorQuestion as Question, TailorRun } from "@resumora/shared";
import type { BankSave, QuestionDraft } from "../src/tailor/answer-bank.ts";
import { memoryTailorAdmin, memoryTailorDocs, memoryTailorRepo } from "../src/tailor/memory-repo.ts";
import type { TailorRepo } from "../src/tailor/repo.ts";
import { supabaseTailorAdmin, supabaseTailorRepo } from "../src/tailor/supabase-repo.ts";

const NAMES = ["bankRows", "saveBankRows", "questionDraft", "saveQuestionDraft", "answeredRuns"] as const;
type Store = Pick<TailorRepo, (typeof NAMES)[number]>;
type SeededRun = { userId: string; jobId: string; questions: unknown; answers: unknown; updatedAt: string };
type Opened = {
  /** The stores as this person reaches them. */
  as(user: string): Store;
  /** A run as its table holds it, whatever its questions and answers are. */
  seedRun(run: SeededRun): void;
  /** Puts something that is no list of questions where the job's prepared questions are kept. */
  breakDraft(user: string, jobId: string): void;
  /** Gives a kept answer a kind the app does not know. */
  breakBankRow(user: string, key: string): void;
};

type Row = Record<string, unknown>;
type Sent = { table: string; method: string; url: URL; prefer: string; auth: string; rows: Row[] };

/** What makes a row the only one of its kind in each table. */
const UNIQUE: Record<string, string[]> = { answer_bank: ["user_id", "key"], question_drafts: ["user_id", "job_id"] };

/** The checks of the answer_bank table, written out again here: a key and a name of 1 to 200 letters, an answer that fits the kind. */
const tableTakes = (row: Row) => [row.key, row.name].every((text) => typeof text === "string" && text.length >= 1 && text.length <= 200)
  && (row.answer === "no" || (["use", "holds"].includes(String(row.kind)) && row.answer === "yes")
    || (row.kind === "level" && ["A1", "A2", "B1", "B2", "C1", "C2"].includes(String(row.answer))));

/**
 * Stands in for PostgREST on the three tables. A request acts for the person its token names (`Bearer token-<id>`):
 * it reads their rows only and writes only rows in their name, as the policies do. An upsert resolves a clash the way
 * `Prefer` asks only when `on_conflict` names the table's unique columns (else the clash is a 409), and a merge that
 * meets one row twice in a request fails, as Postgres does; a kept answer that breaks the table's checks is refused,
 * and a refused request writes nothing. A read gives the columns `select` names, filtered,
 * ordered and limited as asked; a filter or an order it does not know is refused, never ignored.
 */
function fakePostgrest() {
  const tables: Record<string, Row[]> = { answer_bank: [], question_drafts: [], tailor_runs: [] };
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const table = url.pathname.replace("/rest/v1/", "");
    const rows = tables[table];
    if (!rows) return Response.json({ message: "no such table" }, { status: 404 });
    const headers = new Headers(init.headers);
    const auth = headers.get("authorization") ?? "";
    const user = /^Bearer token-(\w+)$/.exec(auth)?.[1];
    if (!user) return Response.json({ code: "42501", message: "permission denied" }, { status: 401 });
    const method = init.method ?? "GET";
    const body = init.body ? [JSON.parse(String(init.body))].flat() as Row[] : [];
    sent.push({ table, method, url, prefer: headers.get("prefer") ?? "", auth, rows: body });

    if (method === "POST") {
      const unique = UNIQUE[table];
      if (!unique) return Response.json({ message: "not written here" }, { status: 405 });
      const keyOf = (row: Row) => unique.map((column) => String(row[column])).join(" ");
      const resolves = url.searchParams.get("on_conflict") === unique.join(",") && (headers.get("prefer") ?? "").includes("resolution=merge-duplicates");
      const seen = new Set<string>();
      for (const row of body) {
        if (row.user_id !== user) return Response.json({ code: "42501", message: "new row violates row-level security policy" }, { status: 403 });
        if (table === "answer_bank" && !tableTakes(row)) return Response.json({ code: "23514", message: "new row violates check constraint" }, { status: 400 });
        if (seen.has(keyOf(row))) return Response.json({ code: "21000", message: "ON CONFLICT DO UPDATE command cannot affect row a second time" }, { status: 500 });
        seen.add(keyOf(row));
        if (!resolves && rows.some((kept) => keyOf(kept) === keyOf(row))) return Response.json({ code: "23505", message: "duplicate key value" }, { status: 409 });
      }
      for (const row of body) {
        const at = rows.findIndex((kept) => keyOf(kept) === keyOf(row));
        if (at < 0) rows.push({ ...row });
        else rows[at] = { ...rows[at], ...row };
      }
      return new Response(null, { status: 201 });
    }
    if (method !== "GET") return Response.json({ message: "not understood" }, { status: 405 });

    let found = rows.filter((row) => row.user_id === user);
    for (const [name, filter] of url.searchParams) {
      if (["select", "order", "limit"].includes(name)) continue;
      if (filter === "not.is.null") found = found.filter((row) => row[name] !== null && row[name] !== undefined);
      else if (filter.startsWith("eq.")) found = found.filter((row) => String(row[name]) === filter.slice(3));
      else return Response.json({ message: `filter not understood: ${name}=${filter}` }, { status: 400 });
    }
    const order = url.searchParams.get("order");
    if (order === "updated_at.desc") found = [...found].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
    else if (order !== null) return Response.json({ message: `order not understood: ${order}` }, { status: 400 });
    const limit = url.searchParams.get("limit");
    if (limit !== null) found = found.slice(0, Number(limit));
    const columns = (url.searchParams.get("select") ?? "*").split(",").map((column) => column.trim());
    return Response.json(columns[0] === "*" ? found : found.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))));
  }));
  return { tables, sent };
}

const PERSON_ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" };
const QUEUE_ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" };
const person = (user: string) => supabaseTailorRepo(PERSON_ENV, { id: user, token: `token-${user}` });

function openMemory(): Opened {
  const docs = memoryTailorDocs();
  return {
    as: (user) => memoryTailorRepo(user, new Map(), docs),
    seedRun(run) {
      const id = crypto.randomUUID();
      docs.runs.set(id, {
        id, userId: run.userId, jobId: run.jobId, tailoredCvId: null, kind: "tailor", sections: ["experience"], status: "done",
        currentSection: null, questions: run.questions, answers: run.answers, proposals: null, errorCode: null,
        createdAt: run.updatedAt, updatedAt: run.updatedAt,
      } as TailorRun);
    },
    breakDraft(user, jobId) {
      const kept = [...docs.drafts.values()].find((one) => one.userId === user && one.jobId === jobId)!;
      kept.draft.rows = [{ nope: true }] as unknown as Question[];
    },
    breakBankRow(user, key) {
      const kept = [...docs.bank.values()].find((one) => one.userId === user && one.row.key === key)!;
      kept.row.kind = "made_up" as never;
    },
  };
}

function openSupabase(): Opened {
  const { tables } = fakePostgrest();
  return {
    as: person,
    seedRun(run) {
      tables.tailor_runs!.push({
        id: crypto.randomUUID(), user_id: run.userId, job_id: run.jobId, questions: run.questions, answers: run.answers,
        proposals: [{ id: "a large proposal" }], updated_at: run.updatedAt,
      });
    },
    breakDraft(user, jobId) {
      tables.question_drafts!.find((row) => row.user_id === user && row.job_id === jobId)!.rows = [{ nope: true }];
    },
    breakBankRow(user, key) {
      tables.answer_bank!.find((row) => row.user_id === user && row.key === key)!.kind = "made_up";
    },
  };
}

/** The moment `seconds` after nine, as the stores write it. */
const stamp = (seconds: number) => new Date(Date.UTC(2026, 11, 16, 9, 0, seconds)).toISOString();
const clock = (seconds: number) => vi.setSystemTime(new Date(stamp(seconds)));

const use = (key: string, over: Partial<BankSave> = {}): BankSave =>
  ({ key, kind: "use", name: key.toUpperCase(), answer: "yes", roleIds: ["role-1"], jobId: "job-1", ...over });
const english: BankSave = { key: "lang:english", kind: "level", name: "English", answer: "B2", roleIds: [], jobId: null };
const pmp: BankSave = { key: "cert:pmp", kind: "holds", name: "PMP", answer: "no", roleIds: [], jobId: "job-2" };
const question = (id: string, over: Partial<Question> = {}): Question =>
  ({ id, section: "skills", roleId: null, text: `Have you used ${id}?`, kind: "skill", options: [], reason: "", skill: id, gap: `k:${id}`, bankKey: id, ...over });
const draft = (over: Partial<Omit<QuestionDraft, "updatedAt">> = {}): Omit<QuestionDraft, "updatedAt"> =>
  ({ cvHash: "cv-1", adHash: "ad-1", language: "en", rows: [question("sql")], ...over });
const answers: Answer[] = [{ questionId: "sql", value: "Yes", via: "option", roleIds: ["role-1"], use: "used" }];
const byKey = <T extends { key: string }>(rows: T[]) => [...rows].sort((a, b) => a.key.localeCompare(b.key));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each<[string, () => Opened]>([["the memory store", openMemory], ["the Supabase store", openSupabase]])("%s", (_name, open) => {
  describe("keeps a person's answers", () => {
    it("reads back what it saved, the answer saved last first, and nothing before any was saved", async () => {
      const store = open().as("a");
      expect(await store.bankRows()).toEqual([]);
      clock(1);
      await store.saveBankRows([use("sql")]);
      clock(2);
      await store.saveBankRows([english]);
      clock(3);
      await store.saveBankRows([pmp]);
      expect(await store.bankRows()).toEqual([
        { ...pmp, updatedAt: stamp(3) }, { ...english, updatedAt: stamp(2) }, { ...use("sql"), updatedAt: stamp(1) },
      ]);
    });

    it("replaces a key's answer, name, roles and job when the key is saved again, and counts it as saved then", async () => {
      const store = open().as("a");
      clock(1);
      await store.saveBankRows([use("sql"), use("excel")]);
      clock(2);
      await store.saveBankRows([use("sql", { name: "SQL Server", answer: "no", roleIds: [], jobId: "job-2" })]);
      expect(await store.bankRows()).toEqual([
        { key: "sql", kind: "use", name: "SQL Server", answer: "no", roleIds: [], jobId: "job-2", updatedAt: stamp(2) },
        { ...use("excel"), updatedAt: stamp(1) },
      ]);
    });

    it("keeps the last row of a key named twice in one save", async () => {
      const store = open().as("a");
      clock(1);
      await store.saveBankRows([use("sql"), use("excel"), use("sql", { answer: "no", roleIds: [] })]);
      expect(byKey(await store.bankRows())).toEqual([
        { ...use("excel"), updatedAt: stamp(1) }, { ...use("sql", { answer: "no", roleIds: [] }), updatedAt: stamp(1) },
      ]);
    });

    it("saves nothing for an empty list, and keeps its own copy of what it was given", async () => {
      const store = open().as("a");
      await store.saveBankRows([]);
      expect(await store.bankRows()).toEqual([]);
      const given = use("sql", { roleIds: ["role-1", "role-2"] });
      await store.saveBankRows([given]);
      given.roleIds.push("role-3");
      const [kept] = await store.bankRows();
      expect(kept!.roleIds).toEqual(["role-1", "role-2"]);
      kept!.roleIds.push("role-4");
      expect((await store.bankRows())[0]!.roleIds).toEqual(["role-1", "role-2"]);
    });

    it.each<[string, BankSave]>([
      ["a yes for a language", { ...english, answer: "yes" }],
      ["a level for a tool", use("sql", { answer: "B2" })],
      ["a level for a certificate", { ...pmp, answer: "C1" }],
      ["an empty key", use("", { name: "SQL" })],
      ["a key longer than 200 letters", use("k".repeat(201), { name: "K" })],
      ["an empty name", use("sql", { name: "" })],
    ])("refuses %s, as the table does, and keeps nothing of that save", async (_case, refused) => {
      const store = open().as("a");
      await expect(store.saveBankRows([use("excel"), refused])).rejects.toThrow("answer_bank upsert failed");
      expect(await store.bankRows()).toEqual([]);
    });

    it("gives the 1000 answers saved last", async () => {
      const store = open().as("a");
      clock(1);
      await store.saveBankRows([use("oldest")]);
      clock(2);
      await store.saveBankRows(Array.from({ length: 1000 }, (_, index) => use(`skill-${index}`)));
      const rows = await store.bankRows();
      expect(rows).toHaveLength(1000);
      expect(rows.map(({ key }) => key)).not.toContain("oldest");
    });

    it("leaves out a kept answer it can no longer read, and still gives the others", async () => {
      const opened = open();
      const store = opened.as("a");
      clock(1);
      await store.saveBankRows([use("sql"), english]);
      opened.breakBankRow("a", "sql");
      expect(await store.bankRows()).toEqual([{ ...english, updatedAt: stamp(1) }]);
    });
  });

  describe("keeps the questions prepared for a job", () => {
    it("reads back one draft per job, the one saved last, and none for a job without one", async () => {
      const store = open().as("a");
      expect(await store.questionDraft("job-1")).toBeNull();
      clock(1);
      await store.saveQuestionDraft("job-1", draft());
      clock(2);
      await store.saveQuestionDraft("job-2", draft({ adHash: "ad-2", language: "ro", rows: [] }));
      expect(await store.questionDraft("job-1")).toEqual({ ...draft(), updatedAt: stamp(1) });
      clock(3);
      const again = draft({ cvHash: "cv-2", rows: [question("sql", { known: true, from: "bank", prefill: { value: "Yes", roleIds: ["role-1"] } }), question("excel")] });
      await store.saveQuestionDraft("job-1", again);
      expect(await store.questionDraft("job-1")).toEqual({ ...again, updatedAt: stamp(3) });
      expect(await store.questionDraft("job-2")).toEqual({ ...draft({ adHash: "ad-2", language: "ro", rows: [] }), updatedAt: stamp(2) });
      expect(await store.questionDraft("job-3")).toBeNull();
    });

    it("keeps its own copy of the rows it was given", async () => {
      const store = open().as("a");
      const given = draft();
      await store.saveQuestionDraft("job-1", given);
      given.rows.push(question("excel"));
      const kept = await store.questionDraft("job-1");
      expect(kept!.rows).toEqual([question("sql")]);
      kept!.rows.push(question("jira"));
      expect((await store.questionDraft("job-1"))!.rows).toEqual([question("sql")]);
    });

    it("reads a draft whose rows are no longer questions as none", async () => {
      const opened = open();
      const store = opened.as("a");
      await store.saveQuestionDraft("job-1", draft());
      await store.saveQuestionDraft("job-2", draft({ adHash: "ad-2" }));
      opened.breakDraft("a", "job-1");
      expect(await store.questionDraft("job-1")).toBeNull();
      expect(await store.questionDraft("job-2")).not.toBeNull();
    });
  });

  it("never shows one person another person's answers or prepared questions", async () => {
    const opened = open();
    clock(1);
    await opened.as("a").saveBankRows([use("sql")]);
    await opened.as("a").saveQuestionDraft("job-1", draft());
    expect(await opened.as("b").bankRows()).toEqual([]);
    expect(await opened.as("b").questionDraft("job-1")).toBeNull();
    clock(2);
    await opened.as("b").saveBankRows([use("sql", { answer: "no", roleIds: [] })]);
    await opened.as("b").saveQuestionDraft("job-1", draft({ cvHash: "cv-of-b", rows: [] }));
    expect(await opened.as("a").bankRows()).toEqual([{ ...use("sql"), updatedAt: stamp(1) }]);
    expect(await opened.as("a").questionDraft("job-1")).toEqual({ ...draft(), updatedAt: stamp(1) });
    expect(await opened.as("b").bankRows()).toEqual([{ ...use("sql", { answer: "no", roleIds: [] }), updatedAt: stamp(2) }]);
    expect(await opened.as("b").questionDraft("job-1")).toEqual({ ...draft({ cvHash: "cv-of-b", rows: [] }), updatedAt: stamp(2) });
  });

  describe("gives the answers of earlier runs", () => {
    it("the person's runs that have answers, newest first, each with its questions", async () => {
      const opened = open();
      const both = [question("sql"), question("excel")];
      opened.seedRun({ userId: "a", jobId: "job-1", questions: [question("sql")], answers, updatedAt: stamp(1) });
      opened.seedRun({ userId: "a", jobId: "job-2", questions: [question("sql")], answers: null, updatedAt: stamp(2) });
      opened.seedRun({ userId: "a", jobId: "job-3", questions: [question("sql")], answers: [], updatedAt: stamp(3) });
      opened.seedRun({ userId: "b", jobId: "job-4", questions: [question("sql")], answers, updatedAt: stamp(4) });
      opened.seedRun({ userId: "a", jobId: "job-5", questions: both, answers, updatedAt: stamp(5) });
      expect(await opened.as("a").answeredRuns()).toEqual([
        { jobId: "job-5", questions: both, answers, updatedAt: stamp(5) },
        { jobId: "job-1", questions: [question("sql")], answers, updatedAt: stamp(1) },
      ]);
      expect(await opened.as("b").answeredRuns()).toEqual([{ jobId: "job-4", questions: [question("sql")], answers, updatedAt: stamp(4) }]);
      expect(await opened.as("c").answeredRuns()).toEqual([]);
    });

    it("leaves out a run whose questions or answers it cannot read", async () => {
      const opened = open();
      opened.seedRun({ userId: "a", jobId: "job-1", questions: [question("sql")], answers, updatedAt: stamp(1) });
      opened.seedRun({ userId: "a", jobId: "job-2", questions: [{ nope: true }], answers, updatedAt: stamp(2) });
      opened.seedRun({ userId: "a", jobId: "job-3", questions: [question("sql")], answers: [{ nope: true }], updatedAt: stamp(3) });
      opened.seedRun({ userId: "a", jobId: "job-4", questions: null, answers, updatedAt: stamp(4) });
      expect((await opened.as("a").answeredRuns()).map(({ jobId }) => jobId)).toEqual(["job-1"]);
    });

    it("the 200 answered last", async () => {
      const opened = open();
      for (let index = 0; index <= 200; index++) {
        opened.seedRun({ userId: "a", jobId: `job-${index}`, questions: [question("sql")], answers, updatedAt: stamp(index) });
      }
      const runs = await opened.as("a").answeredRuns();
      expect(runs).toHaveLength(200);
      expect(runs[0]!.jobId).toBe("job-200");
      expect(runs.map(({ jobId }) => jobId)).not.toContain("job-0");
    });
  });
});

describe("the Supabase stores' requests", () => {
  it("upsert the answers on user_id and key in the person's name, one request, a key named twice sent once", async () => {
    const { sent } = fakePostgrest();
    clock(7);
    await person("a").saveBankRows([use("sql"), english, use("sql", { answer: "no", roleIds: [], jobId: null })]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ table: "answer_bank", method: "POST", auth: "Bearer token-a" });
    expect(sent[0]!.url.searchParams.get("on_conflict")).toBe("user_id,key");
    expect(sent[0]!.prefer).toContain("resolution=merge-duplicates");
    expect(byKey(sent[0]!.rows as { key: string }[])).toEqual([
      { user_id: "a", key: "lang:english", kind: "level", name: "English", answer: "B2", role_ids: [], job_id: null, updated_at: stamp(7) },
      { user_id: "a", key: "sql", kind: "use", name: "SQL", answer: "no", role_ids: [], job_id: null, updated_at: stamp(7) },
    ]);
  });

  it("send nothing for an empty list of answers", async () => {
    const { sent } = fakePostgrest();
    await person("a").saveBankRows([]);
    expect(sent).toEqual([]);
  });

  it("upsert a draft on user_id and job_id in the person's name", async () => {
    const { sent } = fakePostgrest();
    clock(8);
    await person("a").saveQuestionDraft("job-1", draft());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ table: "question_drafts", method: "POST", auth: "Bearer token-a" });
    expect(sent[0]!.url.searchParams.get("on_conflict")).toBe("user_id,job_id");
    expect(sent[0]!.prefer).toContain("resolution=merge-duplicates");
    expect(sent[0]!.rows).toEqual([
      { user_id: "a", job_id: "job-1", cv_hash: "cv-1", ad_hash: "ad-1", language: "en", rows: [question("sql")], updated_at: stamp(8) },
    ]);
  });

  it("read with the person's token: the answers newest first and at most 1000, one job's draft, and the runs that have answers, newest first, at most 200, without their proposals", async () => {
    const { sent } = fakePostgrest();
    const store = person("a");
    await store.bankRows();
    await store.questionDraft("job-1");
    await store.answeredRuns();
    expect(sent.map(({ table, method, auth }) => [table, method, auth])).toEqual([
      ["answer_bank", "GET", "Bearer token-a"], ["question_drafts", "GET", "Bearer token-a"], ["tailor_runs", "GET", "Bearer token-a"],
    ]);
    const [bank, drafts, runs] = sent.map(({ url }) => url.searchParams) as [URLSearchParams, URLSearchParams, URLSearchParams];
    expect([bank.get("order"), bank.get("limit")]).toEqual(["updated_at.desc", "1000"]);
    expect(drafts.get("job_id")).toBe("eq.job-1");
    expect([runs.get("answers"), runs.get("order"), runs.get("limit")]).toEqual(["not.is.null", "updated_at.desc", "200"]);
    expect(runs.get("select")!.split(",").map((column) => column.trim()).sort()).toEqual(["answers", "job_id", "questions", "updated_at"]);
  });

  it("surface a failed read or write, naming the table", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "permission denied" }, { status: 403 })));
    const store = person("a");
    await expect(store.bankRows()).rejects.toThrow("answer_bank select failed");
    await expect(store.saveBankRows([use("sql")])).rejects.toThrow("answer_bank upsert failed");
    await expect(store.questionDraft("job-1")).rejects.toThrow("question_drafts select failed");
    await expect(store.saveQuestionDraft("job-1", draft())).rejects.toThrow("question_drafts upsert failed");
    await expect(store.answeredRuns()).rejects.toThrow("tailor_runs select failed");
  });
});

describe("the queue's stores", () => {
  it("reach none of them: answers and prepared questions go through the person's own client only", () => {
    const queue = [supabaseTailorAdmin(QUEUE_ENV).tailorRepo("a"), memoryTailorAdmin(new Map()).tailorRepo("a")];
    for (const store of queue) for (const name of NAMES) expect(store).not.toHaveProperty(name);
  });
});
