import type { RoleResult, ShapeProposal, WriteAnswer, WriteRoleAnswer } from "@resumora/shared";

/**
 * The six-step enrichment (5 Dec 2026) for a list of roles, as pure state: Roluri (proposals) → analysis → per role
 * questions → writing → approval → Final. The hook `useEnrichFlow` does the calls and feeds the answers in here.
 */

/** Roles that get questions in a run: the most recent ones with questions; older ones are offered on the final screen. */
export const ROLES_ASKED = 2;

export type RoleAnalysis = { state: "loading" } | { state: "ready"; result: RoleResult } | { state: "failed" };

export type Stage =
  | { kind: "roles" }
  | { kind: "analysis" }
  | { kind: "questions"; roleId: string }
  | { kind: "writing"; roleId: string }
  | { kind: "approval"; roleId: string }
  | { kind: "final" };

export type FlowState = {
  /** The roles of the run, in CV order (most recent first). */
  roleIds: string[];
  stage: Stage;
  /** Each role's checked proposals; null while they are on their way. */
  proposals: Record<string, ShapeProposal[] | null>;
  analyses: Record<string, RoleAnalysis>;
  /** The roles that get "Îmbunătățire", in order: the most recent with questions, then older ones picked on Final. */
  queue: string[];
  /** Each role's score from its first analysis: the "before" of the final screen. */
  before: Record<string, number | null>;
  outcome: Record<string, "approved" | "skipped">;
  /** The written role waiting for approval. */
  drafts: Record<string, WriteRoleAnswer>;
  /** The answers sent for each role's latest write: the approval screen shows each change's source and saves them as notes. */
  sent: Record<string, WriteAnswer[]>;
  /** Roles whose last write failed ("Încearcă din nou"). */
  writeFailed: Record<string, true>;
};

export type FlowAction =
  | { type: "shaped"; roleId: string; proposals: ShapeProposal[] }
  | { type: "rolesDone" }
  | { type: "analysed"; roleId: string; result: RoleResult }
  | { type: "analysisFailed"; roleId: string }
  /** The role changed since its analysis (409 on write), or the person asked again: a new analysis is on its way. */
  | { type: "reanalyse"; roleId: string }
  | { type: "skipRole"; roleId: string }
  | { type: "writing"; roleId: string; answers: WriteAnswer[] }
  | { type: "written"; roleId: string; answer: WriteRoleAnswer }
  | { type: "writeFailed"; roleId: string }
  | { type: "approved"; roleId: string; result: RoleResult }
  /** Approved and saved, but the score after could not be had: the role shows "Încearcă din nou" on Final. */
  | { type: "approvedUnscored"; roleId: string }
  | { type: "pickOlder"; roleId: string }
  /** "Reia întrebările" on Final: a role whose questions were all skipped is asked again. */
  | { type: "retake"; roleId: string };

export function initialFlow(roleIds: readonly string[]): FlowState {
  return {
    roleIds: [...roleIds], stage: { kind: "roles" }, proposals: Object.fromEntries(roleIds.map((id) => [id, null])),
    analyses: {}, queue: [], before: {}, outcome: {}, drafts: {}, sent: {}, writeFailed: {},
  };
}

const questionsOf = (a: RoleAnalysis | undefined) => (a?.state === "ready" ? a.result.analysis?.questions ?? [] : []);

/** The next role of the queue not done yet, or the final screen. */
function next(state: FlowState): FlowState {
  const roleId = state.queue.find((id) => !state.outcome[id]);
  return { ...state, stage: roleId ? { kind: "questions", roleId } : { kind: "final" } };
}

/** Once every analysis is in (or failed), the most recent roles with questions are queued. */
function afterAnalysis(state: FlowState): FlowState {
  if (state.stage.kind !== "analysis" || state.roleIds.some((id) => state.analyses[id]?.state !== "ready" && state.analyses[id]?.state !== "failed")) return state;
  return next({ ...state, queue: state.roleIds.filter((id) => questionsOf(state.analyses[id]).length).slice(0, ROLES_ASKED) });
}

