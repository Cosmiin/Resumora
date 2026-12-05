import { useEffect, useState } from "react";
import { t } from "../i18n/t.ts";

/** Where the work is: the file is read on the server, then each role is scored. */
export type WaitStage = "reading" | "scoring";

/** Each stage fills its share of the bar, slowing down as it goes, so the bar never stops and never runs ahead. */
const SPAN: Record<WaitStage, { from: number; to: number; ms: number }> = {
  reading: { from: 10, to: 75, ms: 20_000 },
  scoring: { from: 75, to: 98, ms: 8_000 },
};
const TICK_MS = 400;

/** How many roles are scored (or failed), out of those with something to score. */
export type ScoreProgress = { done: number; total: number };

/**
 * How far along the bar is, `elapsed` ms into a stage. While scoring with a count, each role done fills its part of the
 * share and `elapsed` counts from the last one done: the bar creeps toward the end of the role being scored, never past it.
 */
export function waitPercent(stage: WaitStage, elapsed: number, progress?: ScoreProgress): number {
  const { from, to, ms } = SPAN[stage];
  const creep = 1 - Math.exp(-elapsed / ms);
  if (stage !== "scoring" || !progress || progress.total <= 0) return Math.round(from + (to - from) * creep);
  const done = Math.min(progress.done, progress.total);
  const filled = done === progress.total ? done : done + creep;
  return Math.round(from + ((to - from) * filled) / progress.total);
}

/** The wait after a CV is uploaded: a bar with the percent, and the steps done, in progress and still to come. */
export function ImportWaiting({ stage, progress }: { stage: WaitStage; progress?: ScoreProgress }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  // The clock restarts with each stage and each role done. It is reset during render, so the frame where a role
  // finishes already counts from zero (an effect would reset it after paint, and the bar would jump ahead, then back).
  const key = `${stage}/${progress?.done ?? ""}`;
  const [since, setSince] = useState(() => ({ key, at: Date.now() }));
  if (since.key !== key) setSince({ key, at: Date.now() });
  const elapsed = since.key === key ? Math.max(0, now - since.at) : 0;
  const percent = waitPercent(stage, elapsed, progress);
  const current = stage === "reading" ? 1 : 2;
  // With more than one role, the scoring step says how many are done.
  const counted = stage === "scoring" && progress && progress.total > 1;
  const steps = (["upload", "read", "score"] as const).map((k) => ({
    key: k,
    label: k === "score" && counted ? t("import.wait.scoreCount", { done: Math.min(progress.done, progress.total), total: progress.total }) : t(`import.wait.${k}`),
    line: t(`import.wait.${k}Line`),
  }));

  return (
    <div className="import-wait" aria-busy="true">
      <h2 className="fm-q is-big">{t("import.reading")}</h2>
      <p className="fm-lead">{t("import.readingLine")}</p>
      <div className="import-wait-card">
        <div className="import-wait-top">
          <span>{t("import.wait.progress")}</span>
          <span className="import-wait-pct">{percent}%</span>
        </div>
        <div className="import-wait-bar" role="progressbar" aria-label={t("import.wait.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="import-wait-fill" style={{ width: `${percent}%` }} />
        </div>
        <ol className="import-wait-steps" aria-live="polite">
          {steps.map(({ key, label, line }, i) => {
            const state = i < current ? "done" : i === current ? "active" : "todo";
            return (
              <li key={key} className={`import-wait-step is-${state}`} aria-current={state === "active" ? "step" : undefined}>
                <span className="import-wait-mark" aria-hidden="true">{state === "done" ? "✓" : ""}</span>
                <span className="import-wait-text">
                  <span className="import-wait-label">{label}</span>
                  <span className="import-wait-line">{line}</span>
                </span>
                <span className="visually-hidden">{t(`import.wait.${state}`)}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
