import {
  EnrichParseError,
  ModelScoreSchema,
  SCORE_POLICY,
  buildRoleResult,
  findScored,
  fingerprint,
  gradedItems,
  type Experience,
  type Locale,
  type ModelBullet,
  type ModelCoverage,
  type RoleResult,
} from "@resumora/shared";
import { AiBusyError, AiInputRejectedError, AiOutputTooLongError, AiUnavailableError, callModel, type ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import { ApiError } from "../errors.ts";
import { moreNote, questionLanguageReminder, scoreSystemPrompt, scoreUserMessage } from "./prompts.ts";
import type { InsightsRepo } from "./repo.ts";

export type ScoreDeps = {
  cv: CvRepo; insights: InsightsRepo; model: ModelDeps; userId: string;
  /** The language the person uses the app in; questions and tips are written in it. Absent: the CV's language. */
  questionLanguage?: Locale;
};

export function aiError(err: unknown): never {
  // Busy: the browser asks again by itself and tells the person to wait.
  if (err instanceof AiBusyError) throw new ApiError(503, "ai_busy", "The AI service is busy right now. Wait a little and try again.");
  if (err instanceof AiUnavailableError || err instanceof AiInputRejectedError) throw new ApiError(503, "ai_unavailable", "The AI service is unavailable right now. Try again soon.");
  if (err instanceof EnrichParseError || err instanceof AiOutputTooLongError) throw new ApiError(502, "ai_bad_answer", "The AI gave an answer we couldn't use. Try again.");
  throw err;
}

/**
 * The most a grading answer may be: the role-wide part (marks and up to 8 role questions with options and amounts)
 * plus about 300 tokens a graded line. Measured on 20 Nov 2026: about 200 a line and 400–700 for the rest; a live
 * check was cut off at the old 800 + 180 a line.
 */
export const GRADE_TOKENS = (lines: number): number => Math.min(8000, 1400 + 300 * lines);

export async function gradeBullets(deps: ScoreDeps, role: Experience, locale: Locale, ids: readonly string[]): Promise<ModelBullet[]> {
  try {
    const answer = await callModel(deps.model, {
      userId: deps.userId,
      task: "enrich_score",
      schema: ModelScoreSchema,
      system: scoreSystemPrompt(locale, deps.questionLanguage),
      user: scoreUserMessage(role, ids) + questionLanguageReminder(locale, deps.questionLanguage),
      maxOutputTokens: GRADE_TOKENS(ids.length),
    });
    const actual = new Set(answer.bullets.map((b) => b.id));
    if (answer.bullets.length !== ids.length || actual.size !== ids.length || !ids.every((id) => actual.has(id))) {
      throw new EnrichParseError("Model answer must contain exactly the requested bullet ids");
    }
    return answer.bullets;
  } catch (err) {
    aiError(err);
  }
}

/**
 * Grades only `ids` (none is fine) and re-reads the whole role for its marks (score/9): used when a change set is
 * checked, so unchanged lines keep their grades but what the page shows is read again. Marks absent from the answer
 * come back undefined, and the caller keeps the stored ones. What is usable is kept (25 Nov): grades for lines not
 * asked for, or a line graded twice, are dropped, and a line asked for but not graded is simply missing from `bullets`
 * (the caller decides what to do with it). Before, any mismatch threw away the whole answer.
 */
export async function gradeWithCoverage(
  deps: ScoreDeps, role: Experience, locale: Locale, ids: readonly string[],
): Promise<{ bullets: ModelBullet[]; coverage: ModelCoverage | undefined }> {
  try {
    const answer = await callModel(deps.model, {
      userId: deps.userId,
      task: "enrich_score",
      schema: ModelScoreSchema,
      system: scoreSystemPrompt(locale, deps.questionLanguage),
      user: scoreUserMessage(role, ids)
        + (ids.length ? "" : "\nGrade no bullets: return an empty bullets list.")
        + "\nAlso return coverage for the whole role, as the page reads now."
        + questionLanguageReminder(locale, deps.questionLanguage),
      maxOutputTokens: GRADE_TOKENS(ids.length),
    });
    const asked = new Set(ids);
    const bullets = answer.bullets.filter((b) => asked.delete(b.id));
    return { bullets, coverage: answer.coverage };
  } catch (err) {
    aiError(err);
  }
}

const notSaved = () => new ApiError(409, "not_saved", "Your latest changes aren't saved yet. Try again in a moment.");

/**
 * Scores one role of the saved CV. A cached result for the same fingerprint and policy is returned
 * without another model call; otherwise the model grades the bullets and the app computes the numbers.
 * Role questions already answered in the role notes are omitted.
 * Also removes cached rows for roles that are no longer in the saved CV.
 */
export async function scoreRole(
  deps: ScoreDeps,
  /** fresh: skip the stored result and ask the model again, with the notes in view (after "Tell us about…"). */
  input: { roleId: string; fingerprint: string; fresh?: boolean;
    /** Everything asked so far is answered: asks again, for a question with options for all that is still short of 100. */ more?: boolean;
    /** The role is read from an import not used yet (`deps.cv` is that import): the saved CV's stored scores are left alone. */ ahead?: boolean },
): Promise<RoleResult> {
  const fresh = input.fresh || input.more;
  const { content } = await deps.cv.get();
  // Roles and volunteering are scored; a cached row for anything else (a project, a deleted item) is stale.
  const present = new Set(gradedItems(content).map(({ item }) => item.id));
  if (!input.ahead) {
    const stale = (await deps.insights.list()).filter((r) => !present.has(r.roleId)).map((r) => r.roleId);
    await deps.insights.remove(stale);
  }

  const found = findScored(content, input.roleId);
  if (found?.kind === "project") throw new ApiError(400, "not_scored", "Projects aren't scored.");
  const role = found?.item;
  if (!role || fingerprint(role, content.locale) !== input.fingerprint) throw notSaved();

  // Stored questions are reused only when they were written in the language wanted now.
  const wanted = deps.questionLanguage ?? content.locale;
  const inWantedLanguage = (stored: RoleResult) => (stored.questionLanguage ?? content.locale) === wanted;
  const cached = await deps.insights.get(role.id);
  let result: RoleResult;
  if (!fresh && cached && cached.fingerprint === input.fingerprint && cached.policy === SCORE_POLICY && inWantedLanguage(cached)) {
    result = cached;
  } else {
    const pending = (await deps.insights.pending(role.id)).find((entry) => entry.fingerprint === input.fingerprint && entry.result.policy === SCORE_POLICY && inWantedLanguage(entry.result));
    if (pending && !fresh) {
      result = pending.result;
    } else {
      try {
        const answer = await callModel(deps.model, {
          userId: deps.userId,
          task: "enrich_score",
          schema: ModelScoreSchema,
          system: scoreSystemPrompt(content.locale, wanted),
          user: scoreUserMessage(role, undefined, found!.kind) + moreNote(input.more) + questionLanguageReminder(content.locale, wanted),
          // score/6 and score/7 made the answer longer: a concise grade per bullet, the coverage marks and up to four more role questions.
          maxOutputTokens: GRADE_TOKENS(role.bullets.length),
        });
        result = { ...buildRoleResult(role, answer, input.fingerprint), questionLanguage: wanted };
        // Asking for more questions must not move the score: the stored grades stay, only the questions are new.
        if (input.more && cached && cached.fingerprint === input.fingerprint && cached.policy === SCORE_POLICY) {
          result = { ...cached, questions: result.questions, roleQuestions: result.roleQuestions, questionLanguage: wanted };
        }
      } catch (err) {
        aiError(err);
      }
    }
    await deps.insights.put(role.id, result);
  }
  const answered = new Set(role.notes.map((note) => note.question.trim().toLowerCase()));
  return { ...result, roleQuestions: result.roleQuestions.filter((q) => !answered.has(q.text.trim().toLowerCase())) };
}
