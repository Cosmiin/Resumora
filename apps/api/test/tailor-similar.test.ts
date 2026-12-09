import { describe, expect, it } from "vitest";
import { computeMatchScore, emptyCv, type CvContent, type JobExtraction, type MatchLabel } from "@resumora/shared";
import type { ModelDeps } from "../src/ai/call-model.ts";
import { roleWith } from "../src/enrich/fake-model.ts";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../src/tailor/memory-repo.ts";
import { scoreMatch } from "../src/tailor/score.ts";
import { applyVerdicts, pairKey, remapSimilar, similarStatus, type PairVerdict, type SimilarVerdict } from "../src/tailor/similar.ts";

const lines = ["Planned sprints in Trello for the support team", "Automated approvals with IFTTT"];
const cv = (): CvContent => ({
  ...emptyCv("en"),
  basics: { ...emptyCv("en").basics, fullName: "Ana Pop", email: "ana@example.test", summary: "Coordinated releases across three teams." },
  experience: [roleWith(lines, { title: "Operations Coordinator" })],
});
const job: JobExtraction = {
  title: "Operations Lead", company: "Beta", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "unknown", salary: null, isJobPosting: true, applyBy: null, benefits: [], summary: "Run operations.",
  requirements: [{ text: "Planning work in Asana", kind: "must", category: "skill" }],
  responsibilities: ["Automate hand-offs with Zapier"], keywords: ["Zapier"],
};
const input = () => ({ userId: "user-a", view: cv(), job });

/** The model's labels: both things the CV shows only through another tool of the same kind. */
const labels = {
  labels: [
    { ref: "r0", kind: "requirement", status: "similar", evidence: lines[0], cvTerm: "Trello", jobTerm: "Asana" },
    { ref: "k:Zapier", kind: "keyword", status: "similar", evidence: lines[1], cvTerm: "IFTTT", jobTerm: "Zapier" },
  ],
};
type Sent = { id: string; cvTerm: string; jobTerm: string; adLine: string };
const taskOf = (request: Record<string, unknown>) => (request.response_format as { json_schema: { name: string } }).json_schema.name;
const sentPairs = (request: Record<string, unknown>) =>
  (JSON.parse((request.messages as { content: string }[])[1]!.content) as { pairs: Sent[] }).pairs;
const everyPair = (verdict: PairVerdict) => (pairs: Sent[]) => ({ verdicts: pairs.map(({ id }) => ({ id, verdict })) });

/** A fake model: the score call gets `labels`, the similar check gets `verdicts` of the pairs it was sent. */
function model(verdicts: (pairs: Sent[]) => unknown = everyPair("similar")) {
  const fake = fakeModel(() => {
    const request = fake.requests.at(-1)!;
    return taskOf(request) === "tailor_similar" ? verdicts(sentPairs(request)) : labels;
  });
  return fake;
}
const checks = (fake: ReturnType<typeof fakeModel>) => fake.requests.filter((request) => taskOf(request) === "tailor_similar");
const store = () => memoryTailorRepo("user-a", new Map(), memoryTailorDocs());
const trello = pairKey("Trello", "Asana");
const ifttt = pairKey("IFTTT", "Zapier");
const verdictOn = (cvTerm: string, jobTerm: string, verdict: PairVerdict, by: SimilarVerdict["by"]): SimilarVerdict =>
  ({ key: pairKey(cvTerm, jobTerm), cvTerm, jobTerm, verdict, by });

