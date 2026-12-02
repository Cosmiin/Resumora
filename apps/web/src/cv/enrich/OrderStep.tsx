import { useState } from "react";
import { findGraded, type Change, type CvContent, type RoleResult } from "@resumora/shared";
import { t } from "../../i18n/t.ts";
import { roleMeta } from "./EnrichPath.tsx";
import { NewLines, OldRoleSheet, OrderSummary, ScoreLine, orderLines } from "./RoleOrder.tsx";

/**
 * What a round of the path prepared for one role, shown before anything goes onto the CV.
 * whole: the whole-role step's change set, with why it reads better and what was left out. Otherwise the line changes
 * the check kept; linesOnly then says the step was tried and gave no role this time.
 * before: the role's score now. result: the score predicted with the changes on (none when the check could not run).
 */
export type ReviewItem = {
  roleId: string; changes: Change[]; whole: boolean; linesOnly: boolean;
  why: string; leftOut: string[]; before: number | null; result?: RoleResult;
};

type Props = {
  cv: CvContent;
  /** One per changed role, in the order the roles have on the CV. */
  items: readonly ReviewItem[];
  /** "Looks good": every role not in `declined` gets its changes. */
  onDone(declined: ReadonlySet<string>): void;
};

const flip = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

/** For a role whose lines changed one by one: how many were reworded and how many added, counted here. */
function LinesSummary({ changes, linesOnly }: { changes: readonly Change[]; linesOnly: boolean }) {
  const reworded = changes.filter((c) => c.kind === "bullet").length;
  const added = changes.filter((c) => c.kind === "new").length;
  const parts = [
    reworded > 0 ? t(reworded === 1 ? "enrich.path.order.reworded.one" : "enrich.path.order.reworded.many", { n: reworded }) : "",
    added > 0 ? t(added === 1 ? "enrich.path.order.added.one" : "enrich.path.order.added.many", { n: added }) : "",
  ].filter(Boolean);
  return (
    <>
      {linesOnly && <OrderSummary why="" old={[]} next={[]} leftOut={[]} linesOnly />}
      {parts.length > 0 && <p className="od-count">{parts.join(" · ")}</p>}
    </>
  );
}

/**
 * The end of a round, before the scores (owner, 2 Dec 2026): every role the round changed, one card each, with what
 * changed and why. Nothing is on the CV yet. A card can be opened to read the new role next to the old one, and a
 * role can stay as it was; one "Looks good" puts the rest on the CV.
 */
export function OrderStep({ cv, items, onDone }: Props) {
  const [declined, setDeclined] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [sent, setSent] = useState(false);
  return (
    <>
      <p className="fm-eyebrow">{t("enrich.path.step", { n: 3, total: 3 })}</p>
      <h2 className="rr-big" id="fm-step-title" tabIndex={-1}>{t("enrich.path.order.title")}</h2>
      <p className="rr-lead">{t("enrich.path.order.lead")}</p>
      <div className="ep-rows">
        {items.map((item) => {
          const role = findGraded(cv, item.roleId)?.item;
          if (!role) return null;
          const { old, next } = orderLines(role, item.changes);
          const out = declined.has(item.roleId);
          const shown = open.has(item.roleId) && !out;
          const titleId = `ep-order-${item.roleId}`;
          return (
            <section key={item.roleId} className={out ? "ep-row od-card is-out" : "ep-row od-card"} role="group" aria-labelledby={titleId}>
              <h3 className="ep-row-title" id={titleId}>{role.title || role.company}</h3>
              <p className="ep-row-meta">{roleMeta(role.title ? role : { ...role, company: "" }, cv.locale)}</p>
              {out ? <p className="od-left">{t("enrich.path.order.declined")}</p> : (
                <>
                  <ScoreLine before={item.before} after={item.result?.score ?? null} />
                  {item.whole
                    ? <OrderSummary why={item.why} old={old} next={next} leftOut={item.leftOut} />
                    : <LinesSummary changes={item.changes} linesOnly={item.linesOnly} />}
                  {shown && (
                    <div className="od-compare">
                      <section className="rr-sheet od-now" aria-label={t("enrich.path.order.newTitle")}>
                        <p className="od-was-title">{t("enrich.path.order.newTitle")}</p>
                        <NewLines old={old} next={next} locale={cv.locale} />
                      </section>
                      <OldRoleSheet old={old} locale={cv.locale} />
                    </div>
                  )}
                </>
              )}
              <div className="od-actions">
                {!out && (
                  <button type="button" className="ui-btn ui-btn--sm" aria-expanded={shown} onClick={() => setOpen((set) => flip(set, item.roleId))}>
                    {t(shown ? "enrich.path.order.hide" : "enrich.path.order.see")}
                  </button>
                )}
                <button type="button" className="ui-btn ui-btn--sm" disabled={sent} onClick={() => setDeclined((set) => flip(set, item.roleId))}>
                  {t(out ? "enrich.path.order.useNew" : "enrich.order.old")}
                </button>
              </div>
            </section>
          );
        })}
      </div>
      <div className="fm-foot">
        <button type="button" className="fm-btn" disabled={sent} onClick={() => {
          setSent(true);
          onDone(declined);
        }}>{t("enrich.run.approve.apply")}</button>
      </div>
    </>
  );
}
