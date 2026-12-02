import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/t.ts";

/** Where the work is: the file is read on the server, then each role is scored. */
export type WaitStage = "reading" | "scoring";

/** Each stage fills its share of the bar, slowing down as it goes, so the bar never stops and never runs ahead. */
const SPAN: Record<WaitStage, { from: number; to: number; ms: number }> = {
  reading: { from: 10, to: 75, ms: 20_000 },
  scoring: { from: 75, to: 98, ms: 8_000 },
};
const TICK_MS = 400;

/** How far along the bar is, `elapsed` ms into a stage. */
export function waitPercent(stage: WaitStage, elapsed: number): number {
  const { from, to, ms } = SPAN[stage];
  return Math.round(from + (to - from) * (1 - Math.exp(-elapsed / ms)));
}

/** The wait after a CV is uploaded: a bar with the percent, and the steps done, in progress and still to come. */
export function ImportWaiting({ stage }: { stage: WaitStage }) {
  const started = useRef(Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    started.current = Date.now();
    setNow(started.current);
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [stage]);
  const percent = waitPercent(stage, now - started.current);
  const current = stage === "reading" ? 1 : 2;
  const steps = (["upload", "read", "score"] as const).map((k) => ({ label: t(`import.wait.${k}`), line: t(`import.wait.${k}Line`) }));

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
          {steps.map(({ label, line }, i) => {
            const state = i < current ? "done" : i === current ? "active" : "todo";
            return (
              <li key={label} className={`import-wait-step is-${state}`} aria-current={state === "active" ? "step" : undefined}>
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
