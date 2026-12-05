import type { Experience } from "@resumora/shared";
import { useT } from "../../../i18n/t.ts";
import type { RoleAnalysis } from "./flow-state.ts";

type Props = {
  roles: readonly Experience[];
  analyses: Record<string, RoleAnalysis>;
  /** The AI service asked us to slow down: the wait is longer than usual. */
  busy: boolean;
};

/** Step 3's wait: every role is analysed at once, and each one is ticked as its analysis lands. */
export function AnalysisWait({ roles, analyses, busy }: Props) {
  const t = useT();
  return (
    <>
      <h2 className="fm-q" id="fm-step-title">{t("flow.analysis.title")}</h2>
      <ul className="flow-ticks" aria-live="polite">
        {roles.map((r) => {
          const state = analyses[r.id]?.state ?? "loading";
          return (
            <li key={r.id} className={`is-${state}`}>
              <span aria-hidden="true">{state === "ready" ? "✓" : state === "failed" ? "!" : "…"}</span>{" "}
              {[r.title, r.company].filter(Boolean).join(" · ")}
              <span className="visually-hidden"> {t(state === "ready" ? "flow.analysis.done" : state === "failed" ? "flow.analysis.failed" : "flow.analysis.waiting")}</span>
            </li>
          );
        })}
      </ul>
      {busy && <p className="fm-fine">{t("flow.busy")}</p>}
    </>
  );
}
