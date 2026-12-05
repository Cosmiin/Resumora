import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { gradedItems, type CvContent } from "@resumora/shared";
import { getPreferences, preferencesKey, savePreferences } from "../account/account-api.ts";
import { useAuth } from "../auth/AuthProvider.tsx";
import { t } from "../i18n/t.ts";
import { averageScore, belowTarget, strengthWeights } from "./enrich/EnrichPath.tsx";
import type { RoleScoreState } from "./enrich/useRoleScores.ts";
import { TEMPLATES, type TemplateId } from "./page/templates.ts";
import { SCORED_LIST } from "./edit/lists.ts";
import { roleName } from "./edit/sections/RoleItem.tsx";

/** A CV with nothing in it yet: the flow starts with an upload instead of an empty page. */
export function isBlankCv(cv: CvContent): boolean {
  const { fullName, summary, email, phone, location, website, linkedin, titles } = cv.basics;
  const lists = [cv.experience, cv.education, cv.projects, cv.volunteering, cv.technicalSkills, cv.professionalSkills, cv.unclearSkills,
    cv.languages, cv.certifications, cv.custom, cv.achievements, cv.courses, cv.awards, cv.publications, cv.interests];
  return ![fullName, summary, email, phone, location, website, linkedin, ...titles].some((s) => s.trim()) && lists.every((list) => list.length === 0);
}

/**
 * The template the person's CVs start with (their preference). The base CV page shows it, and choosing another
 * one here saves the preference. Until it has loaded, the page uses the first template.
 */
export function useStartTemplate(enabled: boolean): { template: TemplateId | undefined; choose(id: TemplateId): void; failed: boolean } {
  const key = preferencesKey(useAuth().session?.user.id);
  const client = useQueryClient();
  const preferences = useQuery({ queryKey: key, queryFn: getPreferences, enabled, staleTime: 60_000 });
  const save = useMutation({
    mutationFn: (id: TemplateId) => savePreferences({ defaultTemplate: id }),
    onSuccess: (saved) => client.setQueryData(key, saved),
  });
  return { template: save.isPending ? save.variables : preferences.data?.defaultTemplate, choose: save.mutate, failed: save.isError };
}

type Props = {
  cv: CvContent;
  scores: ReadonlyMap<string, RoleScoreState>;
  template: TemplateId | undefined;
  onTemplate(id: TemplateId): void;
  templateFailed: boolean;
  /** Opens one role's questions. With it, the roles that still have questions are listed with a button each. */
  onAnswer?(roleId: string): void;
};

/** Beside the base CV: its strength, the template its copies start with, and its language. */
export function CvFacts({ cv, scores, template, onTemplate, templateFailed, onAnswer }: Props) {
  const id = useId();
  const items = gradedItems(cv);
  const strength = averageScore(new Map(items.map(({ item }) => {
    const s = scores.get(item.id);
    return [item.id, s?.state === "ready" ? (s.result?.score ?? null) : null];
  })), strengthWeights(cv));
  // Under score/16 a role is waiting while its analysis still has questions; an older score, while it is below the target.
  const waitingItems = items.filter(({ item }) => {
    const s = scores.get(item.id);
    if (s?.state !== "ready") return false;
    const questions = s.result?.analysis?.questions;
    return questions ? questions.length > 0 : belowTarget(s);
  });
  const waiting = waitingItems.length;
  const [all, setAll] = useState(false);
  return (
    <div className="cv-facts">
      <div className="cv-fact">
        <p className="cv-fact-label">{t("enrich.end.strength")}</p>
        <p className="cv-fact-score"><b>{strength ?? "–"}</b>{strength !== null && <small>{t("enrich.end.of100")}</small>}</p>
        <p className="cv-fact-note">
          {strength === null ? t("cv.facts.noScore") : waiting === 0 ? t("cv.facts.clear") : t(waiting === 1 ? "cv.facts.waitingOne" : "cv.facts.waiting", { n: waiting })}
        </p>
        {onAnswer && waiting > 0 && (
          <ul className="cv-fact-todo">
            {(all ? waitingItems : waitingItems.slice(0, 3)).map(({ item, kind }) => {
              const name = roleName(item, SCORED_LIST[kind]);
              return (
                <li key={item.id}>
                  <span>{name}</span>
                  <button type="button" className="ui-btn ui-btn--sm" aria-label={t("cv.facts.answerNamed", { name })} onClick={() => onAnswer(item.id)}>{t("cv.facts.answer")}</button>
                </li>
              );
            })}
          </ul>
        )}
        {onAnswer && !all && waiting > 3 && (
          <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm cv-fact-all" onClick={() => setAll(true)}>{t("cv.facts.showAll", { n: waiting })}</button>
        )}
      </div>
      <div className="cv-fact">
        <label className="cv-fact-label" htmlFor={id}>{t("cv.facts.template")}</label>
        <select className="ui-input" id={id} value={template ?? TEMPLATES[0].id} onChange={(e) => onTemplate(e.target.value as TemplateId)}>
          {TEMPLATES.map((tpl) => <option key={tpl.id} value={tpl.id}>{t(tpl.label)}</option>)}
        </select>
        <p className="cv-fact-hint">{t("cv.facts.templateHint")}</p>
        {templateFailed && <p role="alert" className="cv-fact-error">{t("cv.facts.templateError")}</p>}
      </div>
      <div className="cv-fact">
        <p className="cv-fact-label">{t("cv.facts.language")}</p>
        <p>{t(`cv.facts.language.${cv.locale}`)}</p>
      </div>
    </div>
  );
}
