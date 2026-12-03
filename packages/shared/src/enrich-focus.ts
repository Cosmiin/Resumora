import { z } from "zod";
import type { Experience, Note } from "./cv.ts";
import { buildRoleResult, EnrichParseError, hashText, modelMarks, type ModelBullet, type ModelCoverage, type RoleResult } from "./enrich.ts";

export const BRAIN_DUMP_QUESTION = "What did a normal week here look like?";
export const MAX_PENDING = 5;

export function notesHash(notes: readonly Note[]): string {
  return hashText(notes.map((n) => n.id + "\u0000" + n.answer).join("\u0001"));
}

export function mergeGrades(
  role: Experience,
  stored: RoleResult | null,
  graded: ModelBullet[],
  fingerprintValue: string,
  /** Fresh role-wide marks (a grading call that re-read the role). Absent: the stored marks are kept. */
  coverage?: ModelCoverage,
): RoleResult {
  const bullets = role.bullets.map(({ id }): ModelBullet => {
    const fresh = graded.find((b) => b.id === id);
    if (fresh) return fresh;
    const old = stored?.bullets.find((b) => b.id === id);
    if (!old) throw new EnrichParseError(`Missing grades for bullet id: ${id}`);
    return {
      id,
      meaningful: old.issue !== "example",
      contribution: old.contribution,
      clarity: old.clarity,
      specificity: old.specificity,
      // The grader's own Result grade: whether a number is said before is worked out again from the texts (score/15).
      impact: old.said?.impact ?? old.impact,
      concise: old.concise,
      issue: old.issue,
      duplicateOf: old.issue === "duplicate" ? role.bullets[0]!.id : null,
      tip: old.tip,
      question: old.question,
      options: stored?.questions.find((q) => q.bulletId === id)?.options ?? [],
      // A blank option's amounts stay with it (score/12).
      amounts: stored?.questions.find((q) => q.bulletId === id)?.amounts,
    };
  });
  return {
    // The role-wide marks are kept from the stored result unless fresh ones are given: grading one bullet again does not re-read the role.
    ...buildRoleResult(role, { bullets, nextStepId: stored?.nextStep?.bulletId ?? null, coverage: coverage ?? (stored?.coverage ? modelMarks(stored.coverage) : undefined) }, fingerprintValue),
    roleQuestions: stored?.roleQuestions ?? [],
    thin: role.bullets.length <= 1 || (stored?.thin ?? false),
  };
}

export const ImproveAnswerSchema = z.union([
  z.object({
    needsDetail: z.literal(true),
    nextQuestion: z.object({ text: z.string(), options: z.array(z.string().max(60)).max(4) }).nullable().default(null),
  }).strict(),
  z.object({
    proposal: z.object({ bulletId: z.string(), text: z.string() }),
    bulletBefore: z.number().int(),
    bulletAfter: z.number().int(),
    roleBefore: z.number().int().nullable(),
    roleAfter: z.number().int(),
    cached: z.boolean(),
  }).strict(),
]);
export type ImproveAnswer = z.infer<typeof ImproveAnswerSchema>;

export const BrainDumpAnswerSchema = z.object({
  proposals: z.array(z.object({ id: z.string(), text: z.string(), score: z.number().int() })).max(4),
  roleBefore: z.number().int().nullable(),
  roleAfterAll: z.number().int().nullable(),
}).strict();
export type BrainDumpAnswer = z.infer<typeof BrainDumpAnswerSchema>;

export const RoleFactsAnswerSchema = z.object({
  facts: z.array(z.string()).max(8),
  fromNotes: z.string(),
}).strict();
export type RoleFactsAnswer = z.infer<typeof RoleFactsAnswerSchema>;
