// The person's level, read from their roles' dates and titles by code (design 2026-12-09, 6.3.3): the model is not
// asked, so the same CV always gets the same level.
import type { Experience } from "./cv.ts";
import type { JobExtraction } from "./jobs.ts";
import { hasTerm } from "./terms.ts";

type DatedRole = Pick<Experience, "startDate" | "endDate" | "current">;
type TitledRole = DatedRole & Pick<Experience, "title">;

/** A month as one number (year × 12 + month − 1): "2020" alone is January for a start, December for an end. */
const monthOf = (date: string, end: boolean): number | null => {
  const match = /^(\d{4})(?:-(\d{2}))?$/.exec(date);
  if (!match) return null;
  return Number(match[1]) * 12 + (match[2] ? Number(match[2]) - 1 : end ? 11 : 0);
};
const monthOfDay = (day: Date) => day.getUTCFullYear() * 12 + day.getUTCMonth();

/** A role's months, first and last included; a current role, or one with no end date, ends this month. */
function span(role: DatedRole, today: Date): [number, number] | null {
  const start = monthOf(role.startDate, false);
  if (start === null) return null;
  const end = role.current || !role.endDate ? monthOfDay(today) : monthOf(role.endDate, true);
  return end === null || end < start ? null : [start, end];
}

/** Years of work in these roles, each month counted once where roles overlap. Null when no role has a start date. */
export function workYears(experience: readonly DatedRole[], today: Date): number | null {
  const spans = experience.map((role) => span(role, today)).filter((value): value is [number, number] => value !== null).sort((a, b) => a[0] - b[0]);
  if (spans.length === 0) return null;
  let months = 0;
  let last = -Infinity;
  for (const [start, end] of spans) {
    const from = Math.max(start, last + 1);
    if (end >= from) months += end - from + 1;
    last = Math.max(last, end);
  }
  return months / 12;
}

const INTERN_WORDS = ["intern", "internship", "trainee", "stagiar", "stagiara", "practicant", "practicanta"];
const LEAD_WORDS = ["lead", "leader", "head", "director", "directoare", "manager", "chief", "principal", "sef", "sefa", "coordonator", "coordonatoare"];
const titled = (title: string, words: readonly string[]) => words.some((word) => hasTerm(title, word));

/**
 * The level the roles show: unknown without a dated role; under a year, intern when every dated role is an internship
 * and junior otherwise; junior under 3 years, mid under 6, senior from 6, and lead from 6 when a role that ended within
 * the last five years (or goes on) has a leading title.
 */
export function seniorityOf(experience: readonly TitledRole[], today: Date): JobExtraction["seniority"] {
  const years = workYears(experience, today);
  if (years === null) return "unknown";
  const dated = experience.filter((role) => span(role, today) !== null);
  if (years < 1) return dated.every((role) => titled(role.title, INTERN_WORDS)) ? "intern" : "junior";
  if (years < 3) return "junior";
  if (years < 6) return "mid";
  const recent = monthOfDay(today) - 60;
  return dated.some((role) => span(role, today)![1] >= recent && titled(role.title, LEAD_WORDS)) ? "lead" : "senior";
}
