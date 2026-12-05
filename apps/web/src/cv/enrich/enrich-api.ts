import { z } from "zod";
import {
  CheckChangesAnswerSchema,
  UseAnswersAnswerSchema,
  type UseAnswersAnswer,
  type UseAnswersBody,
  type CheckChangesAnswer,
  type CheckChangesBody,
  ToolsAnswerSchema,
  type ToolsAnswer,
  BrainDumpAnswerSchema,
  ItemLinesAnswerSchema,
  ProjectQuestionsAnswerSchema,
  ProjectWriteAnswerSchema,
  type ProjectQuestionsAnswer,
  type ProjectWriteAnswer,
  type ItemLinesAnswer,
  type ItemLinesBody,
  ImproveAnswerSchema,
  RewriteEventSchemas,
  AchievementsAnswerSchema,
  RoleFactsAnswerSchema,
  RoleResultSchema,
  type BrainDumpAnswer,
  type ImproveAnswer,
  type RewriteEvent,
  type AchievementsAnswer,
  type RoleFactsAnswer,
  type RoleResult,
  WholeRoleAnswerSchema,
  type WholeRoleAnswer,
  type WholeRoleBody,
  ShapeAnswerSchema,
  type ShapeAnswer,
  WriteRoleAnswerSchema,
  type WriteRoleAnswer,
  type WriteRoleBody,
} from "@resumora/shared";
import { ApiClientError, apiFetch, authedFetch, errorOf } from "../../lib/api.ts";
import { reportError } from "../../lib/report-error.ts";

const ScoresSchema = z.object({ items: z.array(RoleResultSchema) });

/** The scores the server already has for the saved CV. */
export async function getScores(): Promise<RoleResult[]> {
  return (await apiFetch("/v1/enrich/scores", { schema: ScoresSchema })).items;
}

/**
 * Scores one role of the saved CV. 409 `not_saved`: the role isn't saved yet, or its text has moved on.
 * fresh: ask the AI again with the notes in view (after "Tell us about…"), instead of the stored result.
 * more: every earlier question is answered; ask for more, each with options, for all that is still short of 100.
 */
export function scoreRole(roleId: string, fingerprint: string, fresh?: boolean, more?: boolean): Promise<RoleResult> {
  const json = { roleId, fingerprint, ...(fresh ? { fresh } : {}), ...(more ? { more } : {}) };
  return apiFetch("/v1/enrich/score", { method: "POST", json, schema: RoleResultSchema });
}

/**
 * Scores one role of an import that is read but not used yet, so its score and questions are there when it is used.
 * 409 `not_saved`: the import can't be read (not ready, or used in the meantime).
 */
export function scoreAhead(importId: string, roleId: string, fingerprint: string): Promise<RoleResult> {
  return apiFetch("/v1/enrich/score", { method: "POST", json: { roleId, fingerprint, importId }, schema: RoleResultSchema });
}

export function improveBullet(input: { roleId: string; bulletId: string; fingerprint: string }): Promise<ImproveAnswer> {
  return apiFetch("/v1/enrich/improve-bullet", { method: "POST", json: input, schema: ImproveAnswerSchema });
}

export function brainDump(input: { roleId: string; fingerprint: string; source?: "answers" }): Promise<BrainDumpAnswer> {
  return apiFetch("/v1/enrich/brain-dump", { method: "POST", json: input, schema: BrainDumpAnswerSchema });
}

export function roleFacts(roleId: string): Promise<RoleFactsAnswer> {
  return apiFetch("/v1/enrich/role-facts", { method: "POST", json: { roleId }, schema: RoleFactsAnswerSchema });
}

const VoiceSessionSchema = z.object({ clientSecret: z.string().min(1), expiresAt: z.string(), model: z.string() });
export type VoiceSession = z.infer<typeof VoiceSessionSchema>;

/**
 * A short-lived OpenAI key for one live voice answer. Never log or store `clientSecret`.
 * 429 `voice_limit`: today's voice answers are used up. 503 `ai_unavailable`: voice is down.
 */
export function createVoiceSession(): Promise<VoiceSession> {
  return apiFetch("/v1/enrich/voice-session", { method: "POST", schema: VoiceSessionSchema });
}

