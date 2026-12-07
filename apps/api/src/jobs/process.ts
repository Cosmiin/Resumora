import { JobExtractionSchema, type JobExtraction } from "@resumora/shared";
import { z } from "zod";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import type { LogFn } from "../errors.ts";
import { buildJobUserPrompt, jobExtractPrompt, jobKeywordsPrompt } from "./prompts.ts";
import type { JobWork } from "./repo.ts";

/** The job reading: everything but the keywords (their own call) and the benefits (no longer read, 7 Dec 2026). */
const ReadSchema = JobExtractionSchema.omit({ benefits: true, keywords: true }).extend({ positionClosed: z.boolean() });
const KeywordsSchema = z.object({ keywords: z.array(z.string().max(80)).max(30) });
/** One keyword call is asked again once when it fails (owner, 7 Dec 2026). */
const KEYWORD_TRIES = 2;

/** Lower case, one space between words: how two keywords are found to be the same. */
const plain = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The ad's keywords: blanks and repeats (letter case and spacing aside) are dropped and the model's order is kept.
 * Not checked against the page: the model often writes a term in its base form ("picking" for "Pick", "teste automate"
 * for "testelor automate"), and the trial of 7 Dec 2026 lost good keywords that way. Null when both tries failed.
 */
async function readKeywords(deps: { model: ModelDeps }, work: JobWork, user: string): Promise<string[] | null> {
  for (let attempt = 1; attempt <= KEYWORD_TRIES; attempt++) {
    try {
      const { keywords } = await callModel(deps.model, {
        userId: work.userId, task: "job_keywords", schema: KeywordsSchema, system: jobKeywordsPrompt, user, maxOutputTokens: 800,
      });
      const seen = new Set<string>();
      return keywords.map((term) => term.trim()).filter((term) => {
        const key = plain(term);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    } catch {
      // The call logs its own failure (never the page text); the second try follows at once.
    }
  }
  return null;
}

export async function processJob(
  deps: { model: ModelDeps; now?: () => Date; log?: LogFn },
  work: JobWork,
): Promise<{ ok: true; extracted: JobExtraction } | { ok: false; code: "not_a_job" | "ai_failed" }> {
  const today = deps.now?.() ?? new Date();
  const user = buildJobUserPrompt(work, today.toISOString().slice(0, 10));
  // Both calls read the same text at the same time, so the keywords add no wait. readKeywords never throws.
  const keywords = readKeywords(deps, work, user);
  try {
    const read = await callModel(deps.model, {
      userId: work.userId,
      task: "job_extract",
      schema: ReadSchema,
      system: jobExtractPrompt,
      user,
      maxOutputTokens: 2400,
    });
    if (!read.isJobPosting) return { ok: false, code: "not_a_job" };
    if (!read.title.trim()) return { ok: false, code: "ai_failed" };
    if (read.applyBy) {
      const earliest = new Date(today);
      const latest = new Date(today);
      earliest.setUTCFullYear(today.getUTCFullYear() - 1);
      latest.setUTCFullYear(today.getUTCFullYear() + 2);
      if (read.applyBy < earliest.toISOString().slice(0, 10)
        || read.applyBy > latest.toISOString().slice(0, 10)) {
        read.applyBy = null;
      }
    }
    const terms = await keywords;
    // Both tries failed: the job is saved as jobs read before keywords existed, and the score names its own.
    if (terms === null) deps.log?.({ msg: "job keywords failed", jobId: work.id });
    return { ok: true, extracted: { ...read, benefits: [], ...(terms === null ? {} : { keywords: terms }) } };
  } catch {
    return { ok: false, code: "ai_failed" };
  }
}
