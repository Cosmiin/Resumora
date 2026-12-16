import { Hono, type Context } from "hono";
import { z } from "zod";
import { AnswerSchema, stepOf, SteeringSchema, TailorLanguageSchema, TailorSectionSchema } from "@resumora/shared";
import type { Preferences } from "@resumora/shared";
import type { ModelDeps } from "../ai/call-model.ts";
import type { AppEnv } from "../app.ts";
import type { CvRepo } from "../cv/repo.ts";
import { ApiError, type LogFn } from "../errors.ts";
import type { JobRepo } from "../jobs/repo.ts";
import { AcceptBodySchema, acceptSection } from "./accept.ts";
import { runLayoutPass } from "./layout-pass.ts";
import { askAcross, askGaps, askQuestions, prepareQuestions, saveAnswers } from "./questions.ts";
import { finishedRole, RedoBodySchema, redoRole } from "./redo.ts";
import type { TailorRepo } from "./repo.ts";
import { restartWithSteering } from "./retailor.ts";
import { runSectionPass } from "./section-pass.ts";
import { ensureSameBaseCv } from "./base-changed.ts";
import { freshBaseScore } from "./base-score.ts";
import { jobNotFound, startTailoring, tailorLanguages } from "./start.ts";
import { toneExamples } from "./tone-examples.ts";
import { fallenLabels, finishRun, writeStep } from "./write-step.ts";
import { prepareRun } from "./prepare.ts";

/** The answers one request may carry: the questions screen sends its new rows and every row already known at once. */
export const MAX_ANSWERS = 120;
const AnswersBodySchema = z.object({ answers: z.array(AnswerSchema).min(1).max(MAX_ANSWERS) });
const isUuid = (id: string) => z.uuid().safeParse(id).success;
/** Experience steps name the role they are about. */
const RoleBodySchema = z.object({ roleId: z.string().optional() });
const roleBody = async (c: Context<AppEnv>) => RoleBodySchema.parse(await c.req.json().catch(() => ({}))).roleId;
const WriteBodySchema = z.object({ section: TailorSectionSchema, roleId: z.string().optional() });

