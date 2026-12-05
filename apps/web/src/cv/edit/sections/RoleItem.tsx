import { memo, useCallback, useContext, useMemo, useRef } from "react";
import { CLEAR_AT, MAX_LONG_TEXT, newId, type Bullet, type Experience, type Locale } from "@resumora/shared";
import { t } from "../../../i18n/t.ts";
import type { MessageKey } from "../../../i18n/en.ts";
import { PRESENT } from "../../page/blocks.ts";
import { BulletList, type WeakMark } from "../BulletList.tsx";
import type { CvAction } from "../cvReducer.ts";
import type { RoleList } from "../lists.ts";
import { RoleLinesContext } from "../role-lines.ts";
import { DateField } from "../DateField.tsx";
import { ItemDate } from "../ItemDate.tsx";
import { ItemField } from "../ItemField.tsx";
import { useFocusAfterRender } from "../useFocusAfterRender.ts";
import { AddButton } from "./AddButton.tsx";
import { RemoveButton } from "./RemoveButton.tsx";
import { ScorePill } from "../../enrich/ScorePill.tsx";
import type { RoleScoreState } from "../../enrich/useRoleScores.ts";
import { focusField } from "../focus.ts";
import { lineTip } from "../../enrich/tips.ts";
import { lineGaps } from "../../enrich/analysis-view.ts";
import { useOpenFocus } from "../../enrich/focus-context.ts";

type Props = {
  /** A project also has a link. */
  role: Experience & { url?: string };
  list: RoleList;
  locale: Locale;
  /** This role's score; left out where roles are not scored. */
  score?: RoleScoreState;
  /** The panel is showing this role's tools, so weak bullets get a marker. */
  toolsOpen?: boolean;
  dispatch(a: CvAction): void;
};

type TextField = "title" | "company" | "location" | "description";

/** Labels that differ for a project: its name, and the organisation or context it was for. */
const PROJECT_LABELS: Partial<Record<MessageKey, MessageKey>> = {
  "edit.role.title": "edit.project.title",
  "edit.role.titlePlaceholder": "edit.project.title",
  "edit.role.company": "edit.project.company",
};

/** What a role is called: its title, else its company, else "<Section> role". */
export function roleName(role: Experience, list: RoleList): string {
  return role.title || role.company || t(`edit.role.untitled.${list}`);
}

/**
 * Bullets scored below 75 with the tip for each, once the score matches the text. Under score/16 a line has no grade:
 * it shows its own gaps (own work, size, tool) instead.
 */
function weakBullets(score: RoleScoreState | undefined, role: Experience): ReadonlyMap<string, WeakMark> | undefined {
  if (score?.state !== "ready" || !score.result) return undefined;
  if (score.result.analysis) return lineGaps(score.result, role);
  const weak = score.result.bullets.filter((b) => b.score < CLEAR_AT);
  return weak.length ? new Map(weak.map((b) => [b.id, { tip: lineTip(b), mid: b.score >= 40 }])) : undefined;
}

