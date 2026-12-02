import { useId } from "react";
import { CRITERIA, criteriaOf, fellRoles, gradedItems, improvements, strengths, tipOf, type CvContent, type RoleResult } from "@resumora/shared";
import { t } from "../../i18n/t.ts";

type Props = {
  cv: CvContent;
  /** Each role's grades before the round and now. */
  before: readonly RoleResult[];
  after: readonly RoleResult[];
  /** Each role's score before the round and now. */
  rolesBefore: ReadonlyMap<string, number | null>;
  rolesNow: ReadonlyMap<string, number | null>;
  /** Another round of questions, and how many it would ask. */
  onMore?(): void;
  more?: number;
};

/**
 * What the person learns from an enrichment round, from the grades the scoring already gave each line (no model
 * call): what the number is made of, how the lines stand on each of the five checks before and after, the lines that
 * improved most with a recruiter's reason each, what the CV does well, and one tip with the line to work on. A role
 * that ended lower is named and leads into the questions that raise it.
 */
export function Learned({ cv, before, after, rolesBefore, rolesNow, onMore, more = 0 }: Props) {
  const id = useId();
  const now = criteriaOf(after);
  const was = criteriaOf(before);
  const improved = before.length > 0 ? improvements(before, after, cv) : [];
  const strong = now ? strengths(now) : [];
  const tip = tipOf(after, cv);
  const titles = new Map(gradedItems(cv).map(({ item }) => [item.id, item.title.trim()]));
  const fell = fellRoles(rolesBefore, rolesNow);

  return <div className="ln">
    {fell.length > 0 && <div className="ui-notice ln-fell" role="note">
      {fell.map((item) => <p key={item.roleId}><b>{t("enrich.learned.fell", { role: titles.get(item.roleId) || t("enrich.path.end.thisRole"), from: item.from, to: item.to })}</b></p>)}
      <p className="ui-small">{t(onMore && more > 0 ? "enrich.learned.fellMore" : "enrich.learned.fellEdit")}</p>
      {onMore && more > 0 && <p><button type="button" className="ui-btn ui-btn--sm" onClick={onMore}>
        {more === 1 ? t("enrich.learned.raiseOne") : t("enrich.learned.raise", { n: more })}</button></p>}
    </div>}
    <section aria-labelledby={`${id}-made`}>
      <h3 className="ln-title" id={`${id}-made`}>{t("enrich.learned.made")}</h3>
      <p>{t("enrich.learned.made1")}</p>
      <p>{t("enrich.learned.made2")}</p>
    </section>
    {now && <section aria-labelledby={`${id}-checks`}>
      <h3 className="ln-title" id={`${id}-checks`}>{t("enrich.learned.checks")}</h3>
      <ul className="ln-checks" aria-labelledby={`${id}-checks`}>
        {CRITERIA.map((criterion) => {
          const from = was?.[criterion];
          const moved = from !== undefined && from !== now[criterion];
          return <li key={criterion} className={moved ? (now[criterion] > from ? "is-up" : "is-down") : undefined}>
            <span>{t(`enrich.explain.check.${criterion}`)}</span>{" "}
            <b>{moved ? `${from}% → ${now[criterion]}%` : `${now[criterion]}%`}</b>
          </li>;
        })}
      </ul>
    </section>}
    {improved.length > 0 && <section aria-labelledby={`${id}-improved`}>
      <h3 className="ln-title" id={`${id}-improved`}>{t("enrich.learned.improved")}</h3>
      <ul className="ln-lines" aria-labelledby={`${id}-improved`}>
        {improved.map((item) => <li key={`${item.roleId}/${item.bulletId}`}>
          <p className="ln-line">“{item.text}”</p>
          <p className="ui-small"><b>{item.from === null ? t("enrich.learned.newLine") : `${item.from} → ${item.to}`}</b>{" · "}{t(`enrich.learned.why.${item.criterion}`)}</p>
        </li>)}
      </ul>
    </section>}
    {strong.length > 0 && <section aria-labelledby={`${id}-well`}>
      <h3 className="ln-title" id={`${id}-well`}>{t("enrich.learned.well")}</h3>
      {strong.map((criterion) => <p key={criterion}>{t(`enrich.learned.strong.${criterion}`)}</p>)}
    </section>}
    {tip && <section aria-labelledby={`${id}-tip`}>
      <h3 className="ln-title" id={`${id}-tip`}>{t("enrich.learned.tip")}</h3>
      <p>{t(`enrich.learned.do.${tip.criterion}`)}</p>
      <p className="ln-line">“{tip.text}”</p>
    </section>}
  </div>;
}
