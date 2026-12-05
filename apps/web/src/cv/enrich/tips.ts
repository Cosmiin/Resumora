import type { AtsTip, Issue, RoleResult } from "@resumora/shared";
import { t } from "../../i18n/t.ts";
import { nextQuestionTip } from "./analysis-view.ts";

/** The model's tip for a bullet, or the plain tip for its issue when the model gave none. */
export function issueTip(issue: Issue, tip: string | null): string {
  return tip && tip.trim() ? tip : t(`enrich.tips.issue.${issue}`);
}

type Line = RoleResult["bullets"][number];

/**
 * A line that only says numbers an earlier line already holds (score/15) is told where they are, in place of the tip
 * that asks for a result. Any other line: its own tip.
 */
function tipOf(issue: Issue, tip: string | null, said: Line["said"]): string {
  return said && issue === "impact" ? t("enrich.tips.said", { number: said.text, line: said.line }) : issueTip(issue, tip);
}

export const lineTip = (bullet: Line): string => tipOf(bullet.issue, bullet.tip, bullet.said);

/** The tip of a role's next step, which knows from its line whether the line says a number again. Under score/16: what its biggest question is about. */
export function nextStepTip(result: RoleResult): string | null {
  if (result.analysis) return nextQuestionTip(result);
  const next = result.nextStep;
  return next ? tipOf(next.issue, next.tip, result.bullets.find((b) => b.id === next.bulletId)?.said) : null;
}

export const atsTipText = (key: AtsTip): string => t(`enrich.tips.ats.${key}`);
