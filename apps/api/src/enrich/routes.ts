import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { ItemLinesBodySchema, ProjectQuestionsBodySchema, ProjectWriteBodySchema, RewriteEventSchemas, CheckChangesBodySchema, UseAnswersBodySchema, WholeRoleBodySchema, VOICE, type Locale, type RewriteEvent } from "@resumora/shared";
import { z } from "zod";
import type { AppEnv } from "../app.ts";
import type { ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import type { AuthUser } from "../env.ts";
import { ApiError } from "../errors.ts";
import { createVoiceSession, VoiceUnavailableError, type VoiceDeps } from "../ai/voice-session.ts";
import type { ImportRepo } from "../imports/repo.ts";
import { importAsCv } from "./import-source.ts";
import type { InsightsRepo } from "./repo.ts";
import { scoreRole } from "./score.ts";
import { improveBullet } from "./improve.ts";
import { brainDump } from "./brain-dump.ts";
import { roleFacts } from "./role-facts.ts";
import { itemLines } from "./item-lines.ts";
import { projectQuestions } from "./project-questions.ts";
import { projectWrite } from "./project-write.ts";
import { suggestAchievements } from "./achievements.ts";
import { suggestTools } from "./tools.ts";
import { suggestSkills } from "./skills.ts";
import { checkChanges } from "./check-changes.ts";
import { placeAnswers } from "./use-answers.ts";
import { wholeRole } from "./whole-role.ts";
import { streamModel } from "../ai/stream-model.ts";
import { checkSummary, rewriteEvents } from "./rewrite.ts";
import { rewriteSummarySystemPrompt, rewriteSummaryUserMessage } from "./rewrite-prompts.ts";
import { shapeRole } from "./v2/shape.ts";
import { analyzeRole } from "./v2/analyze.ts";
import { WriteRoleBodySchema, writeRole } from "./v2/write.ts";

const RoleBody = z.object({ roleId: z.string().min(1).max(64) });

const ScoreBody = z.object({ roleId: z.string().min(1).max(64), fingerprint: z.string().min(1).max(64) });
const ImproveBody = ScoreBody.extend({ bulletId: z.string().min(1).max(64) });
/**
 * fresh: ask the model again with the notes in view, instead of returning the stored result.
 * more: every earlier question is answered; the model is asked for more, each with options to pick.
 * importId: score a role of an import that is ready but not used yet, so its score is there when the import is used.
 * Any other field (such as an older client's `focus`) is dropped by the schema and has no effect.
 */
const ScoreRequestBody = ScoreBody.extend({ fresh: z.boolean().optional(), more: z.boolean().optional(), importId: z.uuid().optional() });
/** importId: read an import that is ready but not used yet instead of the saved CV, to prepare the path ahead. */
const AheadBody = z.object({ importId: z.uuid().optional() });
const BrainDumpBody = ScoreBody.extend({ source: z.enum(["ramble", "answers"]).default("ramble") });

/** Enrich bodies are tiny ({ roleId, fingerprint } or nothing), so anything bigger is refused before it is read. */
const MAX_BODY_BYTES = 16 * 1024;
/** /write-role carries the person's answers: up to 12 of up to 2,000 characters each. */
const WRITE_BODY_BYTES = 64 * 1024;
const limit = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(413, "content_too_large", "This request is too large.");
    },
  });
const smallBody = limit(MAX_BODY_BYTES);
const writeBody = limit(WRITE_BODY_BYTES);

