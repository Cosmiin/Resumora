import { hasTerm, JobExtractionSchema, type JobExtraction } from "@resumora/shared";
import { z } from "zod";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import type { LogFn } from "../errors.ts";
import { buildJobUserPrompt, jobExtractPrompt, jobKeywordsPrompt } from "./prompts.ts";
import type { JobWork } from "./repo.ts";

/** The job reading: everything but the keywords (their own call) and the benefits (no longer read, 7 Dec 2026). */
const ReadSchema = JobExtractionSchema.omit({ benefits: true, keywords: true }).extend({ positionClosed: z.boolean() });
/** A keyword and the other forms the page uses for it. The forms are read leniently: code keeps the ones that hold. */
const KeywordsSchema = z.object({ keywords: z.array(z.object({ term: z.string().max(80), also: z.array(z.string()) })).max(30) });
/** One keyword call is asked again once when it fails (owner, 7 Dec 2026). */
const KEYWORD_TRIES = 2;
/** What the job keeps of a keyword's other forms (`keywordForms` in the shared schema). */
const MAX_FORMS = 4;
const MAX_FORM_LETTERS = 80;

/** Lower case, one space between words: how two keywords are found to be the same. */
const plain = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The ad's keywords: blanks and repeats (letter case and spacing aside) are dropped and the model's order is kept.
 * Not checked against the page: the model often writes a term in its base form ("picking" for "Pick", "teste automate"
 * for "testelor automate"), and the trial of 7 Dec 2026 lost good keywords that way. Null when both tries failed.
 *
 * A keyword's other forms (design 6.6: "BI" and "Business Intelligence" count once) are checked: a form is kept only
 * when the page writes it as whole words and it repeats no keyword or form kept before it, at most four to a keyword.
 * A keyword that repeats an earlier keyword's form is dropped, so the two forms are never two keywords.
 */
async function readKeywords(
  deps: { model: ModelDeps }, work: JobWork, user: string,
): Promise<{ terms: string[]; forms: Record<string, string[]> } | null> {
  for (let attempt = 1; attempt <= KEYWORD_TRIES; attempt++) {
    try {
      const { keywords } = await callModel(deps.model, {
        userId: work.userId, task: "job_keywords", schema: KeywordsSchema, system: jobKeywordsPrompt, user, maxOutputTokens: 1200,
      });
      const seen = new Set<string>();
      const terms: string[] = [];
      const forms = new Map<string, string[]>();
      for (const entry of keywords) {
        const term = entry.term.trim();
        if (!plain(term) || seen.has(plain(term))) continue;
        seen.add(plain(term));
        terms.push(term);
        const kept: string[] = [];
        for (const form of entry.also.map((item) => item.trim())) {
          if (kept.length === MAX_FORMS) break;
          if (!plain(form) || form.length > MAX_FORM_LETTERS || seen.has(plain(form)) || !hasTerm(work.rawText, form)) continue;
          seen.add(plain(form));
          kept.push(form);
        }
        if (kept.length > 0) forms.set(term, kept);
      }
      // From a map: a keyword named like a built-in ("__proto__") is the job's own entry, never the object's prototype.
      return { terms, forms: Object.fromEntries(forms) };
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
    const found = await keywords;
    // Both tries failed: the job is saved as jobs read before keywords existed, and its score has no keyword part.
    if (found === null) deps.log?.({ msg: "job keywords failed", jobId: work.id });
    const kept = found === null ? {} : { keywords: found.terms, ...(Object.keys(found.forms).length > 0 ? { keywordForms: found.forms } : {}) };
    return { ok: true, extracted: { ...read, benefits: [], ...kept } };
  } catch {
    return { ok: false, code: "ai_failed" };
  }
}
