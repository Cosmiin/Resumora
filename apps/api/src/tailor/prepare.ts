import { scoredItems, type CvContent, type JobExtraction, type TailoredCv, type TailorRun } from "@resumora/shared";
import type { ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import { ApiError } from "../errors.ts";
import { sameCv, type TailorRepo } from "./repo.ts";
import { jobNotFound } from "./start.ts";
import { translateContent } from "./translate.ts";

/**
 * The CV a run's steps read and rebuild roles from. A copy in the Base CV's own language: the Base CV. A copy in
 * another language, once prepared: its snapshot, which is the Base CV translated, with the notes the person's roles
 * hold today (a translation carries none of its own, and answers given since belong to the Base CV).
 */
export function runSource(base: CvContent, doc: Pick<TailoredCv, "language" | "baseSnapshot">): CvContent {
  if (doc.language === base.locale || doc.baseSnapshot.locale !== doc.language) return base;
  const source = structuredClone(doc.baseSnapshot);
  const own = new Map(scoredItems(base).map(({ item }) => [item.id, item]));
  for (const { item } of scoredItems(source)) item.notes = structuredClone(own.get(item.id)?.notes ?? []);
  return source;
}

/**
 * Before a run's steps: a copy whose language is not the Base CV's gets the whole Base CV in its language (one
 * translation call, told the ad's keywords), as its content and as the person's own wording it is compared with, so
 * the lines tailoring leaves alone are in the same language as the ones it rewords. The notes stay on the Base CV.
 * Does nothing, and costs nothing, for a copy in the Base CV's language or one already translated. Nor for a copy
 * that already holds something of its own (tailored before translation existed, or edited by hand, then tailored
 * again for a few steps): replacing it would lose that work, so it stays as it is and its steps read the Base CV.
 */
export async function prepareRun(
  deps: { model: ModelDeps; tailor: TailorRepo; cv: CvRepo },
  input: { userId: string; run: TailorRun; job: JobExtraction },
): Promise<{ translated: boolean; flagged: number }> {
  const { run } = input;
  const doc = run.tailoredCvId ? await deps.tailor.readTailoredCv(run.tailoredCvId) : null;
  if (!doc) throw jobNotFound();
  const base = (await deps.cv.get()).content;
  const nothing = { translated: false, flagged: 0 };
  if (run.status === "done" || doc.language === base.locale || doc.content.locale === doc.language) return nothing;
  // Only a copy that is still the person's own wording, with nothing proposed or decided on it, is replaced.
  if (Object.keys(doc.review ?? {}).length > 0 || !sameCv(doc.content, doc.baseSnapshot)) return nothing;

  const withoutNotes = structuredClone(base);
  for (const { item } of scoredItems(withoutNotes)) item.notes = [];
  const { cv: content, flagged } = await translateContent(deps.model, {
    userId: input.userId, cv: withoutNotes, letter: null, language: doc.language, terms: input.job.keywords ?? [],
  });
  const saved = await deps.tailor.saveTailoredCv(doc.id, doc.version, { content, review: {}, score: doc.score, scoreStale: true, baseSnapshot: content });
  if (saved === "conflict") {
    // Another request prepared it meanwhile (a second click): that translation stands.
    const now = await deps.tailor.readTailoredCv(doc.id);
    if (now?.content.locale === doc.language) return nothing;
    throw new ApiError(409, "version_conflict", "This tailored CV was saved somewhere else first.");
  }
  return { translated: true, flagged };
}