const BROKEN = { code: "stream_broken", message: "The stream stopped before it finished." };

/** One `event:` / `data:` frame, checked against the shared schemas. Anything else is null. */
function parseFrame(frame: string): RewriteEvent | null {
  let name = "";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue; // blank lines and ":" comments
    const field = line.slice(0, colon);
    const value = line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") name = value;
    else if (field === "data") data.push(value);
  }
  if (!Object.hasOwn(RewriteEventSchemas, name)) return null;
  const event = name as RewriteEvent["event"];
  let json: unknown;
  try {
    json = JSON.parse(data.join("\n"));
  } catch {
    return null;
  }
  const parsed = RewriteEventSchemas[event].safeParse(json);
  return parsed.success ? ({ event, data: parsed.data } as RewriteEvent) : null;
}

async function readRewrite(path: string, body: unknown, emit: (e: RewriteEvent) => void, signal: AbortSignal) {
  let res: Response;
  try {
    res = await authedFetch(path, { method: "POST", json: body, signal, headers: { accept: "text/event-stream" } });
  } catch (err) {
    const e = err instanceof ApiClientError ? err : new ApiClientError(0, "network", "Can't reach Resumora.");
    return emit({ event: "error", data: { code: e.code, message: e.message } });
  }
  if (!res.ok || !res.body) {
    const json: unknown = await res.json().catch(() => null);
    return emit({ event: "error", data: errorOf(res.status, json) });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
        const event = parseFrame(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (!event) continue; // an invalid event is skipped, not fatal
        emit(event);
        if (event.event === "done" || event.event === "error") return;
      }
    }
  } catch {
    return emit({ event: "error", data: BROKEN });
  }
  emit({ event: "error", data: BROKEN }); // ended without `done`
}

/**
 * Streams a rewrite (`/v1/enrich/rewrite-summary`) as the signed-in user.
 * Every event is checked against the shared schemas. A failure before the stream is an `error` event
 * with the server's code; a break after it is `error` with code `stream_broken`. Aborting is silent.
 */
export function streamRewrite(path: string, body: unknown, onEvent: (e: RewriteEvent) => void): AbortController {
  const controller = new AbortController();
  const { signal } = controller;
  const emit = (e: RewriteEvent) => {
    if (!signal.aborted) onEvent(e);
  };
  void readRewrite(path, body, emit, signal);
  return controller;
}

const SkillGroupSchema = z.enum(["technicalSkills", "professionalSkills"]);
const SkillsAnswerSchema = z.object({
  suggestions: z.array(z.object({
    name: z.string(),
    group: SkillGroupSchema,
    lines: z.array(z.object({ roleId: z.string(), text: z.string() })),
    picked: z.boolean(),
  })),
  sort: z.array(z.object({ skillId: z.string(), group: SkillGroupSchema })),
});
export type SkillsAnswer = z.infer<typeof SkillsAnswerSchema>;
/** A skill the roles show: the exact lines it rests on (each with its role), and picked when the person ticked it in the Tools step. */
export type SkillSuggestion = SkillsAnswer["suggestions"][number];

/**
 * Skills the saved roles show (deduced ones too, each with the lines it rests on) and the tools the person confirmed,
 * and a group for each skill still to sort.
 * 503 `ai_unavailable`: the AI is down. 502 `ai_bad_answer`: its answer couldn't be used.
 */
export function getSkillSuggestions(): Promise<SkillsAnswer> {
  return apiFetch("/v1/enrich/skills", { method: "POST", json: {}, schema: SkillsAnswerSchema });
}

/**
 * The short path's tools screen: the tools each role likely used.
 * importId: for an import that is read but not used yet, instead of the saved CV.
 */
export function suggestTools(importId?: string): Promise<ToolsAnswer> {
  return apiFetch("/v1/enrich/tools", { method: "POST", json: importId ? { importId } : {}, schema: ToolsAnswerSchema });
}

/** Key achievements suggestions (4A) from the saved CV's roles: up to 5, each naming its role. */
export function suggestAchievements(): Promise<AchievementsAnswer> {
  return apiFetch("/v1/enrich/achievements", { method: "POST", json: {}, schema: AchievementsAnswerSchema });
}

