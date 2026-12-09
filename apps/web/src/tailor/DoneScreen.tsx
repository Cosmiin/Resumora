import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { fallen, labelState, type JobExtraction, type LabelState, type MatchScore, type TailoredCv } from "@resumora/shared";
import { getTemplate } from "../cv/page/templates.ts";
import { exportFile, unreviewedItems, type ExportFormat, type ExportResult } from "../export/export-files.ts";
import { ExportNotes, LeftOutList, leftOutSummary } from "../export/ExportNotes.tsx";
import { missingFrom } from "../export/fit-content.ts";
import { t } from "../i18n/t.ts";
import { recheckScore } from "../jobs/jobs-api.ts";
import { ChangesList } from "./ChangesList.tsx";
import { Insights } from "./Insights.tsx";
import { keywordsOf } from "./KeywordsStep.tsx";
import { getTailored } from "./tailored-api.ts";

type Props = {
  jobId: string; docId: string | null; base: MatchScore | null; final: MatchScore | null; job: JobExtraction | null;
  /** Opens the questions with the answers given, to change them and tailor again; absent when nothing was asked. */
  onAnswers?(): void;
  /** The parts this tailoring could not write: they stay as the person wrote them, and are named. */
  failed?: string[];
  /** The copy's new score, once checked again; with it, a final score under the old rule (match/1) is checked once. */
  onScore?(final: MatchScore): void;
};

/** The job's must-haves in ad order, each with how the tailored CV shows it, as the score counts it: fully, in part, or not. */
export function mustHaves(final: MatchScore | null, job: JobExtraction | null): { text: string; state: LabelState }[] {
  const labels = new Map((final?.labels ?? []).map((label) => [label.ref, label]));
  return (job?.requirements ?? []).flatMap((requirement, i) =>
    (requirement.kind === "must" ? [{ text: requirement.text, state: labelState(labels.get(`r${i}`)) }] : []));
}

const dot = { met: "tailor-dot is-met", partial: "tailor-dot is-partly", missing: "tailor-dot" } as const satisfies Record<LabelState, string>;

/**
 * The result: the match before and after, what moved it, where to go next, what the person learns from this tailoring
 * (what the ad asks for, where the CV shows each keyword, what would raise the match), what changed and why, and how
 * the CV stands on the must-haves (one it does not show is named).
 */
