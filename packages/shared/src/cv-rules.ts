import { z } from "zod";
import type { Bullet, CvContent, Experience } from "./cv.ts";
import type { JobExtraction } from "./jobs.ts";
import type { MatchLabel } from "./tailor.ts";

/**
 * The hard rules of a CV that goes out (owner, 2 Dec 2026): a role shows one to four lines, a Romanian CV uses the
 * comma-below letters, and what is left out to fit is chosen by relevance. All of it is worked out here, in code, from
 * what the job reading and the match score already hold: no model call decides it.
 */
export const MAX_ROLE_BULLETS = 4;
export const MIN_ROLE_BULLETS = 1;
/** The 2-page fit never leaves out the newest roles: this many always stay. */
export const KEEP_ROLES = 3;

/** The lists whose items are roles with lines: jobs and volunteering. Projects have their own shape (two lines). */
export type RoleList = "experience" | "volunteering";
const ROLE_LISTS: readonly RoleList[] = ["experience", "volunteering"];
const written = (bullet: Bullet) => bullet.text.trim() !== "";

export type BulletIssue = { roleId: string; list: RoleList; lines: number; issue: "none" | "many" };

/** The roles that break the rule: no line with text, or more than `max`. Empty when the CV is fine. */
export function bulletIssues(cv: Pick<CvContent, RoleList>, max = MAX_ROLE_BULLETS): BulletIssue[] {
  return ROLE_LISTS.flatMap((list) => cv[list].flatMap((role): BulletIssue[] => {
    const lines = role.bullets.filter(written).length;
    if (lines < MIN_ROLE_BULLETS) return [{ roleId: role.id, list, lines, issue: "none" }];
    return lines > max ? [{ roleId: role.id, list, lines, issue: "many" }] : [];
  }));
}

// Romanian: ş ţ (cedilla, the old encodings) are always ș ț (comma below). Written as escapes so no editor mixes them up.
const CEDILLA: Record<string, string> = { "ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț" };
const COMMA_BELOW: Record<string, string> = { s: "ș", t: "ț", S: "Ș", T: "Ț" };
const CEDILLA_ANY = /[şţŞŢ]|[sStT]̧/;

/** True when the text holds a cedilla s or t, which Romanian never uses. */
export const hasCedilla = (text: string): boolean => CEDILLA_ANY.test(text);

/** The text with every cedilla s and t as its comma-below letter (also when written as a letter and a combining mark). */
export function romanianDiacritics(text: string): string {
  return text.replace(/([sStT])̧/g, (_, letter: string) => COMMA_BELOW[letter]!).replace(/[şţŞŢ]/g, (letter) => CEDILLA[letter]!);
}

/**
 * A Romanian CV with its prose in comma-below letters: lines, summaries, job titles, skills, descriptions. Names stay
 * as they are written (a person, an employer, a school, a project, an award can be Turkish and really have a cedilla).
 * The same object comes back when nothing changed, or when the CV is not Romanian. `language`: the language the CV is
 * written in, when that is not its locale (a copy tailored into Romanian from an English CV).
 */
