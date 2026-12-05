import { MARK_VALUE, V2_WEIGHTS, type AskedCriterion, type Experience, type MarkV2, type RoleResult, type V2Criterion } from "@resumora/shared";
import { t } from "../../i18n/t.ts";
import type { WeakMark } from "../edit/BulletList.tsx";

/**
 * How a score/16 result (the six-step enrichment, 5 Dec 2026) shows outside the flow: a line's own gaps instead of a
 * grade, the role's criteria with their marks, and the next step. A result without `analysis` is an older score.
 */

type Analysis = NonNullable<RoleResult["analysis"]>;

const skippedOf = (role: Pick<Experience, "skipped">): readonly string[] => role.skipped ?? [];
/** A criterion still worth a line's tip: not clear yet, not "n/a", and not marked "Nu se aplică" by the person. */
const open = (a: Analysis, role: Pick<Experience, "skipped">, c: "size" | "tools") =>
  !skippedOf(role).includes(c) && a.marks[c].mark !== "clear" && a.marks[c].mark !== "n/a";

/** Each line's own gaps (own work, size, tool) as a mark with its tip; undefined for an older score or no gap. */
export function lineGaps(result: RoleResult, role: Pick<Experience, "skipped">): ReadonlyMap<string, WeakMark> | undefined {
  const a = result.analysis;
  if (!a) return undefined;
  const out = new Map<string, WeakMark>();
  for (const f of a.lines) {
    const tips: string[] = [];
    if (f.own === "vague") tips.push(t("flow.line.what"));
    if (f.size === "no" && open(a, role, "size")) tips.push(t("flow.line.size"));
    if ((f.tool === "generic" || f.tool === "none") && open(a, role, "tools")) tips.push(t("flow.line.tools"));
    // A line that doesn't say what the person did is the weaker one.
    if (tips.length) out.set(f.id, { tip: tips.join(" "), mid: f.own !== "vague" });
  }
  return out.size ? out : undefined;
}

/** The next step of a score/16 result: what its biggest question is about; null when nothing is left to ask. */
export function nextQuestionTip(result: RoleResult): string | null {
  const first = result.analysis?.questions[0]?.parts[0];
  return first ? t(`flow.next.${first.criterion}`) : null;
}

export type CriterionRow = {
  key: V2Criterion;
  label: string;
  state: "yes" | "partly" | "no" | "na";
  /** Why it isn't counted ("Nu se aplică", no tool fits), or the lines a gap points to. */
  note: string | null;
};

const ROW_STATE: Record<MarkV2, CriterionRow["state"]> = { clear: "yes", partial: "partly", missing: "no", "n/a": "na" };

/** The role's five criteria with their marks and, for a gap, the lines it points to ("rândurile 2, 3"). */
export function criterionRows(result: RoleResult, role: Experience): CriterionRow[] {
  const a = result.analysis;
  if (!a) return [];
  const number = new Map(role.bullets.map((b, i) => [b.id, i + 1]));
  return (["what", "result", "tools", "size", "form"] as const).map((key) => {
    const label = t(`flow.explain.${key}`);
    if ((key === "tools" || key === "size") && skippedOf(role).includes(key)) return { key, label, state: "na", note: t("flow.explain.skipped") };
    const mark = a.marks[key];
    const state = ROW_STATE[mark.mark];
    if (state === "na") return { key, label, state, note: t("flow.explain.na") };
    // The result's lines are the ones that show it: the gap has no line to point to.
    const at = key === "result" || state === "yes" ? [] : mark.lines.flatMap((id) => number.get(id) ?? []).sort((x, y) => x - y);
    const note = at.length ? t(at.length === 1 ? "flow.explain.lineOne" : "flow.explain.lines", { list: at.join(", ") }) : null;
    return { key, label, state, note };
  });
}

/**
 * What answering each of a score/16 role's questions could add, per criterion, on the role's 0–100 scale. A question
 * about several criteria shares its gain by what each still misses; a criterion is counted once.
 */
export function gainsByCriterion(result: RoleResult): Map<AskedCriterion, number> {
  const out = new Map<AskedCriterion, number>();
  const a = result.analysis;
  if (!a) return out;
  for (const q of a.questions) {
    const criteria = [...new Set(q.parts.map((p) => p.criterion))].filter((c) => !out.has(c));
    const missing = (c: AskedCriterion) => {
      const mark = a.marks[c].mark;
      return mark === "n/a" ? 0 : V2_WEIGHTS[c] * (1 - MARK_VALUE[mark]);
    };
    const sum = criteria.reduce((s, c) => s + missing(c), 0);
    for (const c of criteria) out.set(c, sum > 0 ? (q.gain * missing(c)) / sum : q.gain / criteria.length);
  }
  return out;
}
