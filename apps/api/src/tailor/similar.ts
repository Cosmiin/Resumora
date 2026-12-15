// The second check of "similar" labels (design 2026-12-09, 6.4): a verdict on a pair of terms, the CV's and the job's,
// kept per person and reused for every job.
import { z } from "zod";
import { computeMatchScore, hasTerm, type JobExtraction, type MatchLabel, type MatchScore } from "@resumora/shared";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import { sameSkill } from "../skill-name.ts";
import type { TailorRepo } from "./repo.ts";
import { similarSystemPrompt, similarUserMessage } from "./similar-prompts.ts";

/** same: another name for the same thing; similar: another thing of the same kind, used for the same work. */
export type PairVerdict = "same" | "similar" | "unrelated";

/** A verdict on one pair, by the AI check or by the person ("Nu e similar"). A person's verdict is never replaced by the AI's. */
export type SimilarVerdict = { key: string; cvTerm: string; jobTerm: string; verdict: PairVerdict; by: "ai" | "person" };

/** Where a person's verdicts are kept: their tailoring store. */
export type SimilarStore = Pick<TailorRepo, "similarVerdicts" | "saveSimilarVerdicts">;

/** The longest term a pair keeps (the database holds no more); a similar label naming a longer one is missing. */
export const TERM_MAX = 120;

/** One key per pair, whichever way round and however it is spelled: "Make.com" and "Kissflow" is " kissflow" and "MAKE.COM". */
export function pairKey(cvTerm: string, jobTerm: string): string {
  return [sameSkill(cvTerm), sameSkill(jobTerm)].sort().join(" ↔ ");
}

/**
 * What a verdict makes of a label. Another name for the ad's thing meets a requirement; a keyword stays similar, as
 * only its own words on the CV meet it. Unrelated is missing.
 */
export function similarStatus(kind: MatchLabel["kind"], verdict: PairVerdict): MatchLabel["status"] {
  if (verdict === "unrelated") return "missing";
  return verdict === "same" && kind === "requirement" ? "met" : "similar";
}

/**
 * Every label naming a pair that has a verdict takes the verdict's status; a missing one loses its quote, and the two
 * terms stay, so a later verdict on the pair finds the label again. A label the verdicts leave as it was is the same object.
 */
export function applyVerdicts(labels: readonly MatchLabel[], verdicts: ReadonlyMap<string, SimilarVerdict>): MatchLabel[] {
  return labels.map((label) => {
    const found = label.cvTerm && label.jobTerm ? verdicts.get(pairKey(label.cvTerm, label.jobTerm)) : undefined;
    const status = found ? similarStatus(label.kind, found.verdict) : label.status;
    return status === label.status ? label : { ...label, status, evidence: status === "missing" ? null : label.evidence };
  });
}

/** A kept score as the verdicts now make it, worked out again by code with its own level and hash: no AI call. */
export function remapSimilar(score: MatchScore, verdicts: ReadonlyMap<string, SimilarVerdict>, job: JobExtraction): MatchScore {
  const labels = applyVerdicts(score.labels, verdicts);
  if (labels.every((label, index) => label === score.labels[index])) return score;
  return computeMatchScore({ job, labels, cvSeniority: score.cvSeniority ?? null, keptInferred: new Set(), cvHash: score.cvHash });
}

const VerdictsSchema = z.object({
  verdicts: z.array(z.object({ id: z.string(), verdict: z.enum(["same", "similar", "unrelated"]) })),
});

/** One cheap call for all the pairs: their verdicts by key. Each pair must come back exactly once, or the call fails. */
export async function checkSimilar(
  deps: { model: ModelDeps },
  input: { userId: string; pairs: { key: string; cvTerm: string; jobTerm: string; adLine: string }[] },
): Promise<Map<string, PairVerdict>> {
  const sent = input.pairs.map(({ cvTerm, jobTerm, adLine }, index) => ({ id: `p${index}`, cvTerm, jobTerm, adLine }));
  const { verdicts } = await callModel(deps.model, {
    userId: input.userId, task: "tailor_similar", tier: "cheap", schema: VerdictsSchema,
    system: similarSystemPrompt, user: similarUserMessage(sent), maxOutputTokens: 2000,
  });
  const byId = new Map<string, PairVerdict>();
  for (const { id, verdict } of verdicts) {
    if (!sent.some((pair) => pair.id === id) || byId.has(id)) throw new Error("Invalid pair verdicts");
    byId.set(id, verdict);
  }
  if (byId.size !== sent.length) throw new Error("Missing pair verdicts");
  return new Map(input.pairs.map(({ key }, index) => [key, byId.get(`p${index}`)!]));
}

/** The ad's line a pair comes from: a requirement's own text; for a keyword, the first requirement or duty naming it. */
function adLine(label: MatchLabel, job: JobExtraction): string {
  if (label.kind === "requirement") return job.requirements[Number(label.ref.slice(1))]?.text ?? label.jobTerm!;
  const term = label.ref.slice(2);
  return [...job.requirements.map(({ text }) => text), ...job.responsibilities].find((line) => hasTerm(line, term)) ?? term;
}

/**
 * The verdicts of every pair the labels name, for `applyVerdicts`. The pairs with no verdict yet go to one check and
 * are kept as the AI's before any score counts them; a kept verdict, the person's above all, is never asked again. A
 * failed check keeps nothing.
 */
export async function verdictsFor(
  deps: { model: ModelDeps; similar: SimilarStore }, input: { userId: string; job: JobExtraction; labels: readonly MatchLabel[] },
): Promise<Map<string, SimilarVerdict>> {
  const pairs = new Map<string, { key: string; cvTerm: string; jobTerm: string; adLine: string }>();
  for (const label of input.labels) {
    if (!label.cvTerm || !label.jobTerm) continue;
    const key = pairKey(label.cvTerm, label.jobTerm);
    if (!pairs.has(key)) pairs.set(key, { key, cvTerm: label.cvTerm, jobTerm: label.jobTerm, adLine: adLine(label, input.job) });
  }
  if (pairs.size === 0) return new Map();
  const verdicts = await deps.similar.similarVerdicts([...pairs.keys()]);
  const fresh = [...pairs.values()].filter(({ key }) => !verdicts.has(key));
  if (fresh.length > 0) {
    const answers = await checkSimilar(deps, { userId: input.userId, pairs: fresh });
    const rows = fresh.map(({ key, cvTerm, jobTerm }): SimilarVerdict => ({ key, cvTerm, jobTerm, verdict: answers.get(key)!, by: "ai" }));
    await deps.similar.saveSimilarVerdicts(rows);
    for (const row of rows) verdicts.set(row.key, row);
  }
  return verdicts;
}