describe("the similar check", () => {
  it("sends the new pairs in one cheap check, each with the ad's line, and nothing of the CV but its side of each pair", async () => {
    const fake = model();
    // A strong model on offer, so a call that asked for it would show its name.
    const deps = { ...fake.deps, providers: [{ ...fake.deps.providers[0]!, strongModel: "big" }] };
    const score = await scoreMatch({ model: deps, similar: store() }, input());
    expect(checks(fake)).toHaveLength(1);
    expect(sentPairs(checks(fake)[0]!)).toEqual([
      { id: "p0", cvTerm: "Trello", jobTerm: "Asana", adLine: "Planning work in Asana" },
      { id: "p1", cvTerm: "IFTTT", jobTerm: "Zapier", adLine: "Automate hand-offs with Zapier" },
    ]);
    const sent = JSON.stringify(checks(fake)[0]);
    for (const text of [...lines, "Coordinated releases", "Operations Coordinator", "Ana Pop", "ana@example.test"]) expect(sent).not.toContain(text);
    expect(score.labels.map((label) => label.status)).toEqual(["similar", "similar"]);
    expect(fake.logged.map((call) => [call.task, call.model])).toEqual([["tailor_score", "m"], ["tailor_similar", "m"]]);
  });

  it.each([
    ["requirement", "same", "met"], ["requirement", "similar", "similar"], ["requirement", "unrelated", "missing"],
    ["keyword", "same", "similar"], ["keyword", "similar", "similar"], ["keyword", "unrelated", "missing"],
  ] as const)("counts a %s's %s verdict as %s", (kind, verdict, status) => {
    expect(similarStatus(kind, verdict)).toBe(status);
  });

  it("applies a verdict to the label of its pair: a missing one loses its quote, the terms stay, a pair not judged is left alone", () => {
    const label: MatchLabel = { ref: "r0", kind: "requirement", status: "similar", evidence: lines[0]!, inferred: false, by: "ai", cvTerm: "Trello", jobTerm: "Asana" };
    const one = (verdict: PairVerdict) => new Map([[trello, verdictOn("Trello", "Asana", verdict, "ai")]]);
    expect(applyVerdicts([label], one("unrelated"))).toEqual([{ ...label, status: "missing", evidence: null }]);
    expect(applyVerdicts([label], one("same"))).toEqual([{ ...label, status: "met" }]);
    expect(applyVerdicts([label], new Map())).toEqual([label]);
  });

  it("keeps each verdict as the AI's and reuses it: the same pairs again make no check and count the same", async () => {
    const similar = store();
    const first = model((pairs) => ({ verdicts: [{ id: pairs[0]!.id, verdict: "same" }, { id: pairs[1]!.id, verdict: "unrelated" }] }));
    const once = await scoreMatch({ model: first.deps, similar }, input());
    expect(await similar.similarVerdicts([trello, ifttt])).toEqual(new Map([
      [trello, verdictOn("Trello", "Asana", "same", "ai")], [ifttt, verdictOn("IFTTT", "Zapier", "unrelated", "ai")],
    ]));
    expect(once.labels.map((label) => [label.status, label.evidence])).toEqual([["met", lines[0]], ["missing", null]]);
    const second = model(() => { throw new Error("no check expected"); });
    const again = await scoreMatch({ model: second.deps, similar }, input());
    expect(second.logged.map((call) => call.task)).toEqual(["tailor_score"]);
    expect(again.labels).toEqual(once.labels);
    expect(again.total).toBe(once.total);
  });

  it("never sends a pair the person marked unrelated, and counts its label as missing", async () => {
    const similar = store();
    await similar.saveSimilarVerdicts([verdictOn("Trello", "Asana", "unrelated", "person")]);
    const fake = model();
    const score = await scoreMatch({ model: fake.deps, similar }, input());
    expect(checks(fake).map(sentPairs)).toEqual([[{ id: "p0", cvTerm: "IFTTT", jobTerm: "Zapier", adLine: "Automate hand-offs with Zapier" }]]);
    expect(score.labels[0]).toMatchObject({ ref: "r0", status: "missing", evidence: null, cvTerm: "Trello", jobTerm: "Asana" });
    expect((await similar.similarVerdicts([trello])).get(trello)).toMatchObject({ verdict: "unrelated", by: "person" });
  });

  it("lets two scorings at once meet the same new pairs: neither fails, each counts its own check, the first verdicts kept stand", async () => {
    const similar = store();
    const [one, two] = await Promise.all([
      scoreMatch({ model: model(everyPair("same")).deps, similar }, input()),
      scoreMatch({ model: model(everyPair("unrelated")).deps, similar }, input()),
    ]);
    expect(one.labels.map((label) => label.status)).toEqual(["met", "similar"]);
    expect(two.labels.map((label) => label.status)).toEqual(["missing", "missing"]);
    const kept = [...(await similar.similarVerdicts([trello, ifttt])).values()];
    expect(kept.map(({ key, by }) => [key, by])).toEqual([[trello, "ai"], [ifttt, "ai"]]);
    expect(new Set(kept.map(({ verdict }) => verdict)).size).toBe(1);
  });

  it("makes no check when every pair has a verdict", async () => {
    const similar = store();
    await similar.saveSimilarVerdicts([verdictOn("Trello", "Asana", "similar", "ai"), verdictOn("IFTTT", "Zapier", "same", "person")]);
    const fake = model();
    const score = await scoreMatch({ model: fake.deps, similar }, input());
    expect(checks(fake)).toEqual([]);
    expect(score.labels.map((label) => label.status)).toEqual(["similar", "similar"]);
  });

  it("fails as a failed AI call when the check fails, and keeps no verdict", async () => {
    const fake = model();
    const failing: ModelDeps = {
      ...fake.deps,
      fetch: (async (url: string, init: RequestInit) => taskOf(JSON.parse(String(init.body)) as Record<string, unknown>) === "tailor_similar"
        ? new Response("{}", { status: 500 }) : fake.deps.fetch(url, init)) as typeof fetch,
    };
    const similar = store();
    await expect(scoreMatch({ model: failing, similar }, input())).rejects.toMatchObject({ status: 502, code: "ai_failed" });
    expect(await similar.similarVerdicts([trello, ifttt])).toEqual(new Map());
  });

  it.each([
    ["skips a pair", [{ id: "p0", verdict: "similar" }]],
    ["answers a pair twice", [{ id: "p0", verdict: "similar" }, { id: "p0", verdict: "same" }, { id: "p1", verdict: "similar" }]],
    ["answers a pair it was not sent", [{ id: "p0", verdict: "similar" }, { id: "p1", verdict: "similar" }, { id: "p7", verdict: "same" }]],
  ])("fails when the check %s, and keeps no verdict", async (_, verdicts) => {
    const similar = store();
    await expect(scoreMatch({ model: model(() => ({ verdicts })).deps, similar }, input())).rejects.toMatchObject({ code: "ai_failed" });
    expect(await similar.similarVerdicts([trello, ifttt])).toEqual(new Map());
  });
});

