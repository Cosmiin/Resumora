import { z } from "zod";
import {
  MatchScoreSchema, SteeringSchema, TailorLanguageSchema, TailorQuestionSchema, TailorRunSchema, ToneSchema,
  type Answer, type MatchScore, type Steering, type TailorLanguage, type TailorQuestion, type TailorRun, type TailorSection, type Tone,
} from "@resumora/shared";
import type { Fallen } from "@resumora/shared";
import { apiFetch } from "../lib/api.ts";

const run = (id: string) => `/v1/tailor-runs/${encodeURIComponent(id)}`;

/** A role step names its role; other sections send none. */
const roleBody = (roleId?: string) => (roleId ? { roleId } : {});

/** `language`: the one picked from the bar's menu; without it the person's default decides. */
export function startTailoring(jobId: string, steering: Steering, language?: TailorLanguage): Promise<{ run: TailorRun; language: TailorLanguage; restarted?: true }> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/tailor`, {
    method: "POST", json: language ? { ...steering, language } : steering,
    // `restarted`: the job was tailored from a CV that has since been replaced, so it starts again from the current one.
    schema: z.object({ run: TailorRunSchema, tailoredCvId: z.string(), language: TailorLanguageSchema, restarted: z.literal(true).optional() }),
  });
}

export function getRun(id: string): Promise<TailorRun> {
  return apiFetch(run(id), { schema: TailorRunSchema });
}

export async function sendAnswers(id: string, answers: Answer[]): Promise<void> {
  await apiFetch(`${run(id)}/answers`, { method: "POST", json: { answers }, schema: z.object({ ok: z.literal(true) }) });
}

/** Score 1 (base) and the newest Score 2 (tailored) for the job; baseStale: Score 1 is to be worked out again (design 6.11). */
export function getScores(jobId: string): Promise<{ base: MatchScore | null; tailored: MatchScore | null; baseStale?: boolean }> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/score`, {
    schema: z.object({ base: MatchScoreSchema.nullable(), tailored: MatchScoreSchema.nullable(), baseStale: z.boolean().optional() }),
  });
}

/** One of the person's own bullets in each tone, for the tone cards; examples is null when the CV has no bullet. */
export function getToneExamples(jobId: string): Promise<{ bullet: string | null; examples: Record<Tone, string> | null }> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/tone-examples`, {
    method: "POST", json: {},
    schema: z.object({ bullet: z.string().nullable(), examples: z.record(ToneSchema, z.string()).nullable() }),
  });
}

/** New steering redoes every step with the stored answers, in a new run. */
export function changeSteering(id: string, steering: Steering): Promise<{ run: TailorRun }> {
  return apiFetch(`${run(id)}/steering`, { method: "POST", json: steering, schema: z.object({ run: TailorRunSchema }) });
}

/** The run's stored steering, to start the Tone and questions screens from it. */
export async function getSteering(id: string): Promise<Steering> {
  return (await apiFetch(`${run(id)}/steering`, { schema: z.object({ steering: SteeringSchema }) })).steering;
}

/**
 * Every question of the tailoring in one call: one per gap, with the roles whose lines hint at it. Asked once per run.
 * `supplement`: after the finish of a run whose match ended lower, the questions about exactly what fell (once too).
 */
export async function askGaps(id: string, supplement = false): Promise<TailorQuestion[]> {
  const body = await apiFetch(`${run(id)}/gap-questions`, { method: "POST", json: supplement ? { supplement: true } : {},
    schema: z.object({ questions: z.array(TailorQuestionSchema) }) });
  return body.questions;
}

const PrepareSchema = z.object({ translated: z.boolean(), flagged: z.number().int().min(0) });
const preparing = new Map<string, Promise<z.infer<typeof PrepareSchema>>>();
/**
 * Before a run's steps: a tailored CV in another language than the person's CV is translated whole (nothing happens
 * otherwise). One request per run: the flow asks early, while the questions are open, and the wait joins that same
 * request. A failed one is forgotten, so asking again tries again.
 */
export function prepareRun(id: string): Promise<z.infer<typeof PrepareSchema>> {
  let pending = preparing.get(id);
  if (!pending) {
    pending = apiFetch(`${run(id)}/prepare`, { method: "POST", json: {}, schema: PrepareSchema });
    preparing.set(id, pending);
    pending.catch(() => preparing.delete(id));
  }
  return pending;
}

const prepared = new Map<string, { key: string; request: Promise<void> }>();
/**
 * A job's questions, asked for ahead of a tailoring (the job's page does, while it is open): the server works the rows
 * out and keeps them, so the questions screen opens without a wait. One request per job and key: the key names what the
 * rows are for, and the server keeps one set a job, so another key asks again and takes the place of the one before.
 * A failed one is forgotten, so asking again tries again.
 */
export function prepareQuestions(jobId: string, key: string): Promise<void> {
  const last = prepared.get(jobId);
  if (last?.key === key) return last.request;
  const request = apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/questions`, { method: "POST", json: {}, schema: z.object({ ok: z.literal(true) }) })
    .then(() => undefined);
  const entry = { key, request };
  prepared.set(jobId, entry);
  // Only its own entry: a newer request for the job stays.
  request.catch(() => { if (prepared.get(jobId) === entry) prepared.delete(jobId); });
  return request;
}
/** The request made for the job's questions, if any: a tailoring waits for one that is still running. */
export function preparedQuestions(jobId: string): Promise<void> | undefined {
  return prepared.get(jobId)?.request;
}

/** Makes one step and writes it straight into the tailored CV: any step of the run, several at the same time. */
export function writeStep(id: string, section: TailorSection, roleId?: string): Promise<{ changed: number; removed: number }> {
  return apiFetch(`${run(id)}/steps/write`, {
    method: "POST", json: { section, ...roleBody(roleId) }, schema: z.object({ changed: z.number().int().min(0), removed: z.number().int().min(0) }),
  });
}

const FallenSchema = z.object({ ref: z.string(), kind: z.enum(["requirement", "keyword"]), text: z.string() });
/**
 * Ends a run whose steps were written with `writeStep`: the tailored CV is scored once.
 * `fell`: when the match ended lower than the Base CV's, what the tailored CV shows less of.
 */
export function finishRun(id: string): Promise<{ run: TailorRun; score: MatchScore; fell?: Fallen[] }> {
  return apiFetch(`${run(id)}/finish`, { method: "POST", json: {},
    schema: z.object({ run: TailorRunSchema, score: MatchScoreSchema, fell: z.array(FallenSchema).default([]) }) });
}
