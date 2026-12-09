import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { emptyCv, gradedItems, SECTION_KEYS, type CvContent, type CvResponse, type SaveResponse, type SectionKey } from "@resumora/shared";
import type { TemplateId } from "./page/templates.ts";
import { t } from "../i18n/t.ts";
import type { MessageKey } from "../i18n/en.ts";
import { getCv, removeCv, restoreHistory, saveCv } from "./cv-api.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { conflictFrom, isConflict, useAutosave, useWaitForSave, type SaveStatus } from "./useAutosave.ts";
import { ConflictBanner } from "./ConflictBanner.tsx";
import { HistoryPanel } from "./HistoryPanel.tsx";
import { whenLabel } from "./historyFormat.ts";
import { AppShell } from "../layout/AppShell.tsx";
import { ImportButton, UploadDrop } from "../imports/ImportButton.tsx";
import { ImportScreen } from "../imports/ImportScreen.tsx";
import { scoreLifts } from "../imports/score-lifts.ts";
import { CvDocument } from "./page/CvDocument.tsx";
import { EditablePage } from "./edit/EditablePage.tsx";
import { cvReducer, type CvAction } from "./edit/cvReducer.ts";
import { useFocusAfterRender } from "./edit/useFocusAfterRender.ts";
import { useFocusSection } from "./edit/useFocusSection.ts";
import { useOpenedSections } from "./edit/useOpenedSections.ts";
import { HelperPanel } from "./panel/HelperPanel.tsx";
import { BottomSheet, type SheetState } from "./panel/BottomSheet.tsx";
import { useMediaQuery } from "../hooks/useMediaQuery.ts";
import { Overview } from "./panel/Overview.tsx";
import { useRoleScores, type Ahead } from "./enrich/useRoleScores.ts";
import { FocusOpenProvider, type FocusTarget } from "./enrich/focus-context.ts";
import { FocusMode } from "./enrich/FocusMode.tsx";
import { ProjectRun, isProjectTarget } from "./enrich/ProjectRun.tsx";
import { averageScore, strengthWeights } from "./enrich/strength.ts";
import { EnrichFlow } from "./enrich/flow/EnrichFlow.tsx";
import { FlowCounter } from "./enrich/flow/FlowCounter.tsx";
import { CvFacts, isBlankCv, useStartTemplate } from "./CvFacts.tsx";
import { useSearchParams } from "react-router";
import { LeaveLink } from "../layout/LeaveLink.tsx";

const statusLabel: Record<SaveStatus, MessageKey> = {
  saved: "cv.status.saved",
  dirty: "cv.status.dirty",
  saving: "cv.status.saving",
  error: "cv.status.error",
  conflict: "cv.status.conflict",
  invalid: "cv.status.invalid",
};

export type CvSource = { load(): Promise<CvResponse>; save(content: CvContent, version: number): Promise<SaveResponse> };
const baseSource: CvSource = { load: () => getCv(), save: (content, version) => saveCv(content, version) };
/** Tailored mode keeps the role scorer away from the copy: it scores Base CV roles. */
const NO_ROLES = emptyCv();

/** What the Tailored CV adds: the Base wording, the review marks, its toolbar, and the letter tab's body. */
export type TailoredExtras = {
  original: CvContent;
  highlights: ReadonlySet<string>;
  inferred: ReadonlySet<string>;
  template?: TemplateId;
  toolbar: ReactNode;
  /** A control next to each section heading (↻), in both views. */
  sectionAction?(key: SectionKey): ReactNode;
  /** When set, the stage shows this instead of the CV (the Cover letter tab); the editor stays mounted. */
  replacePage?: ReactNode;
  /** Above the page: the CV's length as a download would have it, from the content as typed and whether it is saved. */
  pageFit?(content: CvContent, saved: boolean): ReactNode;
};

type EditorProps = { initial: CvResponse; source?: CvSource; mode?: "base" | "tailored"; tailored?: TailoredExtras };

