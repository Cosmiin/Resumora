import type { Job } from "@resumora/shared";

/** How long a page asks again by itself, every three seconds, about a new job: until its ad is read, then until its first score is in. */
export const FOLLOW_MS = 120_000;

export const isReading = (job: Pick<Job, "status">) => job.status === "queued" || job.status === "processing";

/** Added less than two minutes before that time. The first score is worked out after the ad is read, so it may still be on its way. */
export const isNewJob = (job: Pick<Job, "createdAt">, at = Date.now()) => at - Date.parse(job.createdAt) < FOLLOW_MS;
