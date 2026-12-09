import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryTailorAdmin, memoryTailorDocs, memoryTailorRepo } from "../src/tailor/memory-repo.ts";
import type { TailorRepo } from "../src/tailor/repo.ts";
import { pairKey, type SimilarVerdict } from "../src/tailor/similar.ts";
import { supabaseTailorAdmin, supabaseTailorRepo } from "../src/tailor/supabase-repo.ts";

type Store = Pick<TailorRepo, "similarVerdicts" | "saveSimilarVerdicts">;

const verdict = (cvTerm: string, jobTerm: string, value: SimilarVerdict["verdict"], by: SimilarVerdict["by"]): SimilarVerdict =>
  ({ key: pairKey(cvTerm, jobTerm), cvTerm, jobTerm, verdict: value, by });

/** The values of PostgREST's `in.(...)` filter, double-quoted ones read with their backslash escapes. */
function inValues(filter: string | null): string[] {
  const list = /^in\.\((.*)\)$/s.exec(filter ?? "")?.[1] ?? "";
  const values: string[] = [];
  for (let at = 0; at < list.length; at++) {
    let value = "";
    if (list[at] === '"') {
      for (at++; list[at] !== '"'; at++) value += list[at] === "\\" ? list[++at] : list[at];
      at++;
    } else {
      for (; at < list.length && list[at] !== ","; at++) value += list[at];
    }
    values.push(value);
  }
  return values;
}

type Posted = { onConflict: string | null; prefer: string; rows: Record<string, unknown>[] };

/**
 * Stands in for PostgREST on similar_pairs: rows are unique on user_id and pair_key; an upsert resolves a clash the
 * way `Prefer` asks only when `on_conflict` names those columns (else the clash is a 409, as on the table); a merge that
 * meets the same pair twice in one request fails as Postgres does.
 */
function fakePostgrest() {
  const rows = new Map<string, Record<string, unknown>>();
  const posts: Posted[] = [];
  const reads: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname !== "/rest/v1/similar_pairs") return Response.json({ message: "no such table" }, { status: 404 });
    if (init?.method === "POST") {
      const prefer = new Headers(init.headers).get("prefer") ?? "";
      const sent = [JSON.parse(String(init.body))].flat() as Record<string, unknown>[];
      posts.push({ onConflict: url.searchParams.get("on_conflict"), prefer, rows: sent });
      const onPair = url.searchParams.get("on_conflict") === "user_id,pair_key";
      const merge = prefer.includes("resolution=merge-duplicates");
      const seen = new Set<string>();
      for (const row of sent) {
        const key = `${String(row.user_id)} ${String(row.pair_key)}`;
        if (merge && seen.has(key)) return Response.json({ code: "21000", message: "ON CONFLICT DO UPDATE command cannot affect row a second time" }, { status: 500 });
        seen.add(key);
        if (!rows.has(key) || (onPair && merge)) rows.set(key, { ...row });
        else if (!onPair) return Response.json({ code: "23505", message: "duplicate key value" }, { status: 409 });
      }
      return new Response(null, { status: 201 });
    }
    reads.push(url);
    const keys = inValues(url.searchParams.get("pair_key"));
    const owner = url.searchParams.get("user_id");
    return Response.json([...rows.values()].filter((row) => keys.includes(String(row.pair_key)) && (owner === null || owner === `eq.${String(row.user_id)}`)));
  }));
  return { posts, reads };
}

const PERSON_ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" };
const QUEUE_ENV = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" };

describe("pairKey", () => {
  it("is one key for a pair, whichever way round and however it is spelled", () => {
    expect(pairKey("Make.com", "Kissflow")).toBe(pairKey(" kissflow", "MAKE.COM"));
    expect(pairKey("Power BI", "Tableau")).toBe(pairKey("tableau", "Power-BI"));
    expect(pairKey("Make.com", "Kissflow")).not.toBe(pairKey("Make.com", "Zapier"));
  });
});

const stores: [string, () => Store][] = [
  ["the memory store", () => memoryTailorRepo("a", new Map(), memoryTailorDocs())],
  ["the queue's memory store", () => memoryTailorAdmin(new Map()).tailorRepo("a")],
  ["the Supabase store", () => (fakePostgrest(), supabaseTailorRepo(PERSON_ENV, { id: "a", token: "user-token" }))],
  ["the queue's Supabase store", () => (fakePostgrest(), supabaseTailorAdmin(QUEUE_ENV).tailorRepo("a"))],
];

