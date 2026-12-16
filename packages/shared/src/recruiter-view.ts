// The CV as a recruiter receives it, and the texts and the hash every match score reads (design 2026-12-09, 6.1). A
// score counts nothing the person never sends: no note, fact or skipped mark of a role, no role description, no unclear
// skill, no hidden section or item, no line past a role's four, and on a tailored copy no AI change the person has not
// confirmed yet.
import { SECTION_KEYS, type SectionKey } from "./categories.ts";
import { capBullets, relevance } from "./cv-rules.ts";
import { scoredItems, withoutHidden, type Bullet, type CvContent, type Experience } from "./cv.ts";
import type { JobExtraction } from "./jobs.ts";
import { applyGuesses } from "./tailor.ts";
import { foldTerm } from "./terms.ts";

export type ViewInput = {
  /** The job the CV goes to: which four lines of a role go out depends on it, as in the export. */
  job?: Pick<JobExtraction, "keywords" | "requirements"> | null;
  /** A tailored copy's review (`tailored_cvs.review`: section → item key → its state). */
  review?: Record<string, unknown> | null;
  /** The Base CV the copy was tailored from: an unconfirmed change takes back its wording. */
  baseSnapshot?: CvContent | null;
};

type Entry = { kept?: unknown; inferred?: unknown; reviewed?: unknown; text?: unknown };

/** The kept AI guesses nobody has confirmed yet, by item key, with the text the tailoring wrote (as the export counts them). */
function unconfirmed(review: Record<string, unknown>): Map<string, string> {
  const open = new Map<string, string>();
  for (const section of Object.values(review)) {
    if (!section || typeof section !== "object") continue;
    for (const [key, entry] of Object.entries(section as Record<string, Entry | null>)) {
      if (entry && typeof entry === "object" && entry.kept && entry.inferred && !entry.reviewed) open.set(key, typeof entry.text === "string" ? entry.text : "");
    }
  }
  return open;
}

type Item = Record<string, unknown> & { id: string };
/** The items with lines a tailoring can reword or add to. */
const lineOwners = (cv: CvContent): { bullets?: Bullet[] }[] => [...scoredItems(cv).map(({ item }) => item), ...cv.awards, ...cv.courses, ...cv.publications, ...cv.interests];
/** The other items a tailoring can reword, by one text field (as the guided review finds them). */
const wordedItems = (cv: CvContent): Item[] =>
  [...scoredItems(cv).map(({ item }) => item), ...cv.technicalSkills, ...cv.professionalSkills, ...cv.awards, ...cv.languages] as Item[];

/**
 * Undoes, on `view`, each unconfirmed AI change the way the guided review's Remove undoes it, while the CV still holds
 * the text the tailoring wrote: a text the person changed since is theirs.
 */
function undoUnconfirmed(view: CvContent, review: Record<string, unknown>, base: CvContent): void {
  const open = unconfirmed(review);
  const summaryUndone = open.has("summary") && view.basics.summary === open.get("summary");
  for (const [key, text] of open) {
    if (key === "summary") {
      if (summaryUndone) view.basics.summary = base.basics.summary;
    } else if (key.startsWith("summary#")) {
      // A guessed phrase of the summary is cut out, as Remove cuts it (not found word for word: nothing to cut).
      if (!summaryUndone && text) view.basics.summary = applyGuesses(view.basics.summary, [{ text, reason: "" }], [{ keep: false }]);
    } else if (key === "headline") {
      if (view.basics.titles[0] === text) view.basics.titles = [...base.basics.titles];
    } else if (key.startsWith("new-skill:")) {
      const name = foldTerm(key.slice("new-skill:".length));
      const inBase = [...base.technicalSkills, ...base.professionalSkills, ...base.unclearSkills].some((skill) => foldTerm(skill.name) === name);
      if (!inBase) {
        view.technicalSkills = view.technicalSkills.filter((skill) => foldTerm(skill.name) !== name);
        view.professionalSkills = view.professionalSkills.filter((skill) => foldTerm(skill.name) !== name);
      }
    } else {
      undoItem(view, base, key, text);
    }
  }
}

/** A line takes back its Base wording (a line the Base CV lacks goes); another item's reworded field takes back its own. */
function undoItem(view: CvContent, base: CvContent, id: string, text: string): void {
  const owner = lineOwners(view).find((item) => item.bullets?.some((line) => line.id === id));
  if (owner?.bullets) {
    const line = owner.bullets.find((entry) => entry.id === id)!;
    if (line.text !== text) return;
    const original = lineOwners(base).flatMap((item) => item.bullets ?? []).find((entry) => entry.id === id);
    if (original) line.text = original.text;
    else owner.bullets = owner.bullets.filter((entry) => entry.id !== id);
    return;
  }
  const target = wordedItems(view).find((item) => item.id === id);
  const field = target && Object.keys(target).find((key) => key !== "id" && target[key] === text);
  if (!target || !field) return;
  const original = wordedItems(base).find((item) => item.id === id)?.[field];
  if (typeof original === "string") target[field] = original;
}

