import { Hono, type Context } from "hono";
import { z } from "zod";
import { CvContentSchema, TailoredCvSchema } from "@resumora/shared";
import type { AppEnv } from "../app.ts";
import { readJson, saveResponse } from "../cv/routes.ts";
import { ApiError } from "../errors.ts";
import type { JobRepo } from "../jobs/repo.ts";
import type { CvRepo } from "../cv/repo.ts";
import { jobScore, type TailorRepo } from "./repo.ts";
import { scoreTailored } from "./accept.ts";
import { RetailorBodySchema, startRetailor } from "./retailor.ts";
import { TranslateBodySchema, translateTailored } from "./translate.ts";
import { editCoverLetter, LetterBodySchema, LetterEditSchema, writeCoverLetter } from "./letter.ts";
import type { ModelDeps } from "../ai/call-model.ts";
import { jobNotFound } from "./start.ts";
import { fitTailored, growsPastLimit } from "./fit.ts";
import { reviewItem, ReviewItemBodySchema } from "./review-item.ts";

const SaveBody = z.object({ content: CvContentSchema, expectedVersion: z.number().int().min(1) });
const FitBody = z.object({ version: z.number().int().min(1), apply: z.number().int().min(0).max(1000).optional() });
const TemplateBody = z.object({ template: TailoredCvSchema.shape.template });
const isUuid = (id: string) => z.uuid().safeParse(id).success;
const notFound = () => new ApiError(404, "not_found", "This tailored CV no longer exists.");