export function fixDiacritics(cv: CvContent, language: string = cv.locale): CvContent {
  if (language !== "ro") return cv;
  let changed = false;
  const fix = (text: string) => {
    if (!hasCedilla(text)) return text;
    changed = true;
    return romanianDiacritics(text);
  };
  const lines = <T extends Bullet>(bullets: T[]): T[] => bullets.map((bullet) => ({ ...bullet, text: fix(bullet.text) }));
  const optional = (bullets: Bullet[] | undefined) => (bullets ? { bullets: lines(bullets) } : {});
  const role = <T extends Experience>(item: T): T => ({ ...item, title: fix(item.title), description: fix(item.description), bullets: lines(item.bullets) });
  const named = <T extends { name: string }>(item: T): T => ({ ...item, name: fix(item.name) });
  const next: CvContent = {
    ...cv,
    basics: { ...cv.basics, titles: cv.basics.titles.map(fix), summary: fix(cv.basics.summary) },
    experience: cv.experience.map(role),
    volunteering: cv.volunteering.map(role),
    // A project's title is its name: only its description and lines are prose.
    projects: cv.projects.map((item) => ({ ...item, description: fix(item.description), bullets: lines(item.bullets) })),
    education: cv.education.map((item) => ({ ...item, degree: fix(item.degree), field: fix(item.field), notes: fix(item.notes) })),
    technicalSkills: cv.technicalSkills.map(named),
    professionalSkills: cv.professionalSkills.map(named),
    unclearSkills: cv.unclearSkills.map(named),
    languages: cv.languages.map((item) => ({ ...item, name: fix(item.name), level: fix(item.level) })),
    achievements: lines(cv.achievements),
    awards: cv.awards.map((item) => ({ ...item, description: fix(item.description), ...optional(item.bullets) })),
    courses: cv.courses.map((item) => ({ ...item, ...optional(item.bullets) })),
    publications: cv.publications.map((item) => ({ ...item, ...optional(item.bullets) })),
    interests: cv.interests.map((item) => ({ ...named(item), ...optional(item.bullets) })),
    custom: cv.custom.map((item) => ({ ...item, title: fix(item.title), details: fix(item.details) })),
  };
  return changed ? next : cv;
}

/** Lower case, without accents: "Raportare financiară" and "raportare financiara" are the same words. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
const wordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
/** True when `term` stands in `text` as a whole word or phrase: "java" is not in "javascript". Both folded. */
function hasTerm(text: string, term: string): boolean {
  if (!term) return false;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    if (!wordChar(text[at - 1]) && !wordChar(text[at + term.length])) return true;
  }
  return false;
}
/** Words every ad uses, which say nothing about one line's fit (English and Romanian, folded). */
const GENERIC = new Set(("experience experienta years year knowledge cunostinte skills skill abilitati ability strong good excellent foarte bune work working"
  + " lucru with pentru care este including minimum minim least nivel level using capacitate capacitatea have must will that this your from into"
  + " within across such other related relevant similar required preferred domeniu domeniul cadrul privind precum prin")
  .split(" "));
