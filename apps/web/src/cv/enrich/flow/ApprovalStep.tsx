import { useState } from "react";
import type { Experience, QuestionV2, WriteAnswer, WriteRoleAnswer } from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { useT } from "../../../i18n/t.ts";
import { answersOf, approvalActions, changedWords, finalText, type LineChoice } from "./approval.ts";

type Props = {
  role: Experience;
  draft: WriteRoleAnswer;
  /** The answers sent to the writer, in order. */
  sent: readonly WriteAnswer[];
  questions: readonly QuestionV2[];
  /** The approval is being saved and scored. */
  saving: boolean;
  onApprove(actions: CvAction[]): void;
};

/**
 * Step 6, one role, shown as it will read on the CV (layout C, 6 Dec 2026): unchanged lines as they are, each changed
 * line marked "Schimbat" with its new text, what it was before and the answer it came from;
 * "Păstrează schimbarea" (the default), "Anulează schimbarea" or "Editează". A kept line says why and can take the answer by hand; an unclear
 * line shows its reason; an unsupported line shows both versions and waits for a pick (P17); a lower score shows both
 * versions of the role and waits for a pick. Nothing is saved before "Aprob tot rolul".
 */
export function ApprovalStep({ role, draft, sent, questions, saving, onApprove }: Props) {
  const t = useT();
  const [choices, setChoices] = useState<Record<string, LineChoice>>(() =>
    Object.fromEntries(draft.lines.filter((l) => l.kept).map((l) => [l.id, { mode: "edit", text: l.text }])));
  const [okUnclear, setOkUnclear] = useState<ReadonlySet<string>>(new Set());
  const [roleChoice, setRoleChoice] = useState<"new" | "old" | null>(draft.drop ? null : "new");
  const choose = (id: string, c: LineChoice) => setChoices((m) => ({ ...m, [id]: c }));
  const unsupported = new Map(draft.flaggedSupport.map((f) => [f.id, f]));
  const unclear = new Map(draft.flaggedUnclear.map((f) => [f.id, f]));
  const oldOf = (id: string) => role.bullets.find((b) => b.id === id)?.text;
  const waiting = roleChoice === null || [...unsupported.keys()].some((id) => !choices[id])
    || Object.values(choices).some((c) => c.mode === "edit" && !(c.text ?? "").trim());
  const approve = () => onApprove(approvalActions({ role, draft, sent, questions, choices, keepOld: roleChoice === "old" }));

  return (
    <>
      <h2 className="fm-q" id="fm-step-title">{[role.title, role.company].filter(Boolean).join(" · ")}</h2>
      <p className="fm-lead">{t("flow.a.lead")}</p>
      {draft.explanation && <p className="fm-fine">{draft.explanation}</p>}
      {draft.drop && (
        <div className="flow-drop" role="group" aria-label={t("flow.a.dropTitle")}>
          <p className="fm-note">{t("flow.a.drop", { before: draft.scoreBefore ?? 0, after: draft.scoreAfter ?? 0 })}</p>
          <button type="button" className={roleChoice === "new" ? "fm-btn" : "fm-ghost"} aria-pressed={roleChoice === "new"} onClick={() => setRoleChoice("new")}>{t("flow.a.roleNew")}</button>
          <button type="button" className={roleChoice === "old" ? "fm-btn" : "fm-ghost"} aria-pressed={roleChoice === "old"} onClick={() => setRoleChoice("old")}>{t("flow.a.roleOld")}</button>
        </div>
      )}
      <ul className="flow-lines">
        {draft.lines.map((line, i) => {
          const old = line.before ?? oldOf(line.id);
          const choice = choices[line.id];
          const support = unsupported.get(line.id);
          const unclearWhy = unclear.get(line.id);
          const from = answersOf(line.usedAnswers, sent);
          const changed = line.before !== undefined || old === undefined;
          const label = t("flow.a.line", { n: i + 1 });
          if (!changed && !line.kept) return <li key={line.id} className="flow-line is-same">{line.text}</li>;
          return (
            <li key={line.id} className="flow-line" aria-label={label}>
              {line.kept ? (
                <>
                  <p>{line.text}</p>
                  <p className="fm-note">„{line.kept}”</p>
                  {sent.filter((a) => a.lineId === line.id && a.text.trim()).map((a) => <p key={a.questionId + a.criterion} className="flow-from">{t("flow.a.yourAnswer", { text: a.text })}</p>)}
                </>
              ) : support ? (
                <>
                  <p className="flow-old">{support.old}</p>
                  <p className="flow-new">{support.new}</p>
                  <p className="fm-note">{t("flow.a.unsupported", { why: support.why })}</p>
                  <button type="button" className={choice?.mode === "new" ? "fm-btn" : "fm-ghost"} aria-pressed={choice?.mode === "new"} onClick={() => choose(line.id, { mode: "new" })}>{t("flow.a.useNew")}</button>
                  <button type="button" className={choice?.mode === "old" ? "fm-btn" : "fm-ghost"} aria-pressed={choice?.mode === "old"} onClick={() => choose(line.id, { mode: "old" })}>{t("flow.a.keepOldLine")}</button>
                </>
              ) : (
                <>
                  <span className="flow-badge">{t(old === undefined ? "flow.a.newLine" : choice?.mode === "old" ? "flow.a.undone" : "flow.a.changed")}</span>
                  <p className="flow-new">
                    {choice?.mode === "old" ? old : old === undefined ? line.text : changedWords(old, line.text).map((s, k) => (s.added ? <mark key={k}>{s.text}</mark> : <span key={k}>{s.text}</span>))}
                  </p>
                  {old !== undefined && choice?.mode !== "old" && <p className="flow-old">{t("flow.a.was", { text: old })}</p>}
                  {from.map((a) => <p key={a.questionId + a.criterion} className="flow-from">{t("flow.a.fromAnswer", { text: a.text })}</p>)}
                  {unclearWhy && !okUnclear.has(line.id) && (
                    <p className="fm-note">{t("flow.a.unclear", { why: unclearWhy.why })}{" "}
                      <button type="button" className="fm-ghost" onClick={() => setOkUnclear((s) => new Set(s).add(line.id))}>{t("flow.a.fine")}</button>
                    </p>
                  )}
                </>
              )}
              {choice?.mode === "edit" ? (
                <textarea aria-label={t("flow.a.editLabel", { n: i + 1 })} value={choice.text ?? finalText(line, undefined, old)}
                  onChange={(e) => choose(line.id, { mode: "edit", text: e.target.value })} />
              ) : null}
              {!support && !line.kept && (
                <div className="flow-choice">
                  {old !== undefined && (
                    <>
                      <button type="button" className="flow-choice-btn" aria-pressed={!choice || choice.mode === "new"} onClick={() => choose(line.id, { mode: "new" })}>{t("flow.a.keepChange")}</button>
                      <button type="button" className="flow-choice-btn" aria-pressed={choice?.mode === "old"} onClick={() => choose(line.id, { mode: "old" })}>{t("flow.a.undo")}</button>
                    </>
                  )}
                  <button type="button" className="flow-choice-btn" aria-pressed={choice?.mode === "edit"} onClick={() => choose(line.id, { mode: "edit", text: line.text })}>{t("flow.a.edit")}</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {saving && <p className="fm-fine" aria-live="polite">{t("flow.a.saving")}</p>}
      <div className="fm-foot">
        <button type="button" className="fm-btn" disabled={saving || waiting} onClick={approve}>{t("flow.a.approve")}</button>
      </div>
    </>
  );
}