/** Empties a section the person hid from the page (Layout → hidden). */
const HIDE: Record<SectionKey, (cv: CvContent) => void> = {
  summary: (cv) => { cv.basics.summary = ""; },
  achievements: (cv) => { cv.achievements = []; },
  experience: (cv) => { cv.experience = []; },
  skills: (cv) => { cv.technicalSkills = []; cv.professionalSkills = []; cv.unclearSkills = []; },
  education: (cv) => { cv.education = []; },
  languages: (cv) => { cv.languages = []; },
  certifications: (cv) => { cv.certifications = []; },
  projects: (cv) => { cv.projects = []; },
  volunteering: (cv) => { cv.volunteering = []; },
  awards: (cv) => { cv.awards = []; },
  courses: (cv) => { cv.courses = []; },
  publications: (cv) => { cv.publications = []; },
  interests: (cv) => { cv.interests = []; },
  other: (cv) => { cv.custom = []; },
};

/**
 * The CV a recruiter receives for this job: a new object, `cv` is left as it is. For a tailored copy (with its review
 * and Base CV), an AI change nobody confirmed counts as the person's own wording; then notes, facts, skipped marks,
 * role descriptions, unclear skills, hidden sections and hidden items go; then each role keeps the four lines the
 * export keeps.
 */
export function recruiterView(cv: CvContent, input: ViewInput = {}): CvContent {
  const view = structuredClone(cv);
  if (input.review && input.baseSnapshot) undoUnconfirmed(view, input.review, input.baseSnapshot);
  for (const { item } of scoredItems(view)) {
    item.notes = [];
    delete item.facts;
    delete item.skipped;
  }
  // A role or a volunteering role has no description on the CV (owner, 2 Dec 2026); a project keeps its own.
  for (const role of [...view.experience, ...view.volunteering]) role.description = "";
  view.unclearSkills = [];
  for (const key of view.layout.hidden) HIDE[key](view);
  const shown = withoutHidden(view);
  return capBullets(shown, relevance(shown, { job: input.job })).cv;
}

const roleTexts = (role: Experience, withDescription = false) =>
  [role.title, role.company, role.location, ...(withDescription ? [role.description] : []), ...role.bullets.map((line) => line.text)];
const lineTexts = (lines: Bullet[] | undefined) => (lines ?? []).map((line) => line.text);

/** Each section's texts as a CV page shows them, in the page's order within the section. */
const SECTION_TEXTS: Record<SectionKey, (cv: CvContent) => string[]> = {
  summary: (cv) => [cv.basics.summary],
  achievements: (cv) => lineTexts(cv.achievements),
  experience: (cv) => cv.experience.flatMap((role) => roleTexts(role)),
  skills: (cv) => [...cv.technicalSkills, ...cv.professionalSkills].map((skill) => skill.name),
  education: (cv) => cv.education.flatMap((item) => [item.school, item.degree, item.field, item.notes]),
  languages: (cv) => cv.languages.flatMap((item) => [item.name, item.level]),
  certifications: (cv) => cv.certifications.flatMap((item) => [item.name, item.issuer]),
  projects: (cv) => cv.projects.flatMap((project) => [...roleTexts(project, true), project.url]),
  volunteering: (cv) => cv.volunteering.flatMap((role) => roleTexts(role)),
  awards: (cv) => cv.awards.flatMap((item) => [item.name, item.issuer, item.description, ...lineTexts(item.bullets)]),
  courses: (cv) => cv.courses.flatMap((item) => [item.name, item.provider, ...lineTexts(item.bullets)]),
  publications: (cv) => cv.publications.flatMap((item) => [item.title, item.publisher, item.url, ...lineTexts(item.bullets)]),
  interests: (cv) => cv.interests.flatMap((item) => [item.name, ...lineTexts(item.bullets)]),
  other: (cv) => cv.custom.flatMap((item) => [item.title, item.details]),
};

/**
 * The texts of a recruiter view a score may quote: the titles, then each section in a fixed order (`SECTION_KEYS`), so
 * moving a section changes nothing. Never ids, dates, the photo or contact details, notes, facts, unclear skills, or a
 * role's or volunteering role's description. Empty texts are left out.
 */
export function visibleTexts(view: CvContent): string[] {
  return [...view.basics.titles, ...SECTION_KEYS.flatMap((key) => SECTION_TEXTS[key](view))].filter((text) => text.trim() !== "");
}

/** cyrb53's two 32-bit lanes, both kept: 64 bits as 16 hex characters. Pure JS, the same in the API and the browser. */
function hash64(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/**
 * A fingerprint of what a score of this view reads: its visible texts and its roles' dates (they set the level). The
 * same view gives the same value; a note, or a section moved, changes nothing.
 */
export function cvHash(view: CvContent): string {
  const dates = view.experience.map((role) => [role.startDate, role.endDate, role.current]);
  return hash64(JSON.stringify({ texts: visibleTexts(view), dates }));
}

/**
 * A fingerprint of what questions about a job stand on: its requirement lines (text, kind and category, in the ad's
 * order), its keywords and their other forms. The title, the summary and the rest of the ad change nothing.
 */
export function adHash(job: Pick<JobExtraction, "requirements" | "keywords" | "keywordForms">): string {
  const forms = Object.entries(job.keywordForms ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return hash64(JSON.stringify({
    requirements: job.requirements.map(({ text, kind, category }) => [text, kind, category]), keywords: job.keywords ?? [], forms,
  }));
}
