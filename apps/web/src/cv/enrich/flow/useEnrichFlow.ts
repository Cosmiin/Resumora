import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  analysisFingerprint, applyChanges, findGraded, proposalChanges, type Change, type CvContent, type ShapeProposal, type WriteAnswer,
} from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { ApiClientError } from "../../../lib/api-error.ts";
import { analyzeRole, shapeRole, writeRole } from "../enrich-api.ts";
import { PATH_PARALLEL, askAgainWhenBusy, createLimiter } from "./limiter.ts";
import { takeShape } from "./shape-ahead.ts";
import { flowReducer, initialFlow, type FlowState } from "./flow-state.ts";

type Props = {
  cv: CvContent;
  dispatch(action: CvAction): void;
  waitForSave(): Promise<void>;
  /** The roles of the run in CV order: the whole CV's roles, or one role. */
  roleIds: readonly string[];
};

export type EnrichFlow = {
  state: FlowState;
  /** The AI service asked us to slow down at least once: the screen says the wait is longer than usual. */
  busy: boolean;
  /** "Continuă" on Roluri: the accepted proposals of each role are saved, then every role is analysed. */
  accept(accepted: Record<string, readonly ShapeProposal[]>): Promise<void>;
  /** A role's answers; when every part was skipped, the role stays as it is and the next one comes. */
  sendAnswers(roleId: string, answers: readonly WriteAnswer[]): Promise<void>;
  /** "Aprob tot rolul": the approval's edits to the CV (lines, notes, skipped criteria), then the score after. */
  approve(roleId: string, actions: readonly CvAction[]): Promise<void>;
  retryAnalysis(roleId: string): void;
  pickOlder(roleId: string): void;
  retake(roleId: string): void;
};

const notSaved = (err: unknown) => err instanceof ApiClientError && err.status === 409;

/** Runs the six-step enrichment (5 Dec 2026) for `roleIds`: the calls, the saving and the order of the screens. */
export function useEnrichFlow({ cv, dispatch, waitForSave, roleIds }: Props): EnrichFlow {
  const [state, flow] = useReducer(flowReducer, roleIds, initialFlow);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const current = useRef(cv);
  useEffect(() => {
    current.current = cv;
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const limit = useMemo(
    () => askAgainWhenBusy(createLimiter(PATH_PARALLEL), { onBusy: () => alive.current && setBusy(true), going: () => alive.current }),
    [],
  );

  /** The role as it is now, and its fingerprint as the server computes it for the saved CV. */
  const now = useCallback((roleId: string) => {
    const role = findGraded(current.current, roleId)?.item;
    return role ? { role, print: analysisFingerprint(role, current.current.locale) } : null;
  }, []);

  /** A call made on the role as saved; 409 (the latest edit isn't saved yet) waits for the save and asks once more. */
  const onSaved = useCallback(async <T>(roleId: string, call: (print: string) => Promise<T>): Promise<T> => {
    const first = now(roleId);
    if (!first) throw new ApiClientError(404, "not_found", "The role is gone.");
    try {
      return await limit(() => call(first.print));
    } catch (err) {
      if (!notSaved(err)) throw err;
      await waitForSave();
      const again = now(roleId);
      if (!again) throw err;
      return limit(() => call(again.print));
    }
  }, [limit, now, waitForSave]);

  const analyse = useCallback((roleId: string) => {
    void onSaved(roleId, (print) => analyzeRole(roleId, print)).then(
      (result) => alive.current && flow({ type: "analysed", roleId, result }),
      () => alive.current && flow({ type: "analysisFailed", roleId }),
    );
  }, [onSaved]);

  // Step 2 for every role at once (at most PATH_PARALLEL calls at a time); a failure means no proposals.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void waitForSave().catch(() => undefined).then(() => {
      for (const roleId of roleIds) {
        const found = now(roleId);
        if (!found?.role.bullets.length) {
          flow({ type: "shaped", roleId, proposals: [] });
          continue;
        }
        // Asked ahead right after the upload scored the role: no new request, unless that one failed.
        const ahead = takeShape(roleId, found.print);
        const asked = ahead ? ahead.catch(() => onSaved(roleId, (print) => shapeRole(roleId, print))) : onSaved(roleId, (print) => shapeRole(roleId, print));
        void asked.then(
          (answer) => alive.current && flow({ type: "shaped", roleId, proposals: answer.proposals }),
          () => alive.current && flow({ type: "shaped", roleId, proposals: [] }),
        );
      }
    });
  }, [roleIds, onSaved, now, waitForSave]);

  const accept = useCallback(async (accepted: Record<string, readonly ShapeProposal[]>) => {
    for (const roleId of roleIds) {
      const found = now(roleId);
      if (!found || !accepted[roleId]?.length) continue;
      // Each proposal is applied to the role with the earlier ones already in, as proposalChanges asks.
      let role = found.role;
      const changes: Change[] = [];
      for (const p of accepted[roleId]) {
        const cs = proposalChanges(role, p);
        role = applyChanges(role, cs);
        changes.push(...cs);
      }
      if (changes.length) dispatch({ type: "applyRoleChanges", roleId, changes });
    }
    flow({ type: "rolesDone" });
    await waitForSave().catch(() => undefined);
    roleIds.forEach(analyse);
  }, [roleIds, now, dispatch, waitForSave, analyse]);

  const sendAnswers = useCallback(async (roleId: string, answers: readonly WriteAnswer[]) => {
    if (answers.every((a) => a.kind === "skip")) {
      flow({ type: "skipRole", roleId });
      return;
    }
    flow({ type: "writing", roleId, answers: [...answers] });
    const found = now(roleId);
    try {
      if (!found) throw new ApiClientError(404, "not_found", "The role is gone.");
      const answer = await limit(() => writeRole({ roleId, fingerprint: found.print, answers: [...answers] }));
      if (alive.current) flow({ type: "written", roleId, answer });
    } catch (err) {
      if (!alive.current) return;
      // The role changed since its analysis: never write on an old version; analyse it again and ask again.
      if (notSaved(err)) {
        flow({ type: "reanalyse", roleId });
        analyse(roleId);
      } else flow({ type: "writeFailed", roleId });
    }
  }, [now, limit, analyse]);

  const approve = useCallback(async (roleId: string, actions: readonly CvAction[]) => {
    for (const a of actions) dispatch(a);
    try {
      await waitForSave();
      // Unedited lines: the server has the result stored as pending, so this makes no AI call.
      const result = await onSaved(roleId, (print) => analyzeRole(roleId, print));
      if (alive.current) flow({ type: "approved", roleId, result });
    } catch {
      if (alive.current) flow({ type: "approvedUnscored", roleId });
    }
  }, [dispatch, waitForSave, onSaved]);

  const retryAnalysis = useCallback((roleId: string) => {
    flow({ type: "reanalyse", roleId });
    analyse(roleId);
  }, [analyse]);

  const pickOlder = useCallback((roleId: string) => flow({ type: "pickOlder", roleId }), []);

  const retake = useCallback((roleId: string) => flow({ type: "retake", roleId }), []);

  return { state, busy, accept, sendAnswers, approve, retryAnalysis, pickOlder, retake };
}