const significant = (text: string) => [...new Set(fold(text).match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((word) => !GENERIC.has(word));

export type RelevanceInput = {
  /** The job as read from the ad: its ranked keywords and its requirements. Without it only the line itself counts. */
  job?: Pick<JobExtraction, "keywords" | "requirements"> | null;
  /** A match score of this CV: a line it quoted as evidence carries a requirement or keyword, and is kept first. */
  score?: { labels: MatchLabel[] } | null;
  /** Each line's own grade (0–100) from the CV strength scoring, when known. */
  strength?: ReadonlyMap<string, number>;
};

/**
 * How much each line of a role matters for the job, as one number per line id (higher = kept longer). In order of
 * weight: a line the match score quoted as evidence (most for a must-have), the ad's keywords it names (the first
 * keywords count most), the words it shares with a requirement, its own strength, a number in it, and its place in
 * the role (earlier first, the tie-break).
 */
export function relevance(cv: Pick<CvContent, "experience" | "volunteering" | "projects">, input: RelevanceInput = {}): Map<string, number> {
  const keywords = (input.job?.keywords ?? []).map(fold).filter(Boolean);
  const requirements = (input.job?.requirements ?? []).map((requirement) => ({ must: requirement.kind === "must", words: significant(requirement.text) }));
  const evidence = (input.score?.labels ?? []).flatMap((label) => {
    if (label.status === "missing" || !label.evidence) return [];
    const requirement = label.kind === "requirement" ? input.job?.requirements[Number(label.ref.slice(1))] : undefined;
    const weight = label.kind === "keyword" ? 8 : requirement?.kind === "nice" ? 12 : 20;
    return label.evidence.split(" | ").map((part) => part.trim()).filter(Boolean).map((part) => ({ part, weight }));
  });
  const rank = new Map<string, number>();
  for (const role of [...cv.experience, ...cv.volunteering, ...cv.projects]) {
    role.bullets.forEach((bullet, index) => {
      const text = fold(bullet.text);
      const words = new Set(text.match(/[\p{L}\p{N}]{4,}/gu) ?? []);
      let value = 0;
      for (const { part, weight } of evidence) if (bullet.text.includes(part)) value += weight;
      keywords.forEach((term, at) => { if (hasTerm(text, term)) value += 10 * (1 - at / (2 * keywords.length)); });
      for (const requirement of requirements) {
        const shared = requirement.words.filter((word) => words.has(word)).length;
        const share = requirement.words.length ? shared / requirement.words.length : 0;
        if (shared >= 2 || share >= 0.5) value += (requirement.must ? 3 : 1.5) * share;
      }
      value += ((input.strength?.get(bullet.id) ?? 0) / 100) * 4;
      if (/\d/.test(bullet.text)) value += 2;
      value += 1 - index / Math.max(1, role.bullets.length);
      rank.set(bullet.id, value);
    });
  }
  return rank;
}

export type CutLine = { list: RoleList; roleId: string; bullet: Bullet; index: number };

/**
 * The CV with at most `max` lines in every role and volunteering role: the most relevant ones, in the order the person
 * wrote them (lines of equal relevance: the earlier ones). `cut` lists what was left out, each with the place it had.
 * The same object comes back when no role is over the limit.
 */
export function capBullets(cv: CvContent, rank: ReadonlyMap<string, number>, max = MAX_ROLE_BULLETS): { cv: CvContent; cut: CutLine[] } {
  const cut: CutLine[] = [];
  const capped = (list: RoleList): Experience[] => cv[list].map((role) => {
    const lines = role.bullets.map((bullet, index) => ({ bullet, index })).filter(({ bullet }) => written(bullet));
    if (lines.length <= max) return role;
    const keep = new Set([...lines].sort((a, b) => (rank.get(b.bullet.id) ?? 0) - (rank.get(a.bullet.id) ?? 0) || a.index - b.index)
      .slice(0, max).map(({ bullet }) => bullet.id));
    for (const { bullet, index } of lines) if (!keep.has(bullet.id)) cut.push({ list, roleId: role.id, bullet, index });
    return { ...role, bullets: role.bullets.filter((bullet) => keep.has(bullet.id)) };
  });
  const experience = capped("experience");
  const volunteering = capped("volunteering");
  return cut.length === 0 ? { cv, cut } : { cv: { ...cv, experience, volunteering }, cut };
}

/** A lighter section whose items the fit can leave out, as a last resort. */
const ITEM_SECTIONS = ["interests", "publications", "courses", "awards", "volunteering", "projects"] as const;
type ItemSection = (typeof ITEM_SECTIONS)[number];
/** One thing left out so the CV fits two pages. */
export const ShortenStepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("line"), list: z.enum(["experience", "volunteering"]), roleId: z.string(), bulletId: z.string() }),
  z.object({ kind: z.literal("role"), roleId: z.string() }),
  z.object({ kind: z.literal("summary"), text: z.string() }),
  z.object({ kind: z.literal("item"), section: z.enum(ITEM_SECTIONS), id: z.string() }),
]);
export type ShortenStep = z.infer<typeof ShortenStepSchema>;

/** Current role first, then by the latest end (or start) date. */
function newestFirst(roles: readonly Experience[]): Experience[] {
  return [...roles].sort((a, b) => Number(b.current) - Number(a.current)
    || (b.endDate || b.startDate).localeCompare(a.endDate || a.startDate) || b.startDate.localeCompare(a.startDate));
}

/**
 * Everything the 2-page fit may leave out, in the order it does so (the owner's order): the least relevant lines first
 * (at equal relevance an older role's before a newer one's, a later line before an earlier one; a role never goes
 * below one line), then the oldest roles (the newest `KEEP_ROLES` always stay), then the summary cut to its first two
 * sentences, and only then the lighter sections' items from the end (interests, publications, courses, awards,
 * volunteering, projects). The fit applies as few of them as it needs, from the start of the list.
 */
