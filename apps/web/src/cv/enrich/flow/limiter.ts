import { ApiClientError } from "../../../lib/api-error.ts";

/** Requests at once while the enrichment works on every role (Claude's call; tune after the real run). */
export const PATH_PARALLEL = 6;

export type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

/** Runs tasks with at most `max` of them under way at once, in the order they were given. */
export function createLimiter(max: number): Limiter {
  let active = 0;
  const waiting: (() => void)[] = [];
  return <T>(task: () => Promise<T>) => new Promise<T>((resolve, reject) => {
    const run = () => {
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        active--;
        waiting.shift()?.();
      });
    };
    if (active < max) run();
    else waiting.push(run);
  });
}

/** The pause before a step the busy AI service could not answer is asked again: the server does the real waiting. */
export const BUSY_PAUSE_MS = 2000;

/**
 * A limiter whose tasks are asked again, after a pause, while the server answers 503 `ai_busy` (Claude asked it to slow
 * down): busy is not a failure. A task keeps its place among those under way while it waits. onBusy is told each time;
 * once going() is false (the round left the screen or a new one began), the busy answer stands.
 */
export function askAgainWhenBusy(limit: Limiter, opts: { onBusy(): void; going(): boolean; sleep?(ms: number): Promise<void> }): Limiter {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return <T>(task: () => Promise<T>) => limit(async () => {
    for (;;) {
      try {
        return await task();
      } catch (err) {
        if (!(err instanceof ApiClientError && err.code === "ai_busy") || !opts.going()) throw err;
        opts.onBusy();
        await sleep(BUSY_PAUSE_MS);
        // Gone during the pause: nobody is waiting for the answer any more.
        if (!opts.going()) throw err;
      }
    }
  });
}