export function Editor({ initial, source = baseSource, mode = "base", tailored }: EditorProps) {
  const isTailored = mode === "tailored";
  const autosave = useAutosave({ initial, save: source.save, load: source.load });
  const { content, setContent, status, conflict, loadLatest, keepMine } = autosave;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [importId, setImportId] = useState<string | null>(null);
  // An import used without the questions: the page says they are waiting, until they are started or dismissed.
  const [questionsWaiting, setQuestionsWaiting] = useState(false);
  // With no CV yet the page starts with the upload; "write it from scratch" opens the empty page instead.
  const [fromScratch, setFromScratch] = useState(false);
  // "Remove my CV": asked first, since the CV, its history and its scores all go.
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeFailed, setRemoveFailed] = useState(false);
  const startTemplate = useStartTemplate(!isTailored);
  const dialogOpen = historyOpen || importId !== null;
  const [preview, setPreview] = useState<{ content: CvContent; createdAt: string } | null>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const importWasOpen = useRef(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const [opened, onOpen, clearOpened] = useOpenedSections();
  const focusField = useFocusAfterRender(pageRef);
  const [sectionFocus, clearFocus] = useFocusSection(pageRef);
  // One stable dispatch: rows on the page skip re-rendering unless their own data changed.
  const { waitForSave, markEdited } = useWaitForSave(status);
  const dispatch = useCallback(
    (a: CvAction) =>
      setContent((c) => {
        const next = cvReducer(c, a);
        if (next !== c) markEdited();
        return next;
      }),
    [setContent, markEdited],
  );
  const focusPage = useCallback(() => pageRef.current?.focus(), []);
  // An import that is read but not used yet: its scores, companies and tools are asked for while it is looked at,
  // so the questions are ready when "Start with the questions" is pressed.
  const [ahead, setAhead] = useState<Ahead | null>(null);
  // A tailored CV opens editable by clicking, like the base CV; "Show changes" is the option.
  const [showChanges, setShowChanges] = useState(false);
  const phone = useMediaQuery("(max-width: 899px)");
  // Wide screens: contents left of the page, the page larger, the helper panel right.
  const wide = useMediaQuery("(min-width: 1460px)");
  const [sheet, setSheet] = useState<SheetState>("peek");
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  // 1A: the guided path. "/cv?enrich=1" (Enrich first, from a job) opens it too; the parameter is then removed.
  const [params, setParams] = useSearchParams();
  const [pathOpen, setPathOpen] = useState(() => !isTailored && params.get("enrich") === "1");
  useEffect(() => {
    if (params.has("enrich")) setParams((p) => { p.delete("enrich"); return p; }, { replace: true });
  }, [params, setParams]);
  // "?section=languages" (the final page's "Open Languages in your CV"): the page opens at that part once, shown even
  // while empty so it can be filled in; the parameter is then removed.
  const [jumpTo] = useState(() => SECTION_KEYS.find((key) => key === params.get("section")) ?? null);
  const jumped = useRef(false);
  useEffect(() => {
    if (!jumpTo || jumped.current) return;
    onOpen(jumpTo);
    const part = pageRef.current?.querySelector(`[data-section="${jumpTo}"]`);
    if (!part) return;
    jumped.current = true;
    part.scrollIntoView?.({ behavior: "smooth", block: "start" });
    setParams((p) => { p.delete("section"); return p; }, { replace: true });
  });
  const closePath = useCallback(() => {
    setPathOpen(false);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) focusPage();
    });
  }, [focusPage]);
  const covered = focusTarget !== null || pathOpen;
  // While the enrichment is open it analyses the roles itself; the editor's scores wait, so no role is analysed twice.
  const flowOpen = (pathOpen && !focusTarget) || (focusTarget !== null && !focusTarget.bulletId && focusTarget.mode === "improve" && !isProjectTarget(content, focusTarget));
  const roleScores = useRoleScores({ cv: isTailored ? NO_ROLES : content, status, ahead, paused: flowOpen });
  const scores = isTailored ? undefined : roleScores.scores;
  const retry = roleScores.retry;
  // Focus mode hands focus back to its opener; if the opener is gone by then (the score card's
  // button disappears at 100), the page takes it, so keyboard focus is never left on <body>.
  const closeFocus = useCallback(() => {
    setFocusTarget(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) focusPage();
    });
  }, [focusPage]);

  // Old imports copied "Company · Location" into role descriptions: empty those once, when the base CV opens.
  // It autosaves like any edit, so the old text stays in version history.
  const cleaned = useRef(false);
  useEffect(() => {
    if (cleaned.current || isTailored) return;
    cleaned.current = true;
    dispatch({ type: "clearCopiedDescriptions" });
  }, [dispatch, isTailored]);

  // When the import screen closes (cancel, applied or conflict), focus goes back to Import CV.
  // This runs after render, once the top bar is no longer inert and can take focus.
  useEffect(() => {
    if (importWasOpen.current && importId === null) importButton.current?.focus();
    importWasOpen.current = importId !== null;
  }, [importId]);

  function openHistory() {
    clearFocus();
    setPreview(null);
    setHistoryOpen(true);
  }

  function closeHistory() {
    setHistoryOpen(false);
    setPreview(null);
    historyButton.current?.focus();
  }

  async function restore(id: string) {
    setRestoreFailed(false);
    let restored: SaveResponse;
    try {
      restored = await restoreHistory(id, autosave.currentVersion());
    } catch (err) {
      if (isConflict(err)) autosave.reportConflict(conflictFrom(err));
      else setRestoreFailed(true);
      closeHistory();
      return;
    }
    try {
      autosave.reset(await getCv());
      clearOpened();
    } catch {
      // The restore is saved, but our copy is now out of date: let the user load it.
      autosave.reportConflict(restored);
    }
    closeHistory();
  }

  async function remove() {
    setRemoving(true);
    setRemoveFailed(false);
    try {
      await waitForSave();
      autosave.reset(await removeCv(autosave.currentVersion()));
      clearOpened();
      setQuestionsWaiting(false);
      // An open History preview is of the CV that is now gone.
      setHistoryOpen(false);
      setPreview(null);
      // Back to the start: with no CV, the next step is to import one.
      setFromScratch(false);
      setRemoveOpen(false);
    } catch (err) {
      if (isConflict(err)) {
        autosave.reportConflict(conflictFrom(err));
        setRemoveOpen(false);
      } else setRemoveFailed(true);
    } finally {
      setRemoving(false);
    }
  }

  // Save warnings sit above the page. Only one copy is ever rendered.
  const notices = (autosave.problem || conflict) && (
    <>
      {autosave.problem && (
        <p role="alert" className="form-error">
          {t("cv.invalid", { problem: autosave.problem })}
        </p>
      )}
      {conflict && <ConflictBanner onLoadLatest={async () => {
        await loadLatest();
        clearOpened();
      }} onKeepMine={keepMine} />}
    </>
  );

  const actions = (
    <>
      <span className={`save-status save-status-${status}`} aria-live="polite">
        {t(statusLabel[status])}
      </span>
      {!isTailored && (
        <>
          <ImportButton ref={importButton} onStarted={setImportId} />
          <button ref={historyButton} type="button" className="secondary" onClick={openHistory}>
            {t("history.open")}
          </button>
          {!isBlankCv(content) && (
            <button type="button" className="secondary" onClick={() => { setRemoveFailed(false); setRemoveOpen(true); }}>
              {t("cv.remove.open")}
            </button>
          )}
        </>
      )}
    </>
  );

  const panel = (
    <HelperPanel
      cv={content}
      dispatch={dispatch}
      focus={sectionFocus}
      onBack={clearFocus}
      onFocusField={focusField}
      onFocusPage={focusPage}
      opened={opened}
      onOpen={onOpen}
      scores={scores}
      onRetry={retry}
      waitForSave={waitForSave}
      original={tailored?.original}
      tailored={isTailored}
      coachOnly={wide}
      top={isTailored ? undefined : (
        <CvFacts cv={content} scores={roleScores.scores} template={startTemplate.template} onTemplate={startTemplate.choose} templateFailed={startTemplate.failed}
          onAnswer={(roleId) => setFocusTarget({ roleId, mode: "improve" })} />
      )}
    />
  );

  const page = historyOpen ? (
    <CvDocument content={preview?.content ?? content} template={isTailored ? undefined : startTemplate.template} showUnsorted />
  ) : tailored && showChanges ? (
    <CvDocument content={content} template={tailored.template} highlights={tailored.highlights} inferred={tailored.inferred} sectionAction={tailored.sectionAction} />
  ) : (
    <EditablePage cv={content} dispatch={dispatch} opened={opened} onOpen={onOpen} scores={scores} toolsRoleId={sectionFocus?.key === "experience" ? sectionFocus.itemId : undefined} template={tailored ? tailored.template : startTemplate.template} sectionAction={tailored?.sectionAction} tailored={isTailored} original={tailored?.original} />
  );

  const importScreen = importId && (
    <ImportScreen
      importId={importId}
      canApply={status === "saved"}
      replaces={!isBlankCv(content)}
      currentVersion={autosave.currentVersion}
      onClose={() => {
        setImportId(null);
        setAhead(null);
      }}
      score={(ahead && roleScores.aheadScores && averageScore(roleScores.aheadScores, strengthWeights(ahead.cv))) ?? undefined}
      lifts={(ahead && roleScores.aheadResults && scoreLifts(roleScores.aheadResults, strengthWeights(ahead.cv))) ?? undefined}
      scoreSettled={ahead?.importId === importId && !!roleScores.aheadSettled}
      scoreProgress={ahead?.importId === importId ? roleScores.aheadProgress : null}
      onFound={(cv) => {
        if (gradedItems(cv).length === 0) return;
        setAhead({ importId, cv });
      }}
      onApplied={(cv, next) => {
        autosave.reset(cv);
        clearOpened();
        setImportId(null);
        setAhead(null);
        if (next === "questions") setPathOpen(true);
        else setQuestionsWaiting(cv.content.experience.length > 0);
      }}
      onConflict={(c) => {
        autosave.reportConflict(c);
        setImportId(null);
        setAhead(null);
      }}
    />
  );

  // No CV yet: the flow starts with the upload.
  if (!isTailored && !fromScratch && !pathOpen && !conflict && isBlankCv(content)) {
    return (
      <AppShell inert={importId !== null}>
        <main className="ui-page cv-start-page">
          <div className="ui-wrap cv-start" inert={importId !== null}>
            <FlowCounter counter={{ step: "import" }} />
            <h1 className="ui-title">{t("cv.start.title")}</h1>
            <p className="ui-lead">{t("cv.start.line")}</p>
            <UploadDrop onStarted={setImportId} />
            <button type="button" className="ui-btn ui-btn--quiet" onClick={() => setFromScratch(true)}>{t("cv.start.scratch")}</button>
          </div>
          {importScreen}
        </main>
      </AppShell>
    );
  }

  return (
    <AppShell actions={actions} inert={importId !== null || covered}>
      <main className="editor">
      {!isTailored && (
        <header className="cv-head" inert={importId !== null || covered}>
          <div>
            <h1 className="ui-title">{t("cv.head.title")}</h1>
            <p className="ui-lead">{t("cv.head.line")}</p>
          </div>
          <div className="ui-row">
            <LeaveLink className="ui-btn" to="/cv/export">{t("cvs.export")}</LeaveLink>
            <button type="button" className="ui-btn enrich-open" onClick={() => setPathOpen(true)}>{t("enrich.path.open")}</button>
          </div>
        </header>
      )}
      {questionsWaiting && !covered && !historyOpen && (
        <div className="ui-notice ui-notice--info cv-waiting" role="status" inert={importId !== null}>
          <span>{t("cv.waiting.line")}</span>
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => {
            setQuestionsWaiting(false);
            setPathOpen(true);
          }}>{t("import.start")}</button>
          <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm" onClick={() => setQuestionsWaiting(false)}>{t("cv.waiting.dismiss")}</button>
        </div>
      )}
      {/* While an import is open the whole workspace is inert. While history is open only the page is,
          so a restore can't race the user's typing; the history panel stays usable. */}
      {/* No focus mode on a tailored CV: without the opener, the ✨ bullet and role buttons render nothing. */}
      <FocusOpenProvider value={isTailored ? null : setFocusTarget}>
      <div className="editor-workspace" inert={importId !== null || covered}>
        {wide && !historyOpen && (
          <nav className="cv-outline" aria-label={t("cv.contents.title")}>
            <Overview cv={content} dispatch={dispatch} onFocusField={focusField} opened={opened} onOpen={onOpen} scores={scores} tailored={isTailored} part="contents" onRetry={retry}
              onJump={(key) => pageRef.current?.querySelector(`[data-section="${key}"]`)?.scrollIntoView?.({ behavior: "smooth", block: "start" })} />
          </nav>
        )}
        <div className="stage" ref={pageRef} tabIndex={-1} onFocus={() => setSheet("peek")}>
          {restoreFailed && <p role="alert" className="form-error">{t("history.restoreError")}</p>}
          {notices}
          {historyOpen && preview && (
            <p className="history-notice" role="status">
              {t("history.previewing", { when: whenLabel(preview.createdAt) })}
            </p>
          )}
          {tailored?.toolbar}
          {tailored && !tailored.replacePage && (
            <button type="button" className="secondary tailored-view" onClick={() => {
              clearFocus();
              setShowChanges((v) => !v);
            }}>
              {t(showChanges ? "tailored.editText" : "tailored.showChanges")}
            </button>
          )}
          {tailored?.pageFit && !tailored.replacePage && tailored.pageFit(content, status === "saved")}
          {tailored?.replacePage ?? <div className="editor-page" inert={dialogOpen}>{page}</div>}
        </div>
        {historyOpen ? (
          <HistoryPanel
            canRestore={status === "saved"}
            onClose={closeHistory}
            onPreview={(c, createdAt) => setPreview(c && createdAt ? { content: c, createdAt } : null)}
            onRestore={restore}
          />
        ) : phone ? (
          <BottomSheet state={sheet} onStateChange={setSheet}>
            {panel}
          </BottomSheet>
        ) : (
          panel
        )}
      </div>
      </FocusOpenProvider>
      {!isTailored && (
        <Dialog open={removeOpen} onClose={() => { if (!removing) setRemoveOpen(false); }} title={t("cv.remove.title")}>
          <p>{t("cv.remove.line")}</p>
          <p className="ui-small ui-muted">{t("cv.remove.kept")}</p>
          {removeFailed && <p role="alert" className="ui-notice ui-notice--bad">{t("cv.remove.error")}</p>}
          <div className="ui-dialog-actions">
            <button type="button" className="ui-btn ui-btn--quiet" disabled={removing} onClick={() => setRemoveOpen(false)}>{t("cv.remove.cancel")}</button>
            <button type="button" className="ui-btn ui-btn--danger" disabled={removing} onClick={() => void remove()}>{t("cv.remove.confirm")}</button>
          </div>
        </Dialog>
      )}
      {pathOpen && !focusTarget && !historyOpen && !isTailored && (
        <EnrichFlow cv={content} dispatch={dispatch} waitForSave={waitForSave} roleIds={gradedItems(content).map(({ item }) => item.id)}
          scores={roleScores.scores} onScore={roleScores.put} onClose={closePath} />
      )}
      {/* A whole role to improve gets the six-step run for that role; one bullet (✨) and "Make it stand out" keep the short flow. */}
      {/* A project gets its own short flow instead of the role run. */}
      {focusTarget && isProjectTarget(content, focusTarget) && !historyOpen && !isTailored && (
        <ProjectRun key={focusTarget.roleId} target={focusTarget} cv={content} dispatch={dispatch} waitForSave={waitForSave} onClose={closeFocus} />
      )}
      {focusTarget && !focusTarget.bulletId && focusTarget.mode === "improve" && !isProjectTarget(content, focusTarget) && !historyOpen && !isTailored && (
        <EnrichFlow key={focusTarget.roleId} cv={content} dispatch={dispatch} waitForSave={waitForSave} roleIds={[focusTarget.roleId]}
          scores={roleScores.scores} onScore={roleScores.put} onClose={closeFocus} />
      )}
      {focusTarget && (focusTarget.bulletId || focusTarget.mode !== "improve") && !historyOpen && !isTailored && (
        <FocusMode
          key={`${focusTarget.roleId}:${focusTarget.bulletId ?? ""}`}
          target={focusTarget}
          cv={content}
          dispatch={dispatch}
          scores={roleScores.scores}
          waitForSave={waitForSave}
          onClose={closeFocus}
        />
      )}
      {importScreen}
      </main>
    </AppShell>
  );
}