export function shortenSteps(cv: CvContent, rank: ReadonlyMap<string, number>): ShortenStep[] {
  const steps: ShortenStep[] = [];
  const newest = newestFirst(cv.experience);
  // A role's age: 0 for the newest job; volunteering counts as older than every job.
  const age = new Map<string, number>([...newest.map((role, i) => [role.id, i] as const),
    ...cv.volunteering.map((role, i) => [role.id, newest.length + i] as const)]);
  const pool = ROLE_LISTS.flatMap((list) => cv[list].flatMap((role) => role.bullets.map((bullet, index) => ({ list, roleId: role.id, bullet, index }))
    .filter(({ bullet }) => written(bullet))));
  const left = new Map<string, number>();
  for (const line of pool) left.set(line.roleId, (left.get(line.roleId) ?? 0) + 1);
  const open = new Set(pool);
  type Line = (typeof pool)[number];
  /** Negative when `a` goes before `b`: less relevant, then from an older role, then later in its role. */
  const order = (a: Line, b: Line) => (rank.get(a.bullet.id) ?? 0) - (rank.get(b.bullet.id) ?? 0)
    || age.get(b.roleId)! - age.get(a.roleId)! || b.index - a.index;
  for (;;) {
    let next: Line | undefined;
    for (const line of open) {
      if (left.get(line.roleId)! <= MIN_ROLE_BULLETS) continue;
      if (!next || order(line, next) < 0) next = line;
    }
    if (!next) break;
    open.delete(next);
    left.set(next.roleId, left.get(next.roleId)! - 1);
    steps.push({ kind: "line", list: next.list, roleId: next.roleId, bulletId: next.bullet.id });
  }
  for (const role of newest.slice(KEEP_ROLES).reverse()) steps.push({ kind: "role", roleId: role.id });
  const sentences = cv.basics.summary.trim().split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 2) steps.push({ kind: "summary", text: sentences.slice(0, 2).join(" ") });
  for (const section of ["interests", "publications", "courses", "awards"] as const) {
    for (const item of [...cv[section]].reverse()) if (!item.hidden) steps.push({ kind: "item", section, id: item.id });
  }
  for (const section of ["volunteering", "projects"] as const) {
    for (const item of [...cv[section]].reverse()) steps.push({ kind: "item", section, id: item.id });
  }
  return steps;
}

/** The CV with these steps applied: a new object, the one given is left alone. Lighter items are hidden, not deleted. */
export function applyShorten(cv: CvContent, steps: readonly ShortenStep[]): CvContent {
  if (steps.length === 0) return cv;
  const lines = new Set(steps.flatMap((step) => (step.kind === "line" ? [step.bulletId] : [])));
  const roles = new Set(steps.flatMap((step) => (step.kind === "role" ? [step.roleId] : [])));
  const items = new Set(steps.flatMap((step) => (step.kind === "item" ? [`${step.section}:${step.id}`] : [])));
  const summary = steps.find((step) => step.kind === "summary");
  const trimmed = (list: Experience[]) => list.map((role) => (role.bullets.some((bullet) => lines.has(bullet.id))
    ? { ...role, bullets: role.bullets.filter((bullet) => !lines.has(bullet.id)) } : role));
  const hide = <T extends { id: string; hidden?: boolean }>(section: ItemSection, list: T[]): T[] =>
    list.map((item) => (items.has(`${section}:${item.id}`) ? { ...item, hidden: true } : item));
  return {
    ...cv,
    basics: summary ? { ...cv.basics, summary: summary.text } : cv.basics,
    experience: trimmed(cv.experience.filter((role) => !roles.has(role.id))),
    volunteering: trimmed(cv.volunteering.filter((role) => !items.has(`volunteering:${role.id}`))),
    projects: cv.projects.filter((project) => !items.has(`projects:${project.id}`)),
    interests: hide("interests", cv.interests),
    publications: hide("publications", cv.publications),
    courses: hide("courses", cv.courses),
    awards: hide("awards", cv.awards),
  };
}
