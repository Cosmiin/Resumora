import { useId } from "react";
import { Link } from "react-router";
import { keywordInsights, raiseSteps, scoredItems, type CvContent, type JobExtraction, type KeywordInsight, type MatchScore, type RaiseStep } from "@resumora/shared";
import { t } from "../i18n/t.ts";
import { roleName } from "./ChangesList.tsx";

/** The parts of the CV a missing language, diploma or certificate is written in, where the editor can open. */
export type CvPart = "languages" | "education" | "certifications";

type Props = {
  base: MatchScore | null; final: MatchScore; job: JobExtraction; cv: CvContent;
  /** The tailored CV's editor opened at that part; without it the list has no links. */
  partLink?(part: CvPart): string;
  /** Opens the questions with the answers given: offered under the skills and experience still missing. */
  onAnswers?(): void;
};

/** How many of the ad's lines the short reading names. */
const NAMED = 3;
const line = (text: string) => text.trim().replace(/[.;:]+$/, "");

/** What is still missing, grouped by where it is fixed (design 6.12), in this order. */
const GROUPS = ["languages", "studies", "skills", "keywords"] as const;
const groupOf = (step: RaiseStep): (typeof GROUPS)[number] => (step.need === "keyword" ? "keywords"
  : step.category === "language" ? "languages"
  : step.category === "education" || step.category === "certification" ? "studies" : "skills");
const partOf = (step: RaiseStep): CvPart | null => (step.need === "keyword" ? null
  : step.category === "language" ? "languages" : step.category === "education" ? "education"
  : step.category === "certification" ? "certifications" : null);

/**
 * What the person learns from this tailoring, from what the pipeline already worked out (no model call): what the ad
 * asks for in a few lines, where the CV shows each of the ad's keywords, and what would raise the match, grouped by
 * where it is fixed, each step with the points the score's own formula gives for it.
 */
export function Insights({ base, final, job, cv, partLink, onAnswers }: Props) {
  const id = useId();
  const named = (kind: "must" | "nice") => {
    const all = job.requirements.filter((requirement) => requirement.kind === kind).map((requirement) => line(requirement.text)).filter(Boolean);
    const list = all.slice(0, NAMED).join("; ");
    return all.length > NAMED ? t("tailor.learn.andMore", { list, n: all.length - NAMED }) : list;
  };
  const musts = named("must");
  const nices = named("nice");
  const keywords = keywordInsights(base, final, cv);
  const steps = raiseSteps(final, job);
  const roles = new Map(scoredItems(cv).map(({ item }) => [item.id, roleName(item) || t("tailor.role.untitled")]));
  const where = (keyword: KeywordInsight) => {
    const place = keyword.place;
    const at = !place ? null : place.kind === "role" ? t("tailor.learn.inRole", { role: roles.get(place.roleId) ?? t("tailor.role.untitled") })
      : t(place.kind === "skills" ? "tailor.learn.inSkills" : place.kind === "summary" ? "tailor.learn.inSummary" : "tailor.learn.onCv");
    if (keyword.state === "missing") return t("tailor.learn.notOn");
    return keyword.state === "partly" ? t("tailor.learn.partly", { where: at ?? t("tailor.learn.onCv") }) : at ?? t("tailor.learn.onCv");
  };
  const need = (step: RaiseStep) => t(step.need === "must" ? "tailor.learn.must" : step.need === "nice" ? "tailor.learn.nice" : "tailor.learn.keyword");
  // What to do names the place on the CV: a language goes under Languages, a diploma or certificate under Education.
  const todo = (step: RaiseStep) => t(step.state === "guess" ? "tailor.learn.doGuess"
    : step.category === "language" ? "tailor.learn.doLanguage"
    : step.category === "education" || step.category === "certification" ? "tailor.learn.doEducation"
    : step.state === "missing" ? "tailor.learn.doMissing" : "tailor.learn.doPartly");

  return <div className="ui-sheet ui-stack tailor-learn">
    {(musts || nices || job.seniority !== "unknown") && <section aria-labelledby={`${id}-asks`} className="ui-stack ui-stack--s">
      <h2 className="ui-heading" id={`${id}-asks`}>{t("tailor.learn.asks")}</h2>
      {musts && <p>{t("tailor.learn.musts", { list: musts })}</p>}
      {nices && <p>{t("tailor.learn.nices", { list: nices })}</p>}
      {job.seniority !== "unknown" && <p>{t("tailor.learn.level", { level: t(`job.seniority.${job.seniority}`) })}</p>}
    </section>}
    {keywords.length > 0 && <section aria-labelledby={`${id}-words`} className="ui-stack ui-stack--s">
      <h2 className="ui-heading" id={`${id}-words`}>{t("tailor.learn.words")}</h2>
      <ul className="tailor-words" aria-labelledby={`${id}-words`}>
        {keywords.map((keyword) => <li key={keyword.word} className={`is-${keyword.state}`}>
          <b>{keyword.word}</b> <span className="ui-small ui-muted">{where(keyword)}</span>
          {keyword.added && <> <span className="ui-pill ui-pill--good">{t("tailor.learn.added")}</span></>}
        </li>)}
      </ul>
    </section>}
    <section aria-labelledby={`${id}-raise`} className="ui-stack ui-stack--s">
      <h2 className="ui-heading" id={`${id}-raise`}>{t("tailor.learn.raise")}</h2>
      {steps.length === 0 ? <p>{t("tailor.learn.raiseNone")}</p> : <>
        <p className="ui-small ui-muted">{t("tailor.learn.raiseLead")}</p>
        {GROUPS.map((group) => {
          const listed = steps.filter((step) => groupOf(step) === group);
          return listed.length > 0 && <section key={group} aria-labelledby={`${id}-${group}`} className="ui-stack ui-stack--s">
            <h3 className="ui-label" id={`${id}-${group}`}>{t(`tailor.learn.group.${group}`)}</h3>
            <ol className="tailor-raise">
              {listed.map((step) => {
                const part = partOf(step);
                return <li key={step.ref}>
                  {step.points > 0 && <><span className="tailor-points">+{step.points}</span>{" "}</>}
                  <span className="ui-stack ui-stack--s">
                    <span><b>{step.text}</b> <span className="ui-pill">{need(step)}</span></span>
                    <span className="ui-small ui-muted">{todo(step)}</span>
                    {part && partLink && <span className="ui-small"><Link to={partLink(part)}>{t(`tailor.learn.open.${part}`)}</Link></span>}
                  </span>
                </li>;
              })}
            </ol>
            {group === "skills" && onAnswers
              && <p><button type="button" className="ui-btn ui-btn--sm" onClick={onAnswers}>{t("tailor.done.changeAnswers")}</button></p>}
          </section>;
        })}
      </>}
    </section>
  </div>;
}
