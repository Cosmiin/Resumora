import type { Experience } from "@resumora/shared";
import { useT } from "../../../i18n/t.ts";

export type FinalRole = {
  role: Experience;
  before: number | null;
  after: number | null;
  /** approved / skipped in this run; failed: its analysis could not be had; null: not asked in this run. */
  outcome: "approved" | "skipped" | "failed" | null;
};

type Props = {
  cvBefore: number | null;
  cvAfter: number | null;
  /** Every role of the run, in CV order. */
  roles: readonly FinalRole[];
  /** Older roles with questions not asked in this run, with what their questions could add. */
  older: readonly { role: Experience; gain: number }[];
  onPickOlder(roleId: string): void;
  /** "Reia întrebările": a role whose questions were all skipped. */
  onRetake(roleId: string): void;
  /** "Încearcă din nou": a role whose analysis failed. */
  onRetry(roleId: string): void;
  onClose(): void;
};

const name = (r: Experience) => [r.title, r.company].filter(Boolean).join(" · ");
const shown = (n: number | null) => (n === null ? "–" : String(n));

/** "Final": always shown, also when no role changed. The CV score before and after, each role's change, and the older roles. */
export function FinalStep({ cvBefore, cvAfter, roles, older, onPickOlder, onRetake, onRetry, onClose }: Props) {
  const t = useT();
  return (
    <>
      <h2 className="fm-q is-big" id="fm-step-title">{t("flow.final.title")}</h2>
      <p className="flow-cv-score">{t("flow.final.cv", { before: shown(cvBefore), after: shown(cvAfter) })}</p>
      <ul className="flow-final-roles">
        {roles.map(({ role, before, after, outcome }) => (
          <li key={role.id}>
            <b>{name(role)}</b>{" "}
            <span>{before === after ? t("flow.final.same", { n: shown(after) }) : t("flow.final.change", { before: shown(before), after: shown(after) })}</span>
            {outcome === "skipped" && <button type="button" className="fm-ghost" onClick={() => onRetake(role.id)}>{t("flow.final.retake")}</button>}
            {outcome === "failed" && <button type="button" className="fm-ghost" onClick={() => onRetry(role.id)}>{t("flow.retry")}</button>}
          </li>
        ))}
      </ul>
      {older.length > 0 && (
        <section className="flow-older" aria-label={t("flow.final.olderTitle")}>
          <h3>{t("flow.final.olderTitle")}</h3>
          <ul>
            {older.map(({ role, gain }) => (
              <li key={role.id}>
                <b>{name(role)}</b> <span className="flow-gain">{t("flow.final.possible", { n: gain })}</span>{" "}
                <button type="button" className="fm-ghost" onClick={() => onPickOlder(role.id)}>{t("flow.final.pick")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="fm-foot">
        <button type="button" className="fm-btn" onClick={onClose}>{t("flow.final.done")}</button>
      </div>
    </>
  );
}
