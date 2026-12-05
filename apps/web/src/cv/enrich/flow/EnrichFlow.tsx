import { useEffect, useMemo, useRef, useState } from "react";
import { findGraded, gradedItems, type CvContent, type Experience, type RoleResult } from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { useT } from "../../../i18n/t.ts";
import { FocusBar } from "../FocusBar.tsx";
import { averageScore, strengthWeights } from "../EnrichPath.tsx";
import type { RoleScoreState } from "../useRoleScores.ts";
import { AnalysisWait } from "./AnalysisWait.tsx";
import { ApprovalStep } from "./ApprovalStep.tsx";
import { FinalStep, type FinalRole } from "./FinalStep.tsx";
import { FlowCounter } from "./FlowCounter.tsx";
import { QuestionsStep } from "./QuestionsStep.tsx";
import { RolesStep } from "./RolesStep.tsx";
import { counter, olderRoles } from "./flow-state.ts";
import { useEnrichFlow } from "./useEnrichFlow.ts";

type Props = {
  cv: CvContent;
  dispatch(action: CvAction): void;
  waitForSave(): Promise<void>;
  /** The roles of the run, in CV order: every role of the CV, or the one role opened from the editor. */
  roleIds: readonly string[];
  /** The editor's role scores: the CV score before the run counts the roles outside it too. */
  scores: ReadonlyMap<string, RoleScoreState>;
  /** A role's new analysis, so the editor shows the same number. */
  onScore(result: RoleResult): void;
  onClose(): void;
};

/**
 * The six-step enrichment (5 Dec 2026) on screen: Roluri → analysis → per role questions and approval → Final, with
 * the counter "Import → Roluri → Îmbunătățire → Final" at the top. Opens for the whole CV and for one role.
 */
export function EnrichFlow({ cv, dispatch, waitForSave, roleIds: opened, scores, onScore, onClose }: Props) {
  const t = useT();
  // The run's roles are the ones there when it opened.
  const [roleIds] = useState(opened);
  const flow = useEnrichFlow({ cv, dispatch, waitForSave, roleIds });
  const { state } = flow;
  const [saving, setSaving] = useState(false);
  const roleOf = (id: string): Experience | undefined => findGraded(cv, id)?.item;

  // Each analysis that lands is handed to the editor's scores once.
  const told = useRef(new Set<RoleResult>());
  useEffect(() => {
    for (const a of Object.values(state.analyses)) {
      if (a.state !== "ready" || told.current.has(a.result)) continue;
      told.current.add(a.result);
      onScore(a.result);
    }
  }, [state.analyses, onScore]);

  const cvScores = useMemo(() => {
    const weights = strengthWeights(cv);
    const now = (id: string) => scores.get(id)?.result?.score ?? null;
    const items = gradedItems(cv).map(({ item }) => item.id);
    const before = new Map(items.map((id) => [id, id in state.before ? state.before[id]! : now(id)]));
    const after = new Map(items.map((id) => {
      const a = state.analyses[id];
      return [id, a?.state === "ready" ? a.result.score : before.get(id) ?? null];
    }));
    return { before: averageScore(before, weights), after: averageScore(after, weights) };
  }, [cv, scores, state.before, state.analyses]);

  const { stage } = state;
  let body: React.ReactNode;
  if (stage.kind === "roles") {
    body = <RolesStep cv={cv} roleIds={roleIds} proposals={state.proposals} dispatch={dispatch} onContinue={(accepted) => void flow.accept(accepted)} />;
  } else if (stage.kind === "analysis") {
    body = <AnalysisWait roles={roleIds.flatMap((id) => roleOf(id) ?? [])} analyses={state.analyses} busy={flow.busy} />;
  } else if (stage.kind === "questions" || stage.kind === "writing") {
    const role = roleOf(stage.roleId);
    const a = state.analyses[stage.roleId];
    const title = role && <h2 className="fm-q" id="fm-step-title">{[role.title, role.company].filter(Boolean).join(" · ")}</h2>;
    if (!role) body = null;
    else if (a?.state === "ready") {
      body = <QuestionsStep key={a.result.fingerprint} role={role} questions={a.result.analysis?.questions ?? []} locale={cv.locale}
        sending={stage.kind === "writing"} failed={!!state.writeFailed[stage.roleId]}
        onSend={(answers) => void flow.sendAnswers(stage.roleId, answers)} onSkipAll={() => void flow.sendAnswers(stage.roleId, [])} />;
    } else if (a?.state === "failed") {
      body = (
        <>
          {title}
          <p role="alert" className="ui-notice ui-notice--bad">{t("flow.q.analysisFailed")}</p>
          <div className="fm-foot">
            <button type="button" className="fm-ghost" onClick={() => void flow.sendAnswers(stage.roleId, [])}>{t("flow.q.skipAll")}</button>
            <button type="button" className="fm-btn" onClick={() => flow.retryAnalysis(stage.roleId)}>{t("flow.retry")}</button>
          </div>
        </>
      );
    } else body = <>{title}<p className="fm-lead" aria-live="polite">{t("flow.q.reanalysing")}</p></>;
  } else if (stage.kind === "approval") {
    const role = roleOf(stage.roleId);
    const draft = state.drafts[stage.roleId];
    const a = state.analyses[stage.roleId];
    body = role && draft ? (
      <ApprovalStep key={stage.roleId} role={role} draft={draft} sent={state.sent[stage.roleId] ?? []}
        questions={a?.state === "ready" ? a.result.analysis?.questions ?? [] : []} saving={saving}
        onApprove={(actions) => {
          setSaving(true);
          void flow.approve(stage.roleId, actions).finally(() => setSaving(false));
        }} />
    ) : null;
  } else {
    const roles: FinalRole[] = roleIds.flatMap((id) => {
      const role = roleOf(id);
      if (!role) return [];
      const a = state.analyses[id];
      const outcome = a?.state === "failed" ? "failed" : state.outcome[id] ?? null;
      return [{ role, before: state.before[id] ?? null, after: a?.state === "ready" ? a.result.score : state.before[id] ?? null, outcome }];
    });
    const older = olderRoles(state).flatMap(({ roleId, gain }) => {
      const role = roleOf(roleId);
      return role ? [{ role, gain }] : [];
    });
    body = <FinalStep cvBefore={cvScores.before} cvAfter={cvScores.after} roles={roles} older={older}
      onPickOlder={flow.pickOlder} onRetake={flow.retake} onRetry={flow.retryAnalysis} onClose={onClose} />;
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="fm-step-title" className="ui-page focus-mode fm-path flow-screen"
      onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <FocusBar onClose={onClose} />
      <section className="fm-path-start">
        <FlowCounter counter={counter(state)} />
        {body}
      </section>
    </div>
  );
}
