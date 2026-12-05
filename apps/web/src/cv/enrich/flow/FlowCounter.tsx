import { useT } from "../../../i18n/t.ts";
import type { Counter } from "./flow-state.ts";

const STEPS = [
  { key: "import", label: "flow.step.import" },
  { key: "roles", label: "flow.step.roles" },
  { key: "improve", label: "flow.step.improve" },
  { key: "final", label: "flow.step.final" },
] as const;

/** "Import → Roluri → Îmbunătățire → Final" at the top of every screen, with "Rolul 1 din 2 · întrebări" under it. */
export function FlowCounter({ counter }: { counter: Counter }) {
  const t = useT();
  const at = STEPS.findIndex((s) => s.key === counter.step);
  const sub = counter.step === "improve" && counter.index && counter.total
    ? t(counter.phase === "approval" ? "flow.sub.approval" : "flow.sub.questions", { i: counter.index, n: counter.total })
    : null;
  return (
    <nav className="flow-counter" aria-label={t("flow.steps")}>
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.key} className={i < at ? "is-done" : i === at ? "is-now" : undefined} aria-current={i === at ? "step" : undefined}>
            {t(s.label)}
          </li>
        ))}
      </ol>
      {sub && <p className="flow-sub">{sub}</p>}
    </nav>
  );
}