describe.each(stores)("%s keeps verdicts on similar pairs", (_name, open) => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads back what it saved, by key, and nothing for a pair it never judged", async () => {
    const store = open();
    const make = verdict("Make.com", "Kissflow", "similar", "ai");
    const sql = verdict("PostgreSQL", "MySQL", "same", "person");
    await store.saveSimilarVerdicts([make, sql]);
    expect(await store.similarVerdicts([make.key, sql.key, pairKey("Jira", "Asana")])).toEqual(new Map([[make.key, make], [sql.key, sql]]));
    expect(await store.similarVerdicts([])).toEqual(new Map());
  });

  it("keeps the person's verdict when the AI judges the same pair later", async () => {
    const store = open();
    const rejected = verdict("Make.com", "Kissflow", "unrelated", "person");
    await store.saveSimilarVerdicts([rejected]);
    await store.saveSimilarVerdicts([verdict("make.com", "KISSFLOW", "similar", "ai")]);
    expect((await store.similarVerdicts([rejected.key])).get(rejected.key)).toEqual(rejected);
  });

  it("lets the person's verdict replace the AI's", async () => {
    const store = open();
    await store.saveSimilarVerdicts([verdict("Make.com", "Kissflow", "similar", "ai")]);
    const rejected = verdict("Make.com", "Kissflow", "unrelated", "person");
    await store.saveSimilarVerdicts([rejected]);
    expect((await store.similarVerdicts([rejected.key])).get(rejected.key)).toEqual(rejected);
  });

  it("saves the same AI verdict twice without an error and keeps the first", async () => {
    const store = open();
    const first = verdict("Make.com", "Kissflow", "similar", "ai");
    await store.saveSimilarVerdicts([first]);
    await expect(store.saveSimilarVerdicts([first])).resolves.toBeUndefined();
    await store.saveSimilarVerdicts([{ ...first, verdict: "same" }, { ...first, verdict: "unrelated" }]);
    expect((await store.similarVerdicts([first.key])).get(first.key)).toEqual(first);
  });

  it("takes the person's last word on a pair named twice in one save", async () => {
    const store = open();
    const first = verdict("Make.com", "Kissflow", "same", "person");
    await store.saveSimilarVerdicts([first, { ...first, verdict: "unrelated" }]);
    expect((await store.similarVerdicts([first.key])).get(first.key)).toEqual({ ...first, verdict: "unrelated" });
  });

  it("finds a pair whose terms hold a comma, brackets, quotation marks or a backslash", async () => {
    const store = open();
    const odd = verdict('Excel (VBA, "macros")', "Google Sheets \\ Apps Script", "similar", "ai");
    await store.saveSimilarVerdicts([odd]);
    expect(await store.similarVerdicts([odd.key])).toEqual(new Map([[odd.key, odd]]));
  });
});

describe("the memory stores", () => {
  it("share one person's verdicts between the queue and the person, and keep them from anyone else", async () => {
    const docs = memoryTailorDocs();
    const saved = verdict("Make.com", "Kissflow", "similar", "ai");
    await memoryTailorAdmin(new Map(), new Map(), docs).tailorRepo("a").saveSimilarVerdicts([saved]);
    expect((await memoryTailorRepo("a", new Map(), docs).similarVerdicts([saved.key])).get(saved.key)).toEqual(saved);
    expect(await memoryTailorRepo("b", new Map(), docs).similarVerdicts([saved.key])).toEqual(new Map());
    expect(await memoryTailorAdmin(new Map(), new Map(), docs).tailorRepo("b").similarVerdicts([saved.key])).toEqual(new Map());
  });
});

describe("the Supabase stores' requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("upsert on user_id and pair_key with the user's id: a person's rows merge, AI rows only add", async () => {
    const { posts } = fakePostgrest();
    await supabaseTailorAdmin(QUEUE_ENV).tailorRepo("a").saveSimilarVerdicts([
      verdict("Make.com", "Kissflow", "similar", "ai"), verdict("PostgreSQL", "MySQL", "same", "person"),
    ]);
    expect(posts.map(({ onConflict }) => onConflict)).toEqual(["user_id,pair_key", "user_id,pair_key"]);
    const person = posts.find(({ rows }) => rows[0]?.decided_by === "person")!;
    const ai = posts.find(({ rows }) => rows[0]?.decided_by === "ai")!;
    expect(person.prefer).toContain("resolution=merge-duplicates");
    expect(ai.prefer).toContain("resolution=ignore-duplicates");
    expect(person.rows).toEqual([expect.objectContaining({
      user_id: "a", pair_key: pairKey("PostgreSQL", "MySQL"), cv_term: "PostgreSQL", job_term: "MySQL", verdict: "same", decided_by: "person",
    })]);
    expect(ai.rows).toEqual([expect.objectContaining({ user_id: "a", pair_key: pairKey("Make.com", "Kissflow"), decided_by: "ai" })]);
  });

  it("read the queue user's own rows by user id, and a person's through their token", async () => {
    const { reads } = fakePostgrest();
    await supabaseTailorAdmin(QUEUE_ENV).tailorRepo("a").similarVerdicts([pairKey("Make.com", "Kissflow")]);
    expect(reads[0]!.searchParams.get("user_id")).toBe("eq.a");
    await supabaseTailorRepo(PERSON_ENV, { id: "a", token: "user-token" }).similarVerdicts([pairKey("Make.com", "Kissflow")]);
    expect(reads[1]!.searchParams.get("user_id")).toBeNull();
  });

  it("surface a failed read or write", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "permission denied" }, { status: 403 })));
    const store = supabaseTailorRepo(PERSON_ENV, { id: "a", token: "user-token" });
    await expect(store.similarVerdicts([pairKey("Make.com", "Kissflow")])).rejects.toThrow("similar_pairs select failed");
    await expect(store.saveSimilarVerdicts([verdict("Make.com", "Kissflow", "similar", "ai")])).rejects.toThrow("similar_pairs upsert failed");
  });
});