export function enrichRoutes(deps: {
  cvRepo(user: AuthUser): CvRepo;
  insightsRepo(user: AuthUser): InsightsRepo;
  importRepo(user: AuthUser): ImportRepo;
  model(user: AuthUser): ModelDeps;
  /** Not set in tests that never use voice. */
  voice?(user: AuthUser): VoiceDeps;
}) {
  const app = new Hono<AppEnv>();
  app.use((c, next) => (c.req.path.endsWith("/write-role") ? writeBody(c, next) : smallBody(c, next)));

  app.get("/scores", async (c) => c.json({ items: await deps.insightsRepo(c.get("user")).list() }));

  app.post("/score", async (c) => {
    const body = ScoreRequestBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId and a fingerprint.");
    const user = c.get("user");
    const { importId, ...input } = body.data;
    const cv = importId ? importAsCv(deps.cvRepo(user), deps.importRepo(user), importId) : deps.cvRepo(user);
    const result = await scoreRole(
      { cv, insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
      { ...input, ahead: importId !== undefined },
    );
    return c.json(result);
  });

  app.post("/improve-bullet", async (c) => {
    const body = ImproveBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId, bulletId and a fingerprint.");
    const user = c.get("user");
    try {
      const result = await improveBullet(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      );
      return c.json(result);
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "improve bullet failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/brain-dump", async (c) => {
    const body = BrainDumpBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId and a fingerprint.");
    const user = c.get("user");
    try {
      return c.json(await brainDump(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "brain dump failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  // A role's change set, checked before it is applied: only changed lines graded, what would lower the score held,
  // the predicted result stored under the new fingerprint (score/9).
  app.post("/check-changes", async (c) => {
    const body = CheckChangesBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId, a fingerprint, the changes and hold.");
    const user = c.get("user");
    try {
      return c.json(await checkChanges(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "check changes failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  // After the rewrites: the facts from this round's answers still missing from the page, placed on it (score/9).
  app.post("/use-answers", async (c) => {
    const body = UseAnswersBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId, a fingerprint, the changes and the questions.");
    const user = c.get("user");
    try {
      return c.json(await placeAnswers(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "use answers failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  // At the end of a role's questions: the role read as a whole, as a change set with its explanation (score/14).
  app.post("/whole-role", async (c) => {
    const body = WholeRoleBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId, a fingerprint, the changes and the questions.");
    const user = c.get("user");
    try {
      return c.json(await wholeRole(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "whole role failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  // Six-step enrichment (5 Dec 2026), step 2: merges, splits and shortens proposed for one role, checked by the code.
  app.post("/shape", async (c) => {
    const body = ScoreBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId and a fingerprint.");
    const user = c.get("user");
    return c.json(await shapeRole({ cv: deps.cvRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") }, body.data));
  });

  // Step 3: the role's marks, score and questions (score/16), stored like a role score. fresh: ask the model again.
  // importId: a role of an import that is ready but not used yet, so its score is there when the import is used.
  app.post("/analyze", async (c) => {
    const body = ScoreBody.extend({ fresh: z.boolean().optional(), importId: z.uuid().optional() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId and a fingerprint.");
    const user = c.get("user");
    const { importId, ...input } = body.data;
    const cv = importId ? importAsCv(deps.cvRepo(user), deps.importRepo(user), importId) : deps.cvRepo(user);
    return c.json(await analyzeRole(
      { cv, insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
      input,
    ));
  });

  // Steps 5 and 6: the answers written into the role's lines and checked; nothing is saved until the person approves.
  app.post("/write-role", async (c) => {
    const body = WriteRoleBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId, a fingerprint and 1 to 12 answers.");
    const user = c.get("user");
    return c.json(await writeRole(
      { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
      body.data,
    ));
  });

  // The short path's tools screen: one call for the whole CV.
  app.post("/tools", async (c) => {
    const body = AheadBody.safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send nothing, or an importId.");
    const user = c.get("user");
    const { importId } = body.data;
    const cv = importId ? importAsCv(deps.cvRepo(user), deps.importRepo(user), importId) : deps.cvRepo(user);
    try {
      return c.json(await suggestTools({ cv, insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") }));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "tools failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/achievements", async (c) => {
    const user = c.get("user");
    try {
      return c.json(await suggestAchievements({ cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id }));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "achievements failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/item-lines", async (c) => {
    const body = ItemLinesBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a section, an itemId and some text.");
    const user = c.get("user");
    try {
      return c.json(await itemLines(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "item lines failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/project-questions", async (c) => {
    const body = ProjectQuestionsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a projectId.");
    const user = c.get("user");
    try {
      return c.json(await projectQuestions(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "project questions failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/project-write", async (c) => {
    const body = ProjectWriteBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a projectId.");
    const user = c.get("user");
    try {
      return c.json(await projectWrite(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "project write failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  app.post("/role-facts", async (c) => {
    const body = RoleBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new ApiError(400, "invalid_request", "Send a roleId.");
    const user = c.get("user");
    try {
      return c.json(await roleFacts(
        { cv: deps.cvRepo(user), insights: deps.insightsRepo(user), model: deps.model(user), userId: user.id, questionLanguage: c.get("interfaceLanguage") },
        body.data,
      ));
    } catch (err) {
      if (err instanceof ApiError && err.status >= 500) {
        console.error(JSON.stringify({ msg: "role facts failed", code: err.code, requestId: c.get("requestId") }));
      }
      throw err;
    }
  });

  /** Streams rewrite events. Everything that can still fail with plain JSON happens before this is called. */
  const sendEvents = (c: Context<AppEnv>, events: AsyncIterable<RewriteEvent>) =>
    streamSSE(c, async (stream) => {
      for await (const e of events) {
        if (stream.aborted) return;
        await stream.writeSSE({ event: e.event, data: JSON.stringify(RewriteEventSchemas[e.event].parse(e.data)) });
      }
    });

  app.post("/rewrite-summary", async (c) => {
    const user = c.get("user");
    const cv = deps.cvRepo(user);
    const { content } = await cv.get();
    await cv.snapshot("ai");
    const chunks = streamModel(deps.model(user), {
      userId: user.id,
      task: "enrich_rewrite_summary",
      system: rewriteSummarySystemPrompt(content.locale),
      user: rewriteSummaryUserMessage(content.basics.summary, content.experience),
      maxOutputTokens: 800,
      signal: c.req.raw.signal,
    });
    return sendEvents(c, rewriteEvents(chunks, (key, text) => checkSummary(content, key, text)));
  });

  app.post("/skills", async (c) => {
    const user = c.get("user");
    return c.json(await suggestSkills({ cv: deps.cvRepo(user), model: deps.model(user), userId: user.id }));
  });

  app.post("/voice-session", async (c) => {
    const user = c.get("user");
    if (!deps.voice) throw new ApiError(503, "ai_unavailable", "Voice answers aren't available right now.");
    const locale: Locale = (await deps.cvRepo(user).get()).content.locale;
    // Counts and records the session in one step; a failed OpenAI call below still uses it up.
    if (!(await deps.insightsRepo(user).reserveVoiceSession(VOICE.model, VOICE.perDay))) {
      throw new ApiError(429, "voice_limit", "You've used today's voice answers. You can still type or pick.");
    }
    try {
      return c.json(await createVoiceSession(deps.voice(user), { userId: user.id, locale }));
    } catch (e) {
      if (e instanceof VoiceUnavailableError) throw new ApiError(503, "ai_unavailable", "Voice answers aren't available right now. You can still type or pick.");
      throw e;
    }
  });

  return app;
}
