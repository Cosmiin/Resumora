import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  CreateJobBodySchema, JobListQuerySchema, JobPatchBodySchema, findJobPosting, normalizeJobUrl,
  type Job, type JobExtraction, type JobScore, type MatchScore,
} from "@resumora/shared";
import type { ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import { baseView, freshBaseScore, isStale } from "../tailor/base-score.ts";
import { jobScore, type TailorRepo } from "../tailor/repo.ts";
import { usableScore } from "../tailor/score.ts";
import { pairKey, remapSimilar, TERM_MAX, type SimilarVerdict } from "../tailor/similar.ts";
import type { AppEnv } from "../app.ts";
import { ApiError } from "../errors.ts";
import { JOBS_PER_DAY, decodeJobCursor, encodeJobCursor, type JobMessage, type JobRepo } from "./repo.ts";

const MAX_BODY_BYTES = 100 * 1024;
const DAY_MS = 24 * 60 * 60_000;
const isUuid = (id: string) => z.uuid().safeParse(id).success;
const tooLarge = () => new ApiError(413, "payload_too_large", "This page is too large to send.");
const tooShort = () => new ApiError(400, "text_too_short", "Not enough text on this page. Select the job description and try again.");
const notFound = () => new ApiError(404, "not_found", "That job doesn't exist.");

/** The person's "Nu e similar": the CV's term and the ad's, as the final page shows the pair. */
const SimilarBodySchema = z.object({ cvTerm: z.string().trim().min(1).max(TERM_MAX), jobTerm: z.string().trim().min(1).max(TERM_MAX) });

/** The pairs the scores' similar labels name, once each (`pairKey`). */
const pairsOf = (scores: readonly (MatchScore | null)[]) => [...new Set(scores.flatMap((score) => (score?.labels ?? [])
  .flatMap(({ cvTerm, jobTerm }) => (cvTerm && jobTerm ? [pairKey(cvTerm, jobTerm)] : []))))];

/**
 * A kept score as the person's pair verdicts count today (design 6.4): worked out again in code when a verdict moved
 * one of its labels, else the same score. A score read on other lines of the ad is left as it is.
 */
const follow = (score: MatchScore | null, verdicts: ReadonlyMap<string, SimilarVerdict>, job: JobExtraction) =>
  (score && usableScore(score, job) ? remapSimilar(score, verdicts, job) : score);

export function jobRoutes(deps: {
  repoFor(c: Context<AppEnv>): JobRepo;
  tailorRepoFor(c: Context<AppEnv>): TailorRepo;
  cvFor(c: Context<AppEnv>): CvRepo;
  modelFor(c: Context<AppEnv>): ModelDeps;
  queue: { send(message: JobMessage): Promise<void> };
  now(): Date;
}) {
  const app = new Hono<AppEnv>();

  /**
   * The job's scores for the copy `?cv=` picks (anything else counts as absent), as GET /:id/score answers them. Each
   * follows the person's pair verdicts (design 6.4): one a verdict moved is saved, with no AI call. A copy edited since
   * its score is only shown so: saving its score would mark it up to date.
   */
  async function scoresFor(c: Context<AppEnv>, tailor: TailorRepo, job: Job): Promise<JobScore> {
    const { extracted } = job;
    // A Base score under the old rule is stale whatever the CV says; else the Base CV is read to compare hashes, and
    // the job's lines and keywords are compared with the ones the score read.
    const stale = async (base: MatchScore) => base.policy !== "match/2"
      || (extracted != null && isStale(base, baseView((await deps.cvFor(c).get()).content, extracted).hash, extracted));
    const answer = await jobScore(tailor, job.id, c.req.query("cv"), stale);
    const keys = pairsOf([answer.base, answer.tailored]);
    if (!extracted || keys.length === 0) return answer;
    const verdicts = await tailor.similarVerdicts(keys);
    const base = follow(answer.base, verdicts, extracted);
    const tailored = follow(answer.tailored, verdicts, extracted);
    if (base && base !== answer.base) await tailor.saveScore(job.id, "base", null, base);
    if (tailored && tailored !== answer.tailored && answer.tailoredCvId && !answer.stale) {
      await tailor.saveScore(job.id, "tailored", answer.tailoredCvId, tailored);
    }
    return { ...answer, base, tailored };
  }

  app.post("/", async (c) => {
    if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) throw tooLarge();
    let input: unknown;
    try {
      input = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      input = {};
    }
    const parsed = CreateJobBodySchema.safeParse(input);
    if (!parsed.success) {
      if (parsed.error.issues.some((issue) => issue.path[0] === "url")) {
        throw new ApiError(400, "invalid_url", "This doesn't look like a job link.");
      }
      if (parsed.error.issues.some((issue) => issue.path[0] === "pageText" && issue.code === "too_small")) throw tooShort();
      throw parsed.error;
    }
    const body = parsed.data;
    if (!body.pageText) throw tooShort();

    const repo = deps.repoFor(c);
    const urlNormalized = normalizeJobUrl(body.url);
    const existing = await repo.findByUrl(urlNormalized);
    if (existing) return c.json({ id: existing, existing: true });
    const since = new Date(deps.now().getTime() - DAY_MS).toISOString();
    if ((await repo.countRunsSince(since)) >= JOBS_PER_DAY) {
      throw new ApiError(429, "job_limit", `You can add up to ${JOBS_PER_DAY} jobs per day.`);
    }
    const created = await repo.create({
      id: crypto.randomUUID(), source: body.source ?? "extension", url: body.url, urlNormalized,
      rawText: body.pageText.slice(0, 30_000), jsonLd: findJobPosting(body.jsonLd ?? []),
    });
    if (created.existing) return c.json({ id: created.id, existing: true });
    try {
      await deps.queue.send({ jobId: created.id, userId: c.get("user").id });
    } catch (err) {
      await repo.remove(created.id);
      throw err;
    }
    return c.json({ id: created.id }, 202);
  });

  app.get("/", async (c) => {
    const invalid = () => new ApiError(400, "invalid_request", "Something went wrong loading your jobs. Reload the page.");
    const parsed = JobListQuerySchema.safeParse(c.req.query());
    if (!parsed.success) throw invalid();
    const { limit, cursor, source } = parsed.data;
    const after = cursor === undefined ? null : decodeJobCursor(cursor);
    if (cursor !== undefined && !after) throw invalid();
    const { items, next } = await deps.repoFor(c).list({ limit, after, source });
    // One call for the whole page: each job's list score and the languages it has a tailored CV in.
    const summaries = await deps.tailorRepoFor(c).summaries(items.map((item) => item.id));
    return c.json({ items: items.map((item) => ({ ...item, ...summaries.get(item.id) })), nextCursor: next ? encodeJobCursor(next) : null });
  });

  app.get("/:id", async (c) => {
    const id = c.req.param("id");
    const found = isUuid(id) ? await deps.repoFor(c).get(id) : null;
    if (!found) throw notFound();
    return c.json(found);
  });

  app.get("/:id/score", async (c) => {
    const id = c.req.param("id");
    const job = isUuid(id) ? await deps.repoFor(c).get(id) : null;
    if (!job) throw notFound();
    return c.json(await scoresFor(c, deps.tailorRepoFor(c), job));
  });

  /**
   * The person's "Nu e similar" on a similar pair (design 6.4, 6.12): unrelated from then on, at every job, and never
   * sent to the AI again. This job's Base score and each copy's latest score follow it in code, with no AI call (a copy
   * edited since its score is left to its re-check); other jobs follow on their next read. Answers as GET /:id/score.
   */
  app.post("/:id/similar", async (c) => {
    const id = c.req.param("id");
    const { cvTerm, jobTerm } = SimilarBodySchema.parse(await c.req.json().catch(() => ({})));
    const job = isUuid(id) ? await deps.repoFor(c).get(id) : null;
    if (!job) throw notFound();
    const tailor = deps.tailorRepoFor(c);
    await tailor.saveSimilarVerdicts([{ key: pairKey(cvTerm, jobTerm), cvTerm, jobTerm, verdict: "unrelated", by: "person" }]);
    if (job.extracted) {
      const copies = (await tailor.scoreCopies(id)).filter((copy) => !copy.scoreStale);
      const latest = await Promise.all(copies.map(async (copy) => ({ id: copy.id, score: await tailor.getScore(id, "tailored", copy.id) ?? copy.score })));
      const keys = pairsOf(latest.map(({ score }) => score));
      const verdicts = keys.length > 0 ? await tailor.similarVerdicts(keys) : new Map<string, SimilarVerdict>();
      for (const copy of latest) {
        const moved = follow(copy.score, verdicts, job.extracted);
        if (moved && moved !== copy.score) await tailor.saveScore(id, "tailored", copy.id, moved);
      }
    }
    return c.json(await scoresFor(c, tailor, job));
  });

  /**
   * Score 1 for a ready job: worked out when it has none (saved before scoring existed, or scoring failed once) or a
   * stale one (design 6.11); a fresh one is returned as it is.
   */
  app.post("/:id/score", async (c) => {
    const id = c.req.param("id");
    const job = isUuid(id) ? await deps.repoFor(c).get(id) : null;
    if (!job) throw notFound();
    if (job.status !== "ready" || !job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    const tailor = deps.tailorRepoFor(c);
    await freshBaseScore({ model: deps.modelFor(c), tailor, cv: deps.cvFor(c) }, { userId: c.get("user").id, jobId: id, job: job.extracted });
    return c.json(await jobScore(tailor, id, undefined, () => false));
  });

  app.patch("/:id", async (c) => {
    const id = c.req.param("id");
    const { version, extracted, ...fields } = JobPatchBodySchema.parse(await c.req.json().catch(() => ({})));
    const repo = deps.repoFor(c);
    const result = isUuid(id) ? await repo.patch(id, version, extracted, fields) : "not_found";
    if (result === "not_found") throw notFound();
    if (result === "conflict") throw new ApiError(409, "version_conflict", "This job changed elsewhere. Reload to see the latest.");
    if (result === "wrong_status") throw new ApiError(409, "wrong_status", "This job can't be changed right now.");
    const updated = await repo.get(id);
    if (!updated) throw notFound();
    return c.json(updated);
  });

  app.delete("/:id", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id) || !(await deps.repoFor(c).remove(id))) throw notFound();
    return c.body(null, 204);
  });

  return app;
}
