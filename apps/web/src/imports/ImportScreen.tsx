import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { gradedItems, moveOtherTo, PATH_BUDGET, SCAN_WARNING, type CvResponse, type SaveResponse, type ImportResult, type MoveTarget } from "@resumora/shared";
import { t } from "../i18n/t.ts";
import { conflictFrom, isConflict, type Conflict } from "../cv/useAutosave.ts";
import { CvDocument } from "../cv/page/CvDocument.tsx";
import { saveCv } from "../cv/cv-api.ts";
import { FocusBar } from "../cv/enrich/FocusBar.tsx";
import { PathSteps } from "../cv/enrich/PathStart.tsx";
import { ImportWaiting, type ScoreProgress } from "./ImportWaiting.tsx";
import { applyImport, getImport } from "./imports-api.ts";
import { ImportSummary } from "./ImportSummary.tsx";
import { ConfirmList } from "./ConfirmList.tsx";
import type { Lift } from "./score-lifts.ts";
import type { CvContent } from "@resumora/shared";

export const POLL_MS = 2000;
/**
 * After this long without a result, stop checking and tell the user. Longer than the server's own
 * worst case: the sweeper marks any import still unfinished after 15 minutes as failed.
 */
export const GIVE_UP_MS = 20 * 60_000;

/** Where the person goes once the import is their CV: straight into the questions, or to the CV page. */
export type AfterImport = "questions" | "cv";

/** At most this many reasons are shown: the ones worth the most points. */
const SHOWN_LIFTS = 3;
const STEP_NAME = { lines: "enrich.steps.focus", questions: "enrich.steps.roles" } as const;

