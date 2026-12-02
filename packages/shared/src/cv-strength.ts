// What the person learns after an enrichment round, worked out from the grades the scoring already gave each line
// (no model call): how the CV stands on each of the five checks before and after, which lines gained the most and on
// what, what the CV is strong on, one tip, and the roles whose score ended lower.
import { scoredItems, type CvContent } from "./cv.ts";
import { WEIGHTS, type Grade, type RoleResult } from "./enrich.ts";

/** The five checks every line is graded on, in the order they are shown. */
export const CRITERIA = ["contribution", "clarity", "specificity", "impact", "concise"] as const;
export type Criterion = (typeof CRITERIA)[number];
export type Criteria = Record<Criterion, number>;

/** From this share a check counts as a strength of the CV. */
export const STRONG_SHARE = 80;
const WORTH: Record<Grade, number> = { missing: 0, partial: 0.5, specific: 1 };
type Line = RoleResult["bullets"][number];
/** A result older than the length check has no grade for it: it reads as short enough, as the score does. */
const gradeOf = (line: Line, criterion: Criterion): Grade => line[criterion] ?? "specific";

/** Per check, the share (0–100) of the points the graded lines earn on it. Null when no line is graded. */
export function criteriaOf(results: readonly RoleResult[]): Criteria | null {
  const lines = results.flatMap((result) => result.bullets);
  if (lines.length === 0) return null;
  const share = (criterion: Criterion) => Math.round(100 * lines.reduce((sum, line) => sum + WORTH[gradeOf(line, criterion)], 0) / lines.length);
  return { contribution: share("contribution"), clarity: share("clarity"), specificity: share("specificity"), impact: share("impact"), concise: share("concise") };
}

export type Improvement = {
  roleId: string; bulletId: string;
  /** The line as the CV has it now. */
  text: string;
  /** The line's score before the round; null for a line the round added. */
  from: number | null;
  to: number;
  /** The check that moved it most (for a new line: the strongest thing it shows). */
  criterion: Criterion;
};

/** What a recruiter looks for first in a line that is new: a result, then specifics, then what the person did. */
const NEW_LINE_ORDER: Criterion[] = ["impact", "specificity", "contribution", "clarity", "concise"];

/**
 * The lines that gained the most in this round, the biggest gain first: a line whose score rose, with the check that
 * rose most (by the score's own weights), and a line the round added, with the strongest thing it shows. Only lines
 * still on the CV.
 */
export function improvements(before: readonly RoleResult[], after: readonly RoleResult[], cv: CvContent, most = 3): Improvement[] {
  const texts = new Map<string, string>(scoredItems(cv).flatMap(({ item }) => item.bullets.map((bullet): [string, string] => [`${item.id}/${bullet.id}`, bullet.text.trim()])));
  const old = new Map<string, RoleResult["bullets"][number]>(before.flatMap((result) => result.bullets.map((line): [string, RoleResult["bullets"][number]] => [`${result.roleId}/${line.id}`, line])));
  const known = new Set(before.map((result) => result.roleId));
  const found = after.flatMap((result) => result.bullets.flatMap((line): (Improvement & { gain: number })[] => {
    const key = `${result.roleId}/${line.id}`;
    const text = texts.get(key);
    if (!text) return [];
    const was = old.get(key);
    if (!was) {
      // A line of a role that had no score before is not known to be new.
      if (!known.has(result.roleId)) return [];
      const criterion = NEW_LINE_ORDER.find((item) => gradeOf(line, item) === "specific") ?? NEW_LINE_ORDER.find((item) => gradeOf(line, item) === "partial");
      return criterion && line.score > 0 ? [{ roleId: result.roleId, bulletId: line.id, text, from: null, to: line.score, criterion, gain: line.score }] : [];
    }
    if (line.score <= was.score) return [];
    const rise = (criterion: Criterion) => WEIGHTS[criterion] * (WORTH[gradeOf(line, criterion)] - WORTH[gradeOf(was, criterion)]);
    const criterion = [...CRITERIA].sort((a, b) => rise(b) - rise(a))[0]!;
    return rise(criterion) > 0 ? [{ roleId: result.roleId, bulletId: line.id, text, from: was.score, to: line.score, criterion, gain: line.score - was.score }] : [];
  }));
  return found.sort((a, b) => b.gain - a.gain).slice(0, most).map(({ gain: _gain, ...item }) => item);
}

/** The checks the CV is strong on (a share of STRONG_SHARE or more), the strongest first, two at most. */
export function strengths(criteria: Criteria): Criterion[] {
  return CRITERIA.filter((criterion) => criteria[criterion] >= STRONG_SHARE).sort((a, b) => criteria[b] - criteria[a]).slice(0, 2);
}

export type Tip = { criterion: Criterion; roleId: string; bulletId: string; text: string };

/**
 * One tip: the check the CV is weakest on, and the line to work on for it. That is the line that lacks the check most
 * and is otherwise the strongest: one fact away from a line that has everything. Null when every line has every check.
 */
export function tipOf(results: readonly RoleResult[], cv: CvContent): Tip | null {
  const criteria = criteriaOf(results);
  if (!criteria) return null;
  const texts = new Map(scoredItems(cv).flatMap(({ item }) => item.bullets.map((bullet) => [`${item.id}/${bullet.id}`, bullet.text.trim()] as const)));
  for (const criterion of [...CRITERIA].sort((a, b) => criteria[a] - criteria[b])) {
    const lacking = results.flatMap((result) => result.bullets.map((line) => ({ roleId: result.roleId, line, text: texts.get(`${result.roleId}/${line.id}`) ?? "" })))
      .filter((item) => item.text && gradeOf(item.line, criterion) !== "specific")
      .sort((a, b) => WORTH[gradeOf(a.line, criterion)] - WORTH[gradeOf(b.line, criterion)] || b.line.score - a.line.score);
    if (lacking[0]) return { criterion, roleId: lacking[0].roleId, bulletId: lacking[0].line.id, text: lacking[0].text };
  }
  return null;
}

/** The roles whose score ended lower than it was before the round. */
export function fellRoles(before: ReadonlyMap<string, number | null>, now: ReadonlyMap<string, number | null>): { roleId: string; from: number; to: number }[] {
  return [...now].flatMap(([roleId, to]) => {
    const from = before.get(roleId) ?? null;
    return from !== null && to !== null && to < from ? [{ roleId, from, to }] : [];
  });
}