/** Mounted at /v1: GET /jobs/:id/tailored, GET/PUT/PATCH /tailored/:id and POST /tailored/:id/score. RLS keeps other users' rows invisible (404). */
export function tailoredRoutes(deps: {
  jobsFor(c: Context<AppEnv>): JobRepo;
  cvFor(c: Context<AppEnv>): CvRepo;
  tailorFor(c: Context<AppEnv>): TailorRepo;
  modelFor(c: Context<AppEnv>): ModelDeps;
  now(): Date;
}) {
  const app = new Hono<AppEnv>();
  const id = (c: Context<AppEnv>) => {
    const value = c.req.param("id") ?? "";
    if (!isUuid(value)) throw notFound();
    return value;
  };

  app.get("/jobs/:id/tailored", async (c) => {
    const jobId = c.req.param("id");
    if (!isUuid(jobId) || !(await deps.jobsFor(c).get(jobId))) throw jobNotFound();
    return c.json({ items: await deps.tailorFor(c).listTailoredCvs(jobId) });
  });

  app.get("/tailored/:id", async (c) => {
    const cv = await deps.tailorFor(c).readTailoredCv(id(c));
    if (!cv) throw notFound();
    return c.json(cv);
  });

  app.put("/tailored/:id", async (c) => {
    const tailoredId = id(c);
    const { content, expectedVersion } = SaveBody.parse(await readJson(c));
    const tailor = deps.tailorFor(c);
    const before = await tailor.getTailoredCv(tailoredId);
    if (!before) throw notFound();
    // A role shows one to four lines: a save never adds a fifth (an older CV keeps the lines it already has).
    if (growsPastLimit(before.content, content)) throw new ApiError(400, "too_many_lines", "A role can show at most four lines.");
    const result = await tailor.saveTailoredContent(tailoredId, expectedVersion, content);
    if (!result) throw notFound();
    return saveResponse(c, result);
  });

  /**
   * The hard rules and the 2-page fit: settles the CV (four lines a role, Romanian letters) and returns, in order, what
   * may still be left out to fit two pages. The browser, which is where pages can be counted, tries the steps on its
   * own copy and asks again with `apply`: how many of them to leave out.
   */
  app.post("/tailored/:id/fit", async (c) => {
    const tailoredId = id(c);
    const body = FitBody.parse(await c.req.json().catch(() => ({})));
    const result = await fitTailored({ tailor: deps.tailorFor(c), jobs: deps.jobsFor(c) }, tailoredId, body);
    if (!result) throw notFound();
    return c.json(result);
  });

  /** Re-check: scores the copy as it stands now. Nothing else re-scores a copy edited by hand. */
  app.post("/tailored/:id/score", async (c) => {
    const tailor = deps.tailorFor(c);
    const cv = await tailor.readTailoredCv(id(c));
    if (!cv) throw notFound();
    const job = await deps.jobsFor(c).get(cv.jobId);
    if (!job) throw jobNotFound();
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    const score = await scoreTailored({ model: deps.modelFor(c), tailor }, { userId: c.get("user").id, cv, job: job.extracted });
    await tailor.saveScore(cv.jobId, "tailored", cv.id, score);
    return c.json(await jobScore(tailor, cv.jobId, cv.id));
  });

  app.patch("/tailored/:id", async (c) => {
    const tailoredId = id(c);
    const { template } = TemplateBody.parse(await c.req.json().catch(() => ({})));
    if (!(await deps.tailorFor(c).setTemplate(tailoredId, template))) throw notFound();
    return c.json({ template });
  });

  /**
   * The guided review's decision on one AI guess (GuideA). The copy is scored again at once (design 6.12): a guess the
   * person keeps counts from then on. A failed score keeps the decision, and the copy reads as edited since its score.
   * The answer says which (`scoreStale`), so the page knows whether the score it carries is fresh.
   */
  app.patch("/tailored/:id/review", async (c) => {
    const tailoredId = id(c);
    const body = ReviewItemBodySchema.parse(await c.req.json().catch(() => ({})));
    const tailor = deps.tailorFor(c);
    const cv = await reviewItem(tailor, tailoredId, body);
    if (!cv) throw notFound();
    try {
      const job = await deps.jobsFor(c).get(cv.jobId);
      if (!job?.extracted) return c.json({ ...cv, scoreStale: true });
      const score = await scoreTailored({ model: deps.modelFor(c), tailor }, { userId: c.get("user").id, cv, job: job.extracted });
      await tailor.saveScore(cv.jobId, "tailored", cv.id, score);
      return c.json({ ...cv, score, scoreStale: false });
    } catch {
      return c.json({ ...cv, scoreStale: true });
    }
  });

  app.post("/tailored/:id/retailor", async (c) => {
    const tailoredId = id(c);
    const { sections } = RetailorBodySchema.parse(await c.req.json().catch(() => ({})));
    const started = await startRetailor({ jobs: deps.jobsFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c) }, tailoredId, sections);
    if (!started) throw notFound();
    return c.json(started);
  });

  app.post("/tailored/:id/translate", async (c) => {
    const tailoredId = id(c);
    const { language } = TranslateBodySchema.parse(await c.req.json().catch(() => ({})));
    const result = await translateTailored({ model: deps.modelFor(c), tailor: deps.tailorFor(c), now: deps.now },
      { userId: c.get("user").id, id: tailoredId, language });
    if (!result) throw notFound();
    return c.json(result);
  });

  app.post("/tailored/:id/cover-letter", async (c) => {
    const tailoredId = id(c);
    const body = LetterBodySchema.parse(await c.req.json().catch(() => ({})));
    const result = await writeCoverLetter({ model: deps.modelFor(c), tailor: deps.tailorFor(c), jobs: deps.jobsFor(c), now: deps.now },
      { userId: c.get("user").id, id: tailoredId, ...body });
    if (!result) throw notFound();
    return c.json(result);
  });

  app.put("/tailored/:id/cover-letter", async (c) => {
    const tailoredId = id(c);
    const edit = LetterEditSchema.parse(await c.req.json().catch(() => ({})));
    const coverLetter = await editCoverLetter(deps.tailorFor(c), tailoredId, edit);
    if (!coverLetter) throw notFound();
    return c.json({ coverLetter });
  });

  return app;
}
