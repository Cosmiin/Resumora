import {
  ANALYSIS_POLICY, LineFactSchema, ModelQuestionSchema, ResultMarkSchema,
  cleanOptions, composeText, dropContradicting, gapWithoutQuestion, orderQuestions, roleMarks, scoreV2,
  type CvContent, type Experience, type Locale, type RoleResult,
} from "@resumora/shared";
import { z } from "zod";
import { callModel } from "../../ai/call-model.ts";
import type { InsightsRepo } from "../repo.ts";
import { aiError } from "../score.ts";
import { step3System, step3User } from "./prompts.ts";
import { savedRole, type V2Deps } from "./shape.ts";

export type AnalyzeDeps = V2Deps & { insights: InsightsRepo };

export const Step3Schema = z.object({ lines: z.array(LineFactSchema), result: ResultMarkSchema, questions: z.array(ModelQuestionSchema) });

/** Line facts, the result and up to 4 questions with options: about 250 tokens a line plus the questions. */
const ANALYZE_TOKENS = (lines: number) => Math.min(8000, 1800 + 250 * lines);

/** The CV's own tools, offered as options where they fit the line (step 3, rule 7). */
const toolsOf = (content: CvContent) => content.technicalSkills.map((s) => s.name.trim()).filter(Boolean);

/**
 * Step 3 for one role: the model gives line facts, the result mark and questions; the code computes the marks and the
 * score, cleans the options, drops contradicting ones, keeps one question per criterion (at most 4, by gain) and builds
 * each question's text from its topic. A gap with no question asks once more (P22).
 */
export async function runAnalysis(
  deps: V2Deps, role: Experience, cvTools: readonly string[], appLang: Locale, fingerprint: string,
): Promise<RoleResult> {
  const skipped = role.skipped ?? [];
  const ask = async () => {
    try {
      return await callModel(deps.model, {
        userId: deps.userId, task: "enrich_v2_analyze", schema: Step3Schema,
        system: step3System(appLang), user: step3User(role, cvTools), maxOutputTokens: ANALYZE_TOKENS(role.bullets.length),
      });
    } catch (err) {
      aiError(err);
    }
  };
  let answer = await ask();
  let marks = roleMarks(answer.lines, answer.result, role.bullets);
  if (gapWithoutQuestion(marks, answer.questions, skipped)) {
    const again = await ask().catch(() => null);
    if (again?.questions.length) {
      answer = again;
      marks = roleMarks(answer.lines, answer.result, role.bullets);
    }
  }
  const ids = new Set(role.bullets.map((b) => b.id));
  const shaped = orderQuestions(dropContradicting(cleanOptions(answer.questions, appLang), role.bullets), marks, role.bullets, skipped);
  return {
    roleId: role.id,
    policy: ANALYSIS_POLICY,
    fingerprint,
    score: scoreV2(marks, role.bullets, skipped),
    bullets: [],
    nextStep: null,
    questions: [],
    roleQuestions: [],
    thin: role.bullets.length <= 1,
    questionLanguage: appLang,
    analysis: {
      lines: answer.lines.filter((f) => ids.has(f.id)),
      marks,
      questions: shaped.map((q) => ({ ...q, text: composeText(q, appLang) })),
    },
  };
}

/** A question whose text the person already answered (a role note with the same question) is not asked again. */
function withoutAnswered(result: RoleResult, role: Experience): RoleResult {
  if (!result.analysis) return result;
  const answered = new Set(role.notes.filter((n) => n.jobId === undefined).map((n) => n.question.trim().toLowerCase()));
  return { ...result, analysis: { ...result.analysis, questions: result.analysis.questions.filter((q) => !answered.has(q.text.trim().toLowerCase())) } };
}

/**
 * The role's analysis (score/16): the stored one when it was made for this fingerprint, policy and question language
 * (also one stored as pending by the write step), otherwise a new one, stored. `fresh` asks the model again.
 */
export async function analyzeRole(deps: AnalyzeDeps, input: { roleId: string; fingerprint: string; fresh?: boolean }): Promise<RoleResult> {
  const { role, content } = await savedRole(deps.cv, input.roleId, input.fingerprint);
  const appLang = deps.questionLanguage ?? content.locale;
  const usable = (r: RoleResult) =>
    r.policy === ANALYSIS_POLICY && r.fingerprint === input.fingerprint && (r.questionLanguage ?? content.locale) === appLang;
  const cached = await deps.insights.get(role.id);
  if (!input.fresh && cached && usable(cached)) return withoutAnswered(cached, role);
  const pending = input.fresh ? undefined : (await deps.insights.pending(role.id)).find((e) => e.fingerprint === input.fingerprint && usable(e.result));
  const result = pending?.result ?? (await runAnalysis(deps, role, toolsOf(content), appLang, input.fingerprint));
  await deps.insights.put(role.id, result);
  return withoutAnswered(result, role);
}