/** Suggested lines for one saved course, award, publication or interest (3B); none means skip the picks. */
export function itemLines(input: ItemLinesBody): Promise<ItemLinesAnswer> {
  return apiFetch("/v1/enrich/item-lines", { method: "POST", json: input, schema: ItemLinesAnswerSchema });
}

/** Up to 6 questions about one saved project, each with options to tick. */
export function projectQuestions(projectId: string): Promise<ProjectQuestionsAnswer> {
  return apiFetch("/v1/enrich/project-questions", { method: "POST", json: { projectId }, schema: ProjectQuestionsAnswerSchema });
}

/** One description sentence, at most two bullets and the extra tools for one saved project, from its own text and answers. */
export function projectWrite(projectId: string): Promise<ProjectWriteAnswer> {
  return apiFetch("/v1/enrich/project-write", { method: "POST", json: { projectId }, schema: ProjectWriteAnswerSchema });
}

/** Checks a role's change set before it is applied: what would lower the score is held, the new score predicted (score/9). */
export function checkChanges(body: CheckChangesBody): Promise<CheckChangesAnswer> {
  return apiFetch("/v1/enrich/check-changes", { method: "POST", json: body, schema: CheckChangesAnswerSchema });
}

/** Places the facts from this round's answers still missing from a role's page (score/9). Not `use…`: React would read it as a hook. */
export function placeAnswersOnCv(body: UseAnswersBody): Promise<UseAnswersAnswer> {
  return apiFetch("/v1/enrich/use-answers", { method: "POST", json: body, schema: UseAnswersAnswerSchema });
}

/**
 * The whole-role step, at the end of a role's questions: the role written as a whole (each fact once, three lines when
 * it can, four at most), scored before it is shown. `ok` brings the change set that replaces the prepared changes.
 */
export function orderRole(body: WholeRoleBody): Promise<WholeRoleAnswer> {
  return apiFetch("/v1/enrich/whole-role", { method: "POST", json: body, schema: WholeRoleAnswerSchema });
}

/**
 * Records a failed step of preparing changes (which step, which role, why), so the cause can be found later. Never
 * throws: a failed record changes nothing for the person. No status means the request never came back.
 */
export function reportFailure(step: string, roleId: string, err: unknown): void {
  const api = err instanceof ApiClientError ? err : undefined;
  const requestId = (api?.body as { error?: { requestId?: unknown } } | null)?.error?.requestId;
  void reportError({
    kind: "step", step, roleId,
    ...(api && api.status > 0 ? { status: api.status } : {}),
    ...(api ? { code: api.code } : {}),
    message: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    ...(typeof requestId === "string" ? { requestId } : {}),
  });
}

// Six-step enrichment (5 Dec 2026). 409 `not_saved`: the role isn't saved yet, or its text has moved on.

/** Step 2: merges, splits and shortens proposed for one role, already checked by the server. */
export function shapeRole(roleId: string, fingerprint: string): Promise<ShapeAnswer> {
  return apiFetch("/v1/enrich/shape", { method: "POST", json: { roleId, fingerprint }, schema: ShapeAnswerSchema });
}

/** Step 3: the role's marks, score and questions (score/16). fresh: ask the AI again instead of the stored result. */
export function analyzeRole(roleId: string, fingerprint: string, fresh?: boolean): Promise<RoleResult> {
  return apiFetch("/v1/enrich/analyze", { method: "POST", json: { roleId, fingerprint, ...(fresh ? { fresh } : {}) }, schema: RoleResultSchema });
}

/** Step 3 for a role of an import that is ready but not used yet, so its score is there when the import is used. */
export function analyzeAhead(importId: string, roleId: string, fingerprint: string): Promise<RoleResult> {
  return apiFetch("/v1/enrich/analyze", { method: "POST", json: { roleId, fingerprint, importId }, schema: RoleResultSchema });
}

/** Steps 5 and 6: the answers written into the role and checked. Nothing is saved: the person approves each line. */
export function writeRole(body: WriteRoleBody): Promise<WriteRoleAnswer> {
  return apiFetch("/v1/enrich/write-role", { method: "POST", json: body, schema: WriteRoleAnswerSchema });
}
