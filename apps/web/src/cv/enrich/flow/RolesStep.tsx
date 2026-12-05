import { useState } from "react";
import { findGraded, type CvContent, type Experience, type ShapeProposal } from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { useT } from "../../../i18n/t.ts";
import type { MessageKey } from "../../../i18n/en.ts";

type Props = {
  cv: CvContent;
  roleIds: readonly string[];
  /** Each role's checked proposals; null while they are on their way. */
  proposals: Record<string, ShapeProposal[] | null>;
  dispatch(action: CvAction): void;
  /** "Continuă": the proposals the person accepted, per role (roles with none are left out). */
  onContinue(accepted: Record<string, ShapeProposal[]>): void;
};

const ACCEPT: Record<ShapeProposal["kind"], MessageKey> = {
  merge: "flow.roles.merge", closest: "flow.roles.closest", split: "flow.roles.split", shorten: "flow.roles.shorten",
};

/**
 * Step 2, "Roluri": each role with the merges, splits and shortens the server checked; "Lasă așa" is the default, so
 * nothing changes unless the person picks it. A role with no end date that is not current asks "Lucrezi încă aici?".
 */
export function RolesStep({ cv, roleIds, proposals, dispatch, onContinue }: Props) {
  const t = useT();
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  // Roles that asked "Lucrezi încă aici?" when the screen opened keep their card after the answer, month field included.
  const [asked] = useState(() => new Set(roleIds.filter((id) => {
    const r = findGraded(cv, id)?.item;
    return !!r && !r.endDate && !r.current;
  })));
  const roles = roleIds.flatMap((id) => {
    const found = findGraded(cv, id);
    return found ? [{ role: found.item, list: found.kind === "role" ? ("experience" as const) : ("volunteering" as const) }] : [];
  });
  if (roleIds.some((id) => proposals[id] === null)) return <h2 className="fm-q" id="fm-step-title" aria-live="polite">{t("flow.roles.loading")}</h2>;

  const key = (roleId: string, p: ShapeProposal) => `${roleId}/${p.id}`;
  const open = (r: Experience) => asked.has(r.id);
  const shown = roles.filter(({ role }) => proposals[role.id]?.length || open(role));
  const anyProposal = roles.some(({ role }) => proposals[role.id]?.length);
  const toggle = (k: string, on: boolean) => setAccepted((s) => {
    const next = new Set(s);
    if (on) next.add(k);
    else next.delete(k);
    return next;
  });
  const send = () => onContinue(Object.fromEntries(roleIds.flatMap((id) => {
    const picked = (proposals[id] ?? []).filter((p) => accepted.has(key(id, p)));
    return picked.length ? [[id, picked]] : [];
  })));

  return (
    <>
      <h2 className="fm-q is-big" id="fm-step-title">
        {anyProposal ? t("flow.roles.title") : roles.length === 1 ? t("flow.roles.nothingOne") : t("flow.roles.nothing", { n: roles.length })}
      </h2>
      {anyProposal && <p className="fm-lead">{t("flow.roles.lead")}</p>}
      {shown.map(({ role, list }) => (
        <fieldset key={role.id} className="flow-role" aria-label={[role.title, role.company].filter(Boolean).join(", ")}>
          <legend>{[role.title, role.company].filter(Boolean).join(" · ")}</legend>
          {open(role) && <StillHere role={role} onCurrent={(current) => dispatch({ type: "setCurrent", list, itemId: role.id, current })}
            onEnd={(value) => dispatch({ type: "setItemField", list, itemId: role.id, field: "endDate", value })} />}
          {(proposals[role.id] ?? []).map((p) => {
            const on = accepted.has(key(role.id, p));
            const name = `${role.id}-${p.id}`;
            return (
              <div key={p.id} className="flow-proposal">
                <p className="flow-label">{t("flow.roles.now")}</p>
                <ul className="flow-old">
                  {p.lines.map((id) => <li key={id}>{role.bullets.find((b) => b.id === id)?.text}</li>)}
                </ul>
                <p className="flow-label">{t("flow.roles.proposed")}</p>
                <ul>
                  {p.newLines.map((text, i) => <li key={i} className="flow-new">{text}</li>)}
                </ul>
                {p.reason && <p className="fm-fine">{p.reason}</p>}
                <div className="flow-choice" role="radiogroup">
                  <label><input type="radio" name={name} checked={on} onChange={() => toggle(key(role.id, p), true)} /> {t(ACCEPT[p.kind])}</label>
                  <label><input type="radio" name={name} checked={!on} onChange={() => toggle(key(role.id, p), false)} /> {t("flow.roles.leave")}</label>
                </div>
                {!on && (p.kind === "merge" || p.kind === "closest") && <p className="fm-fine">{t("flow.roles.leftMerge")}</p>}
              </div>
            );
          })}
        </fieldset>
      ))}
      <div className="fm-foot">
        <button type="button" className="fm-btn" onClick={send}>{t("flow.continue")}</button>
      </div>
    </>
  );
}

/** "Lucrezi încă aici?": Da marks the role current; Nu asks for the month it ended. */
function StillHere({ role, onCurrent, onEnd }: { role: Experience; onCurrent(current: boolean): void; onEnd(value: string): void }) {
  const t = useT();
  const [ended, setEnded] = useState(false);
  const field = `flow-end-${role.id}`;
  return (
    <div className="flow-still">
      <p>{t("flow.roles.stillHere")}</p>
      <button type="button" className="fm-ghost" onClick={() => onCurrent(true)}>{t("flow.roles.yes")}</button>
      <button type="button" className="fm-ghost" onClick={() => setEnded(true)}>{t("flow.roles.no")}</button>
      {ended && (
        <>
          <label htmlFor={field}>{t("flow.roles.endedIn")}</label>
          <input id={field} type="month" defaultValue={role.endDate} onChange={(e) => e.target.value && onEnd(e.target.value)} />
        </>
      )}
    </div>
  );
}
