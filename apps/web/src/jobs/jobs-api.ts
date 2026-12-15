import { z } from "zod";
import {
  JobListPageSchema, JobSchema, JobScoreSchema,
  type Job, type JobExtraction, type JobListPage, type JobPatch, type JobScore,
} from "@resumora/shared";
import { ApiClientError, apiFetch, authedFetch, errorOf } from "../lib/api.ts";

const CreateJobResponseSchema = z.object({
  id: z.string(),
  existing: z.boolean().default(false),
});

export function listJobs(cursor?: string): Promise<JobListPage> {
  const query = cursor === undefined ? "" : `&cursor=${encodeURIComponent(cursor)}`;
  return apiFetch(`/v1/jobs?limit=50${query}`, { schema: JobListPageSchema });
}

/** The newest job the browser extension saved, or null when it hasn't saved one. */
export async function getLastExtensionJob(): Promise<JobListPage["items"][number] | null> {
  const page = await apiFetch("/v1/jobs?limit=1&source=extension", { schema: JobListPageSchema });
  return page.items[0] ?? null;
}

export function getJob(id: string): Promise<Job> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(id)}`, { schema: JobSchema });
}

export function createJob(url: string, pageText: string): Promise<{ id: string; existing: boolean }> {
  return apiFetch("/v1/jobs", {
    method: "POST", json: { url, pageText, source: "link" }, schema: CreateJobResponseSchema,
  });
}

/** The job's scores. `cvId` picks one of its tailored CVs; without it the API answers for the one saved last. */
export function getJobScore(id: string, cvId?: string): Promise<JobScore> {
  const query = cvId ? `?cv=${encodeURIComponent(cvId)}` : "";
  return apiFetch(`/v1/jobs/${encodeURIComponent(id)}/score${query}`, { schema: JobScoreSchema });
}

/** Score 1 as it stands: computed when the job has none or a stale one (design 6.11); a fresh one comes back as it is. */
export function scoreJob(id: string): Promise<JobScore> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(id)}/score`, { method: "POST", schema: JobScoreSchema });
}

/** Re-check: scores the tailored CV as it stands now and answers with the job's scores for that copy. */
export function recheckScore(cvId: string): Promise<JobScore> {
  return apiFetch(`/v1/tailored/${encodeURIComponent(cvId)}/score`, { method: "POST", schema: JobScoreSchema });
}

/**
 * The person's "Not similar" on a pair the score counted as alike (design 6.4): from then on the two count as
 * unrelated, at every job. Answers with the job's scores as the pair counts now (for the copy `cvId`), with no AI call.
 */
export function rejectSimilar(jobId: string, pair: { cvTerm: string; jobTerm: string }, cvId?: string): Promise<JobScore> {
  const query = cvId ? `?cv=${encodeURIComponent(cvId)}` : "";
  return apiFetch(`/v1/jobs/${encodeURIComponent(jobId)}/similar${query}`, { method: "POST", json: pair, schema: JobScoreSchema });
}

export function patchJob(
  id: string, version: number, extracted: JobExtraction,
  changes: Pick<JobPatch, "applicationStatus"> = {},
): Promise<Job> {
  return apiFetch(`/v1/jobs/${encodeURIComponent(id)}`, {
    method: "PATCH", json: { version, extracted, ...changes }, schema: JobSchema,
  });
}

export async function deleteJob(id: string): Promise<void> {
  const res = await authedFetch(`/v1/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (res.status === 204) return;
  const body: unknown = await res.json().catch(() => null);
  const { code, message } = errorOf(res.status, body);
  throw new ApiClientError(res.status, code, message, body);
}