const without = <T>(map: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));

export function flowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case "shaped":
      return { ...state, proposals: { ...state.proposals, [action.roleId]: action.proposals } };
    case "rolesDone":
      // A CV with no roles has nothing to analyse: Final comes straight away.
      return afterAnalysis({ ...state, stage: { kind: "analysis" }, analyses: Object.fromEntries(state.roleIds.map((id) => [id, { state: "loading" }])) });
    case "analysed": {
      const before = action.roleId in state.before ? state.before : { ...state.before, [action.roleId]: action.result.score };
      return afterAnalysis({ ...state, before, analyses: { ...state.analyses, [action.roleId]: { state: "ready", result: action.result } } });
    }
    case "analysisFailed":
      return afterAnalysis({ ...state, analyses: { ...state.analyses, [action.roleId]: { state: "failed" } } });
    case "reanalyse": {
      const analyses = { ...state.analyses, [action.roleId]: { state: "loading" } as const };
      const onRole = "roleId" in state.stage && state.stage.roleId === action.roleId;
      return { ...state, analyses, drafts: without(state.drafts, action.roleId), ...(onRole ? { stage: { kind: "questions", roleId: action.roleId } } : {}) };
    }
    case "skipRole":
      return next({ ...state, outcome: { ...state.outcome, [action.roleId]: "skipped" } });
    case "writing":
      return { ...state, stage: { kind: "writing", roleId: action.roleId }, sent: { ...state.sent, [action.roleId]: action.answers }, writeFailed: without(state.writeFailed, action.roleId) };
    case "written":
      return { ...state, stage: { kind: "approval", roleId: action.roleId }, drafts: { ...state.drafts, [action.roleId]: action.answer } };
    case "writeFailed":
      return { ...state, stage: { kind: "questions", roleId: action.roleId }, writeFailed: { ...state.writeFailed, [action.roleId]: true } };
    case "approved":
      return next({
        ...state, analyses: { ...state.analyses, [action.roleId]: { state: "ready", result: action.result } },
        outcome: { ...state.outcome, [action.roleId]: "approved" }, drafts: without(state.drafts, action.roleId),
      });
    case "approvedUnscored":
      return next({
        ...state, analyses: { ...state.analyses, [action.roleId]: { state: "failed" } },
        outcome: { ...state.outcome, [action.roleId]: "approved" }, drafts: without(state.drafts, action.roleId),
      });
    case "retake":
      if (state.outcome[action.roleId] !== "skipped") return state;
      return { ...state, outcome: without(state.outcome, action.roleId), stage: { kind: "questions", roleId: action.roleId } };
    case "pickOlder":
      if (state.queue.includes(action.roleId)) return state;
      return { ...state, queue: [...state.queue, action.roleId], stage: { kind: "questions", roleId: action.roleId } };
  }
}

/** Older roles with questions that were not asked: offered on Final with what their questions could add. */
export function olderRoles(state: FlowState): { roleId: string; gain: number }[] {
  return state.roleIds
    .filter((id) => !state.queue.includes(id) && questionsOf(state.analyses[id]).length)
    .map((roleId) => ({ roleId, gain: questionsOf(state.analyses[roleId]).reduce((sum, q) => sum + q.gain, 0) }));
}

export type Counter =
  | { step: "import" }
  | { step: "roles" }
  | { step: "improve"; index?: number; total?: number; phase?: "questions" | "approval" }
  | { step: "final" };

/** "Import → Roluri → Îmbunătățire → Final", with "Rolul 1 din 2 · întrebări" inside Îmbunătățire. */
export function counter(state: FlowState): Counter {
  const { stage } = state;
  if (stage.kind === "roles") return { step: "roles" };
  if (stage.kind === "final") return { step: "final" };
  if (stage.kind === "analysis") return { step: "improve" };
  return { step: "improve", index: state.queue.indexOf(stage.roleId) + 1, total: state.queue.length, phase: stage.kind === "approval" ? "approval" : "questions" };
}