export function DoneScreen({ jobId, docId, base, final, job, onAnswers, failed = [], onScore }: Props) {
  // The tailored CV as it stands: the list of changes reads it, an undo replaces it, a download uses it.
  const [cv, setCv] = useState<TailoredCv | null>(null);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [file, setFile] = useState<ExportResult | "failed" | null>(null);
  // An undo or a headline picked here changes the CV after its match was worked out.
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (!docId) return;
    let live = true;
    getTailored(docId).then((doc) => { if (live) setCv(doc); }, () => {});
    return () => { live = false; };
  }, [docId]);
  // A match read under the old rule is checked again once for this copy, so before and after count by one rule
  // (design 6.11); the number on the page changes when the new one is in. A failed check leaves the old one.
  const rechecked = useRef<string | null>(null);
  useEffect(() => {
    if (!docId || !onScore || final?.policy !== "match/1" || rechecked.current === docId) return;
    rechecked.current = docId;
    recheckScore(docId).then((answer) => { if (answer.tailored) onScore(answer.tailored); }, () => {});
  }, [docId, final?.policy]); // eslint-disable-line react-hooks/exhaustive-deps
  const unchecked = cv ? unreviewedItems(cv.review).length : 0;
  // What the person's own CV holds that this one leaves out: lines past four a role, and what two pages had no room for.
  const left = useMemo(() => (cv ? missingFrom(cv.baseSnapshot, cv.content) : null), [cv]);
  // A match that ended lower is explained: what the ad asks for that this CV shows less of than the Base CV did.
  const fell = useMemo(() => fallen(base, final), [base, final]);
  /** The CV in its saved template, built in the browser. */
  async function download(format: ExportFormat) {
    if (!cv || busy) return;
    setBusy(format);
    setFile(null);
    try {
      setFile(await exportFile("cv", format, { cv, job, template: getTemplate(cv.template).id }));
    } catch { setFile("failed"); } finally { setBusy(null); }
  }
  const downloadButton = (format: ExportFormat, label: string, working: string, primary = false) =>
    <button type="button" className={primary ? "ui-btn ui-btn--primary" : "ui-btn"} disabled={!cv || busy !== null} onClick={() => void download(format)}>
      {busy === format ? working : label}</button>;

  const query = docId ? `?cv=${encodeURIComponent(docId)}` : "";
  const page = `/jobs/${encodeURIComponent(jobId)}/cv${query}`;
  const to = (param: string) => `${page}${docId ? "&" : "?"}${param}`;
  const musts = mustHaves(final, job);
  // The title counts the must-haves not shown at all (they cap the match), then the ones shown only in part.
  const missing = musts.filter((must) => must.state === "missing").length;
  const partly = musts.filter((must) => must.state === "partial").length;
  const now = keywordsOf(final);
  const before = keywordsOf(base);
  const total = now.has.length + now.similar.length + now.missing.length;
  // The ad's keywords as the score read them: a reworded text says which of them it gained.
  const words = (final?.labels ?? []).filter((label) => label.kind === "keyword").map((label) => label.ref.slice(2).trim()).filter(Boolean);

  const mustsBefore = mustHaves(base, job).filter((must) => must.state === "met").length;
  const diff = (final?.total ?? 0) - (base?.total ?? final?.total ?? 0);
  const title = musts.length === 0 ? t("tailor.finish.titlePlain")
    : missing > 0 ? t(missing === 1 ? "tailor.finish.titleOpenOne" : "tailor.finish.titleOpenMany", { n: missing })
    : partly > 0 ? t(partly === 1 ? "tailor.finish.titlePartlyOne" : "tailor.finish.titlePartlyMany", { n: partly })
    : t("tailor.finish.titleMet");
  const lead = musts.length === 0 ? "tailor.finish.leadPlain"
    : missing > 0 ? "tailor.finish.leadOpen" : partly > 0 ? "tailor.finish.leadPartly" : "tailor.finish.leadMet";

  return <section className="tailor-result">
    <h1 className="ui-title">{title}</h1>
    <p className="ui-lead">{t(lead)}</p>
    {final && <div className="tailor-result-cards">
      <div className="ui-sheet tailor-result-card">
        <p className="ui-label">{t("tailor.result.match")}</p>
        <p className="tailor-bigscore">
          {base && diff !== 0 ? <><s>{base.total}</s> <span aria-hidden="true">→</span> <b className={diff > 0 ? "is-up" : undefined}>{final.total}</b></> : <b>{final.total}</b>}
        </p>
        {base && <p>{diff === 0 ? t("tailor.result.same") : t(diff === 1 ? "tailor.result.betterOne" : diff > 0 ? "tailor.result.better" : diff === -1 ? "tailor.result.lowerOne" : "tailor.result.lower", { n: Math.abs(diff) })}</p>}
      </div>
      {base && (total > 0 || musts.length > 0) && <div className="ui-sheet tailor-result-card">
        <p className="ui-label">{t("tailor.result.moved")}</p>
        <ul>
          {total > 0 && <li>{now.similar.length > 0
            ? t("tailor.result.keywordsSimilar", { a: before.has.length, b: now.has.length, total, s: now.similar.length })
            : t("tailor.result.keywords", { a: before.has.length, b: now.has.length, total })}</li>}
          {musts.length > 0 && <li>{t("tailor.result.musts", { a: mustsBefore, b: musts.length - missing - partly, total: musts.length })}</li>}
        </ul>
      </div>}
    </div>}
    {fell.length > 0 && <div className="ui-notice tailor-gap tailor-fell" role="note">
      <p><b>{t("tailor.done.fell")}</b> {fell.map((item) => item.text).join(", ")}</p>
      <p className="ui-small">{t(onAnswers ? "tailor.done.fellDo" : "tailor.done.fellEdit")}</p>
      {onAnswers && <p><button type="button" className="ui-btn ui-btn--sm" onClick={onAnswers}>{t("tailor.done.changeAnswers")}</button></p>}
    </div>}
    {unchecked > 0 && <p className="ui-notice tailor-gap">
      {t(unchecked === 1 ? "tailor.done.checkOne" : "tailor.done.checkMany", { n: unchecked })}{" "}
      <Link to={to("review=1")}>{t("tailor.done.review")}</Link>
    </p>}
    {file === "failed" && <p className="ui-notice ui-notice--bad tailor-gap" role="alert">{t("cvs.export.failed")}</p>}
    {file && file !== "failed" && <p className="ui-notice ui-notice--good tailor-gap" role="status">{t("cvs.export.done", { name: file.name })}</p>}
    {file && file !== "failed" && <div className="tailor-gap"><ExportNotes file={file} /></div>}
    <nav aria-label={t("tailor.done.next")} className="tailor-downloads tailor-gap">
      {downloadButton("pdf", t("cvs.export.pdf"), t("cvs.export.pdfWorking"), true)}
      {downloadButton("docx", t("cvs.export.word"), t("cvs.export.wordWorking"))}
      <Link className="ui-small" to={`/jobs/${encodeURIComponent(jobId)}/cv/export${query}`}>{t("tailor.done.template")}</Link>
      <Link className="ui-btn" to={page}>{t("tailor.finish.open")}</Link>
      <Link className="ui-btn ui-btn--quiet" to={to("tab=letter")}>{t("tailor.done.letter")}</Link>
      {onAnswers && <button type="button" className="ui-btn ui-btn--quiet" onClick={onAnswers}>{t("tailor.done.changeAnswers")}</button>}
    </nav>
    {failed.length > 0 && <p className="ui-notice tailor-gap" role="status">
      {t(failed.length === 1 ? "tailor.done.failedOne" : "tailor.done.failedMany", { n: failed.length, list: failed.join(", ") })}</p>}
    {final && job && cv && <div className="tailor-gap"><Insights base={base} final={final} job={job} cv={cv.content} /></div>}
    {cv && <ChangesList cv={cv} keywords={words} onChange={(next) => { setCv(next); setEdited(true); }} />}
    {left && left.count > 0 && <details className="ui-sheet tailor-left">
      <summary>{t("tailor.done.left", { list: leftOutSummary(left, t) })}</summary>
      <p className="ui-small ui-muted">{t("tailor.done.leftLead")}</p>
      <LeftOutList left={left} />
    </details>}
    {edited && <p className="ui-small ui-muted tailor-gap">{t("tailor.changes.scoreOld")}{" "}
      <Link to={`/jobs/${encodeURIComponent(jobId)}`}>{t("tailor.changes.scoreOldLink")}</Link></p>}
    {musts.length > 0 && <div className="ui-sheet ui-stack tailor-finish">
      <>
        <h2 className="ui-heading" id="tailor-finish-musts">{t("tailor.finish.musts")}</h2>
        <ul className="tailor-musts" aria-labelledby="tailor-finish-musts">
          {musts.map((must, i) => <li key={i}>
            <span className={dot[must.state]} aria-hidden="true" />
            {must.state === "met" ? <span>{must.text} <span className="ui-small ui-muted">{t("tailor.finish.covered")}</span></span>
              : <span className="ui-stack ui-stack--s">
                <span><b>{must.text}</b> {must.state === "partial"
                  ? <span className="ui-pill">{t("tailor.finish.partly")}</span>
                  : <span className="ui-pill ui-pill--bad">{t("tailor.finish.notCovered")}</span>}</span>
                {onAnswers && <span><button type="button" className="ui-btn ui-btn--sm" onClick={onAnswers}>{t("tailor.finish.changeAnswer")}</button></span>}
              </span>}
          </li>)}
        </ul>
      </>
    </div>}
  </section>;
}