describe("remapSimilar", () => {
  const four: JobExtraction = {
    ...job, seniority: "mid", keywords: ["Zapier"],
    requirements: [
      { text: "Planning work in Asana", kind: "must", category: "skill" }, { text: "Weekly reporting", kind: "must", category: "skill" },
      { text: "Vendor contracts", kind: "must", category: "skill" }, { text: "Budget tracking", kind: "must", category: "skill" },
    ],
  };
  const met = (ref: string, evidence: string): MatchLabel => ({ ref, kind: "requirement", status: "met", evidence, inferred: false, by: "ai" });
  const before = computeMatchScore({
    job: four, cvSeniority: "mid", keptInferred: new Set(), cvHash: "0123456789abcdef",
    labels: [
      { ref: "r0", kind: "requirement", status: "similar", evidence: lines[0]!, inferred: false, by: "ai", cvTerm: "Trello", jobTerm: "Asana" },
      met("r1", "Wrote the weekly report"), met("r2", "Negotiated vendor contracts"), met("r3", "Tracked the budget"),
      { ref: "k:Zapier", kind: "keyword", status: "met", evidence: "Zapier", inferred: false, by: "text" },
    ],
  });

  it("moves a must-have to missing once the person calls its pair unrelated, capping the total at 69, with no AI call", () => {
    expect(before.total).toBeGreaterThan(69);
    const after = remapSimilar(before, new Map([[trello, verdictOn("Trello", "Asana", "unrelated", "person")]]), four);
    expect(after.labels[0]).toMatchObject({ status: "missing", evidence: null, cvTerm: "Trello", jobTerm: "Asana" });
    expect(after).toMatchObject({
      policy: "match/2", total: 69, capped: true, cappedBy: ["Planning work in Asana"], cvHash: "0123456789abcdef", cvSeniority: "mid",
    });
    expect(after.labels.slice(1)).toEqual(before.labels.slice(1));
  });

  it("leaves the score as it was when no verdict touches it", () => {
    expect(remapSimilar(before, new Map(), four)).toEqual(before);
  });
});