/** Mounted at /v1: POST /jobs/:id/tailor, GET /tailor-runs/:id, and the run's questions and answers. */
export function tailorRoutes(deps: {
  jobsFor(c: Context<AppEnv>): JobRepo;
  cvFor(c: Context<AppEnv>): CvRepo;
  tailorFor(c: Context<AppEnv>): TailorRepo;
  modelFor(c: Context<AppEnv>): ModelDeps;
  /** The person's saved defaults; without it a new tailored CV starts from the built-in ones. */
  preferencesFor?(c: Context<AppEnv>): Promise<Preferences>;
  now(): Date;
  log?: LogFn;
}) {
  const app = new Hono<AppEnv>();

  app.post("/jobs/:id/tailor", async (c) => {
    const id = c.req.param("id");
    // The full steering (round 2); the old { tone, instruction } body is a subset of it.
    // `language`: the one picked on the language step; without it the person's default decides.
    const { instruction, language, ...steering } = SteeringSchema.extend({ language: TailorLanguageSchema.optional() })
      .parse(await c.req.json().catch(() => ({})));
    if (!isUuid(id)) throw jobNotFound();
    const tailor = deps.tailorFor(c);
    /** Score 1 for the current Base CV, for a job tailored from a Base CV that was replaced since; tailoring goes on without it. */
    const rescoreBase = async () => {
      try {
        const extracted = (await deps.jobsFor(c).get(id))?.extracted;
        if (!extracted) return null;
        return await freshBaseScore({ model: deps.modelFor(c), tailor, cv: deps.cvFor(c) }, { userId: c.get("user").id, jobId: id, job: extracted });
      } catch (cause) {
        deps.log?.({ msg: "base rescore failed", jobId: id, error: cause instanceof Error ? cause.message : String(cause) });
        return null;
      }
    };
    const result = await startTailoring(
      { jobs: deps.jobsFor(c), cv: deps.cvFor(c), tailor, now: deps.now, preferences: deps.preferencesFor && (() => deps.preferencesFor!(c)), rescoreBase },
      id, { ...steering, ...(instruction?.trim() ? { instruction: instruction.trim() } : {}) }, language,
    );
    return c.json(result);
  });

  /** The language step: the CV's language, the ad's, and the one tailoring would start in. */
  app.get("/jobs/:id/tailor-language", async (c) => {
    const id = c.req.param("id");
    if (!isUuid(id)) throw jobNotFound();
    return c.json(await tailorLanguages(
      { jobs: deps.jobsFor(c), cv: deps.cvFor(c), preferences: deps.preferencesFor && (() => deps.preferencesFor!(c)) }, id));
  });

  /** The steering screen's tone cards: one of the person's bullets in each tone (cached on the job). */
  app.post("/jobs/:id/tone-examples", async (c) => {
    const id = c.req.param("id");
    const job = isUuid(id) ? await deps.jobsFor(c).get(id) : null;
    if (!job) throw jobNotFound();
    return c.json(await toneExamples({ model: deps.modelFor(c), tailor: deps.tailorFor(c) },
      { userId: c.get("user").id, jobId: id, cv: (await deps.cvFor(c).get()).content }));
  });

  /**
   * The job page asks this ahead of a tailoring: the job's rows are worked out and kept, so the questions screen opens
   * at once. Written in the app's language, else the CV's. Safe to ask twice: rows that still stand are not built again.
   */
  app.post("/jobs/:id/questions", async (c) => {
    const id = c.req.param("id");
    const job = isUuid(id) ? await deps.jobsFor(c).get(id) : null;
    if (!job) throw jobNotFound();
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    const tailor = deps.tailorFor(c);
    const base = await freshBaseScore({ model: deps.modelFor(c), tailor, cv: deps.cvFor(c) }, { userId: c.get("user").id, jobId: id, job: job.extracted });
    const cv = (await deps.cvFor(c).get()).content;
    await prepareQuestions({ model: deps.modelFor(c), tailor }, {
      userId: c.get("user").id, jobId: id, job: job.extracted, cv, base, language: c.get("interfaceLanguage") ?? cv.locale, adText: job.rawText,
    });
    return c.json({ ok: true });
  });

  /** The run with its job; a missing run or a deleted job is 404 job_not_found. */
  async function runWithJob(c: Context<AppEnv>) {
    const id = c.req.param("id") ?? "";
    const run = isUuid(id) ? await deps.tailorFor(c).getRun(id) : null;
    // A deleted job takes its runs with it; check the job too so both stores agree.
    const job = run ? await deps.jobsFor(c).get(run.jobId) : null;
    if (!run || !job) throw jobNotFound();
    return { run, job };
  }
  /** A run's step: also 409 base_cv_changed when its tailored CV came from a Base CV that was replaced since. */
  async function stepRun(c: Context<AppEnv>) {
    const found = await runWithJob(c);
    await ensureSameBaseCv({ tailor: deps.tailorFor(c) }, found.run, (await deps.cvFor(c).get()).content);
    return found;
  }

  app.get("/tailor-runs/:id", async (c) => c.json((await runWithJob(c)).run));

  app.post("/tailor-runs/:id/sections/:section/questions", async (c) => {
    const section = TailorSectionSchema.parse(c.req.param("section"));
    const roleId = await roleBody(c);
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    const questions = await askQuestions({ model: deps.modelFor(c), tailor: deps.tailorFor(c) }, {
      userId: c.get("user").id, run, job: job.extracted, cv: (await deps.cvFor(c).get()).content, section, roleId,
      questionLanguage: c.get("interfaceLanguage"),
    });
    return c.json({ questions });
  });

  // Asked once for every role, before the first role's own questions.
  app.post("/tailor-runs/:id/across-questions", async (c) => {
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    const questions = await askAcross({ model: deps.modelFor(c), tailor: deps.tailorFor(c) }, {
      userId: c.get("user").id, run, job: job.extracted, cv: (await deps.cvFor(c).get()).content, questionLanguage: c.get("interfaceLanguage"),
    });
    return c.json({ questions });
  });

  // Every gap asked on one screen, before anything is written: one question each, with the roles it may fit.
  // With `supplement`: asked after the finish, only about what the tailored CV shows less of than the Base CV did.
  app.post("/tailor-runs/:id/gap-questions", async (c) => {
    const { supplement } = z.object({ supplement: z.boolean().optional() }).parse(await c.req.json().catch(() => ({})));
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    // The gaps come from the Base score: one read under the old rule or on another Base CV is worked out again first,
    // so the questions and the match after tailoring count by one rule (design 6.11).
    await freshBaseScore({ model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c) },
      { userId: c.get("user").id, jobId: run.jobId, job: job.extracted });
    const questions = await askGaps({ model: deps.modelFor(c), tailor: deps.tailorFor(c) }, {
      userId: c.get("user").id, run, job: job.extracted, cv: (await deps.cvFor(c).get()).content, questionLanguage: c.get("interfaceLanguage"),
      adText: job.rawText, ...(supplement ? { supplement: await fallenLabels(deps.tailorFor(c), run) } : {}),
    });
    return c.json({ questions });
  });

  app.post("/tailor-runs/:id/sections/:section/run", async (c) => {
    const section = TailorSectionSchema.parse(c.req.param("section"));
    const roleId = await roleBody(c);
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    if (section === "layout") {
      return c.json(await runLayoutPass({ model: deps.modelFor(c), tailor: deps.tailorFor(c) }, { userId: c.get("user").id, run, job: job.extracted }));
    }
    return c.json(await runSectionPass({ model: deps.modelFor(c), tailor: deps.tailorFor(c), log: deps.log }, {
      userId: c.get("user").id, run, job: job.extracted, cv: (await deps.cvFor(c).get()).content, section, roleId,
    }));
  });

  app.post("/tailor-runs/:id/sections/:section/accept", async (c) => {
    const section = TailorSectionSchema.parse(c.req.param("section"));
    const body = AcceptBodySchema.parse(await c.req.json().catch(() => ({})));
    const { run, job } = await stepRun(c);
    return c.json(await acceptSection(
      { model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c), jobs: deps.jobsFor(c), now: deps.now },
      { userId: c.get("user").id, run, job, section, body },
    ));
  });

  /** Before the steps: a copy in another language than the Base CV gets the whole CV in its language. Safe to ask twice. */
  app.post("/tailor-runs/:id/prepare", async (c) => {
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    return c.json(await prepareRun({ model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c) }, { userId: c.get("user").id, run, job: job.extracted }));
  });

  /** One step made and written straight into the tailored CV: any step of the run, in any order, several at once. */
  app.post("/tailor-runs/:id/steps/write", async (c) => {
    const { section, roleId } = WriteBodySchema.parse(await c.req.json().catch(() => ({})));
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    return c.json(await writeStep({ model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c), now: deps.now, log: deps.log }, {
      userId: c.get("user").id, run, job: job.extracted, cv: (await deps.cvFor(c).get()).content, section, roleId,
    }));
  });

  /** Ends a run whose steps were written with the route above: one score for the whole CV. */
  app.post("/tailor-runs/:id/finish", async (c) => {
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    return c.json(await finishRun({ model: deps.modelFor(c), tailor: deps.tailorFor(c) }, { userId: c.get("user").id, run, job: job.extracted }));
  });

  /** Going back (BackA): new answers for a finished role, and its proposals made again for review. */
  app.post("/tailor-runs/:id/roles/:roleId/redo", async (c) => {
    const { answers } = RedoBodySchema.parse(await c.req.json().catch(() => ({})));
    const { run, job } = await stepRun(c);
    if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
    return c.json(await redoRole({ model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c), now: deps.now, log: deps.log }, {
      userId: c.get("user").id, run, job: job.extracted, roleId: c.req.param("roleId"), answers,
    }));
  });

  /** Accepts a redone role; the run stays on its current step. */
  app.post("/tailor-runs/:id/roles/:roleId/accept", async (c) => {
    const body = AcceptBodySchema.parse(await c.req.json().catch(() => ({})));
    const { run, job } = await stepRun(c);
    const roleId = finishedRole(run, c.req.param("roleId"));
    return c.json(await acceptSection(
      { model: deps.modelFor(c), tailor: deps.tailorFor(c), cv: deps.cvFor(c), jobs: deps.jobsFor(c), now: deps.now },
      { userId: c.get("user").id, run, job, section: stepOf((await deps.cvFor(c).get()).content, roleId) ?? "experience", body: { ...body, roleId }, redo: true },
    ));
  });

  /** The stored steering, so the Tone and questions screens start from it when changed. */
  app.get("/tailor-runs/:id/steering", async (c) => {
    const { run } = await runWithJob(c);
    const stored = run.tailoredCvId ? await deps.tailorFor(c).getSteering(run.tailoredCvId) : null;
    if (!stored) throw jobNotFound();
    return c.json({ steering: stored.steering });
  });

  /** Changing the steering redoes every step with the stored answers. */
  app.post("/tailor-runs/:id/steering", async (c) => {
    const { instruction, ...steering } = SteeringSchema.parse(await c.req.json().catch(() => ({})));
    const { run } = await runWithJob(c);
    return c.json(await restartWithSteering({ tailor: deps.tailorFor(c), cv: deps.cvFor(c) }, run,
      { ...steering, ...(instruction?.trim() ? { instruction: instruction.trim() } : {}) }));
  });

  app.post("/tailor-runs/:id/answers", async (c) => {
    const { answers } = AnswersBodySchema.parse(await c.req.json().catch(() => ({})));
    const { run } = await stepRun(c);
    await saveAnswers({ cv: deps.cvFor(c), tailor: deps.tailorFor(c), now: deps.now }, run, answers);
    return c.json({ ok: true });
  });

  return app;
}