/** One role on the page. Memoised: typing in one role leaves the others alone. */
export const RoleItem = memo(function RoleItem({ role, list, locale, dispatch, score, toolsOpen }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const focusLater = useFocusAfterRender(root);
  const itemId = role.id;
  const name = roleName(role, list);

  const owner = useMemo(() => ({ list, itemId }), [list, itemId]);
  const remove = useCallback(() => dispatch({ type: "removeItem", list, itemId }), [dispatch, list, itemId]);
  const onPresent = useCallback(
    () => dispatch({ type: "setCurrent", list, itemId, current: true }),
    [dispatch, list, itemId],
  );
  const onEndCommit = useCallback(
    (v: string) => dispatch({ type: "setItemField", list, itemId, field: "endDate", value: v }),
    [dispatch, list, itemId],
  );
  const reopenEnd = useCallback(() => {
    dispatch({ type: "setCurrent", list, itemId, current: false });
    focusLater(`${list}-${itemId}-endDate`);
  }, [dispatch, list, itemId, focusLater]);
  const addBullet = useCallback(() => {
    const id = newId();
    dispatch({ type: "addBullet", owner, newId: id });
    focusLater(`bullet-${id}`);
  }, [dispatch, owner, focusLater]);

  const marks = useMemo(() => (toolsOpen ? weakBullets(score, role) : undefined), [toolsOpen, score, role]);

  // Tailored CV: at most four lines a role (a project has no such rule), and the person's own lines left out of it.
  const lines = useContext(RoleLinesContext);
  const limit = lines && list !== "projects" ? lines : null;
  const full = limit !== null && role.bullets.length >= limit.max;
  const left = limit?.left.get(itemId) ?? [];
  const putBack = useCallback((line: Bullet) => {
    // With its own id, so the line is known again as the person's wording.
    dispatch({ type: "addBullet", owner, newId: line.id });
    dispatch({ type: "setBullet", owner, bulletId: line.id, text: line.text });
  }, [dispatch, owner]);

  const openRole = useCallback(() => {
    if (root.current) focusField(root.current, `${list}-${itemId}-title`);
  }, [list, itemId]);

  const word = (key: MessageKey) => t(list === "projects" ? (PROJECT_LABELS[key] ?? key) : key);
  const field = (f: TextField | "url", label: MessageKey, placeholder: MessageKey, className?: string, multiline?: boolean) => (
    <ItemField
      list={list}
      itemId={itemId}
      field={f}
      value={role[f] ?? ""}
      label={word(label)}
      placeholder={word(placeholder)}
      className={className}
      multiline={multiline}
      maxLength={multiline ? MAX_LONG_TEXT : undefined}
      dispatch={dispatch}
    />
  );

  return (
    <div className="cv-line cv-role" data-item={itemId} ref={root} role="group" aria-label={name}>
      <div className="cv-item-head">
        {field("title", "edit.role.title", "edit.role.titlePlaceholder", "cv-item-title")}
        {score && <ScorePill roleId={itemId} state={score} onOpen={openRole} />}
        {list === "projects" && <DescribeProject projectId={itemId} />}
        <span className="cv-item-dates cv-role-dates">
          <ItemDate
            list={list}
            itemId={itemId}
            field="startDate"
            value={role.startDate}
            locale={locale}
            label={t("edit.role.start")}
            placeholder={t("edit.role.datePlaceholder")}
            dispatch={dispatch}
          />
          <span aria-hidden="true">–</span>
          {role.current ? (
            <button
              type="button"
              className="cv-present"
              aria-label={t("edit.role.present", { present: PRESENT[locale] })}
              onClick={reopenEnd}
            >
              {PRESENT[locale]}
            </button>
          ) : (
            <DateField
              wide
              fieldKey={`${list}-${itemId}-endDate`}
              value={role.endDate}
              locale={locale}
              label={t("edit.role.end")}
              placeholder={t("edit.role.endPlaceholder")}
              onCommit={onEndCommit}
              onPresent={onPresent}
            />
          )}
        </span>
        <RemoveButton name={name} onClick={remove} />
      </div>
      <div className="cv-item-details">
        {field("company", "edit.role.company", "edit.role.company", "cv-item-sub")}
        <span className="sep" aria-hidden="true">
          ·
        </span>
        {field("location", "edit.role.location", "edit.role.locationPlaceholder", "cv-item-sub")}
      </div>
      {list === "projects" && <div className="cv-item-details">{field("url", "edit.project.url", "edit.project.urlPlaceholder", "cv-item-sub")}</div>}
      {/* Only a project has a description: a role or a volunteering role has none (owner, 2 Dec 2026). */}
      {list === "projects" && (
        <div className={role.description ? "cv-role-desc" : "cv-role-desc is-empty"}>
          {field("description", "edit.project.description", "edit.project.descriptionPlaceholder", undefined, true)}
        </div>
      )}
      <BulletList owner={owner} bullets={role.bullets} dispatch={dispatch} ownerName={name} marks={marks} full={full} />
      {full ? <p className="cv-line-limit no-print">{t("tailored.lines.full", { n: limit.max })}</p>
        : <AddButton label={t("edit.add.bullet")} onClick={addBullet} />}
      {left.length > 0 && (
        <details className="cv-left-lines no-print">
          <summary>{t("tailored.lines.left", { n: left.length })}</summary>
          <ul>
            {left.map((line) => (
              <li key={line.id}>
                <span>{line.text}</span>
                <button type="button" className="link" disabled={full} onClick={() => putBack(line)}>{t("tailored.lines.use")}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
});

/** "Improve" beside a project's name: opens the project's own short flow. Editor only (renders nothing elsewhere). */
function DescribeProject({ projectId }: { projectId: string }) {
  const open = useOpenFocus();
  if (!open) return null;
  return (
    <button type="button" className="project-describe ui-btn ui-btn--sm no-print" title={t("enrich.project.open")}
      onClick={() => open({ roleId: projectId, mode: "improve" })}>
      {t("enrich.project.improve")}
    </button>
  );
}
