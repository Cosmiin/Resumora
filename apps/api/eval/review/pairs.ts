// The pairs of the review eval: the tailoring eval's six, plus the ones in extra.json (a Romanian technical ad with
// English terms, and CVs tailored into another language than they are written in).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CvContentSchema, JobExtractionSchema, TailorLanguageSchema } from "@resumora/shared";
import { loadPairs, type Pair } from "../tailor/run.ts";

const ExtraSchema = z.object({
  cvs: z.record(z.string(), CvContentSchema),
  jobs: z.record(z.string(), JobExtractionSchema),
  /** `cv` and `job` name an entry above, or (a CV only) one of the six tailoring pairs. `language`: what the CV is tailored into. */
  pairs: z.array(z.object({ id: z.string(), description: z.string(), cv: z.string(), job: z.string(), language: TailorLanguageSchema.optional() })),
});

export function reviewPairs(): Pair[] {
  const six = loadPairs();
  const extra = ExtraSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, "extra.json"), "utf8")));
  const more = extra.pairs.map((pair): Pair => {
    const cv = extra.cvs[pair.cv] ?? six.find((known) => known.id === pair.cv)?.cv;
    const job = extra.jobs[pair.job];
    if (!cv || !job) throw new Error(`Review pair ${pair.id} names a CV or job that isn't there.`);
    return { id: pair.id, description: pair.description, locale: cv.locale, cv, job, ...(pair.language ? { language: pair.language } : {}) };
  });
  return [...six, ...more];
}