/** What will raise the score: each reason in plain words, what it is worth and the step of the flow that works on it. */
function ScoreLifts({ lifts }: { lifts: readonly Lift[] }) {
  if (lifts.length === 0) return <p className="import-lift-none">{t("import.lift.none")}</p>;
  return (
    <>
      <h3>{t("import.lift.title")}</h3>
      <ul className="import-lifts">
        {lifts.slice(0, SHOWN_LIFTS).map((l) => (
          <li key={l.kind}>
            <span>{t(l.count === l.of ? `import.lift.${l.kind}.all` : l.count === 1 ? `import.lift.${l.kind}.one` : `import.lift.${l.kind}`, { n: l.count, of: l.of })}</span>
            <b className="import-lift-pts">{l.points === 1 ? t("import.lift.point") : t("import.lift.points", { n: l.points })}</b>
            <span className="import-lift-step">{t("import.lift.step", { step: t(STEP_NAME[l.step]) })}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The first step of the flow, full window: the CV is read, then shown as found, with the way into the questions. */
export function ImportScreen(props: {
  importId: string;
  /** False while the editor has unsaved or in-flight changes. */
  canApply: boolean;
  /** True when using this import replaces a CV that has something in it. */
  replaces: boolean;
  currentVersion(): number;
  onClose(): void;
  /** The CV is read (as found, before any correction made here): what comes next can be prepared while it is looked at. */
  onFound?(cv: CvContent): void;
  /** The found CV's score, once every role is scored: shown here, so the questions start without a second start screen. */
  score?: number;
  /**
   * False while the found CV's roles are still being scored: the wait goes on until the score is in (or no score is
   * coming), so the result shows complete. Left out, the result shows as soon as the CV is read.
   */
  scoreSettled?: boolean;
  /** How many of the found CV's roles are scored so far, out of those with something to score. */
  scoreProgress?: ScoreProgress | null;
  /** What pulls that score down, biggest first, once every role is scored. */
  lifts?: readonly Lift[];
  onApplied(cv: CvResponse, next: AfterImport): void;
  onConflict(conflict: Conflict): void;
}) {
  const { importId, canApply, replaces, currentVersion, onClose, onFound, score, scoreSettled, scoreProgress, lifts, onApplied, onConflict } = props;
  const [slow, setSlow] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyFailed, setApplyFailed] = useState(false);
  const [movesFailed, setMovesFailed] = useState(false);
  /** Set once the server applied the import, so a retry only saves the moves again. */
  const appliedRef = useRef<SaveResponse | null>(null);
  /** The result after any "Move to"; null until the user moves something. */
  const [edited, setEdited] = useState<ImportResult | null>(null);
  const screenRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    screenRef.current?.focus();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [importId]);

  const query = useQuery({
    queryKey: ["import", importId],
    queryFn: () => getImport(importId),
    gcTime: 0,
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return slow || status === "ready" || status === "failed" || status === "applied" ? false : POLL_MS;
    },
  });
  const imp = query.data;
  const done = imp && (imp.status === "ready" || imp.status === "failed" || imp.status === "applied");

  const found = imp?.status === "ready" ? imp.result?.content : undefined;
  const scoring = !!found && score === undefined && scoreSettled === false && gradedItems(found).length > 0;
  const result = scoring ? null : (edited ?? (imp?.status === "ready" ? imp.result : null));

  const told = useRef(false);
  useEffect(() => {
    if (!found || told.current) return;
    told.current = true;
    onFound?.(found);
  }, [found, onFound]);

  function move(customId: string, target: MoveTarget, headingIndex: number) {
    const base = edited ?? imp?.result;
    if (!base) return;
    const content = moveOtherTo(base.content, customId, target);
    const allMoved = !content.custom.some((c) => c.id === customId);
    setEdited({
      ...base,
      content,
      // Lines that did not fit stay in Other, so the row stays in Other too.
      sourceHeadings: base.sourceHeadings.map((h, i) => (i === headingIndex && allMoved ? { ...h, category: target } : h)),
    });
  }

  /** A correction made on a "thing to confirm": it goes into the CV being imported, saved when the import is used. */
  function change(fn: (cv: CvContent) => CvContent) {
    const base = edited ?? imp?.result;
    if (base) setEdited({ ...base, content: fn(base.content) });
  }

  /** If the import was already applied (a retry of the moves is pending), the editor must hear about it. */
  function close() {
    if (appliedRef.current && imp?.result) onApplied({ content: imp.result.content, ...appliedRef.current }, "cv");
    else onClose();
  }

  async function apply(next: AfterImport) {
    if (!imp?.result || !result) return;
    setApplying(true);
    setApplyFailed(false);
    setMovesFailed(false);
    try {
      const saved = appliedRef.current ?? (await applyImport(importId, currentVersion()));
      appliedRef.current = saved;
      if (!edited) return onApplied({ content: imp.result.content, ...saved }, next);
      // The server applies the import as it found it; save the moved version on top of that.
      try {
        const final = await saveCv(edited.content, saved.version);
        onApplied({ content: edited.content, ...final }, next);
      } catch (err) {
        if (isConflict(err)) return onConflict(conflictFrom(err));
        setMovesFailed(true);
      }
    } catch (err) {
      if (isConflict(err)) return onConflict(conflictFrom(err));
      setApplyFailed(true);
    } finally {
      setApplying(false);
    }
  }

  const cv = result?.content;
  const roles = cv?.experience ?? [];
  const confirms = result?.warnings.filter((w) => w !== SCAN_WARNING) ?? [];
  // Lines we could not place open the details without being asked; things to confirm have their own list.
  const needsLook = !!result && (result.isScan || result.unsourcedLines.length > 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("import.title")}
      className={`ui-page focus-mode fm-path import-screen${result ? " is-wide" : ""}`}
      ref={screenRef}
      tabIndex={-1}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <FocusBar context={imp?.fileName} onClose={close} closeLabel={t("import.cancel")} />
      <section className="fm-path-start">
        <PathSteps current={0} />
        {query.isError && <p role="alert" className="ui-notice ui-notice--bad">{t("import.loadError")}</p>}
        {!done && !query.isError && (slow ? <p role="alert" className="ui-notice">{t("import.slow")}</p> : <ImportWaiting stage="reading" />)}
        {scoring && <ImportWaiting stage="scoring" progress={scoreProgress ?? undefined} />}
        {imp?.status === "failed" && <p role="alert" className="ui-notice ui-notice--bad">{imp.error?.message ?? t("import.loadError")}</p>}
        {imp?.status === "applied" && <p className="ui-notice">{t("import.alreadyUsed")}</p>}
        {result && cv && (
          <>
            <h2 className="fm-q is-big">{t(roles.length === 0 ? "import.found.none" : roles.length === 1 ? "import.found.one" : "import.found.many", { n: roles.length })}</h2>
            <p className="fm-lead">{t("import.found.line")}</p>
            <div className="import-cols">
              <div className="import-right">
                {result.isScan && <p role="alert" className="ui-notice import-gap">{t("import.scan")}</p>}
                <div inert={applying}><ConfirmList warnings={confirms} cv={cv} onChange={change} /></div>
                {roles.length > 0 && <p className="ui-coach import-next">{t("import.found.next", { k: PATH_BUDGET })}</p>}
                {replaces && <p className="fm-fine">{t("import.summary.kept")}</p>}
                {applyFailed && <p role="alert" className="ui-notice ui-notice--bad">{t("import.applyError")}</p>}
                {movesFailed && <p role="alert" className="ui-notice ui-notice--bad">{t("import.movesError")}</p>}
                {!canApply && <p aria-live="polite" className="fm-fine">{t("import.waitingSave")}</p>}
                <div className="fm-foot">
                  {roles.length > 0 ? (
                    <>
                      <button type="button" className="fm-ghost" disabled={!canApply || applying} onClick={() => void apply("cv")}>{t("import.skip")}</button>
                      <button type="button" className="fm-btn" disabled={!canApply || applying} onClick={() => void apply("questions")}>{t("import.start")}</button>
                    </>
                  ) : (
                    <button type="button" className="fm-btn" disabled={!canApply || applying} onClick={() => void apply("cv")}>{t("import.apply")}</button>
                  )}
                </div>
              </div>
              <div className="import-left">
                {roles.length > 0 && (
                  <div className="import-lift">
                    {/* The place is kept while the roles are scored, so nothing moves when the number arrives. */}
                    <p className="import-score" aria-live="polite">{score !== undefined && t("enrich.path.v2.score", { n: score })}</p>
                    {score !== undefined && lifts && <ScoreLifts lifts={lifts} />}
                  </div>
                )}
                <details className="import-details" open={needsLook || undefined}>
                  <summary>{t("import.found.fix")}</summary>
                  <ImportSummary result={result} onMove={move} />
                  <div className="import-page"><CvDocument content={cv} showUnsorted /></div>
                </details>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
