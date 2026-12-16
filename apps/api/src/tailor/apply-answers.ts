// What a run's answers put on the job's copy by code, when the run finishes (design 2026-12-09, 6.9): the level of a
// language, a certificate the person holds, and a yes to a tool or skill that no line of the copy shows. The writers
// only reword the lines of the Base CV, so none of these would reach the copy through them. Never the Base CV.
import {
  formsOf, hasTerm, languageName, languagesIn, LEVELS, levelsIn, MAX_ITEMS, newId, recruiterView, romanianDiacritics, visibleTexts,
  type CvContent, type JobExtraction, type Level, type TailoredCv, type TailorQuestion as Question, type TailorRun,
} from "@resumora/shared";
import { sameSkill } from "../skill-name.ts";
import type { ItemReview } from "./accept.ts";
import { bankAnswer } from "./answer-bank.ts";
import type { Review } from "./repo.ts";

type Copy = Pick<TailoredCv, "content" | "review" | "baseSnapshot" | "language">;
/** A skill a tailoring added is reviewed under its name (`reviewKey`). */
const NEW_SKILL = "new-skill:";

/**
 * The copy's entry for the language takes the level, unless it already shows one as high: an answer never lowers what
 * the CV says. A language the copy lacks is added, named as the copy's own language names it.
 */
function setLevel(content: CvContent, language: string, level: Level, locale: Copy["language"]): boolean {
  const entry = content.languages.find((one) => languagesIn(one.name).includes(language));
  if (!entry) {
    if (content.languages.length >= MAX_ITEMS) return false;
    content.languages.push({ id: newId(), name: languageName(language, locale) ?? language, level });
    return true;
  }
  if (Math.max(-1, ...levelsIn(entry.level)) >= LEVELS.indexOf(level)) return false;
  entry.level = level;
  return true;
}

/** The certificate is added under the name its row carries, unless a certificate of the copy already holds that name. */
function addCertificate(content: CvContent, name: string): boolean {
  if (!name || content.certifications.some((one) => hasTerm(one.name, name)) || content.certifications.length >= MAX_ITEMS) return false;
  content.certifications.push({ id: newId(), name, issuer: "", date: "" });
  return true;
}

/**
 * A yes to a tool or skill that stands nowhere on the copy goes to the Skills list of its group (technical without
 * one), recorded as a change the person can remove on the final page. `texts`: what a recruiter gets of the copy,
 * kept up to date with what is added here. `romanian`: the copy goes out in comma-below letters (cv-rules), whatever
 * letters the ad writes the word in; the list, the review's key and its text carry the one spelling.
 */
function addSkill(content: CvContent, review: Review, question: Question, job: JobExtraction, texts: string[], romanian: boolean): boolean {
  const asked = question.skill?.trim() ?? "";
  const skill = romanian ? romanianDiacritics(asked) : asked;
  const refs = question.gaps ?? (question.gap ? [question.gap] : []);
  // Only a tool or a skill can stand in a Skills list: one of the job's keywords, or a requirement the job files as a
  // skill. Work the person did ("led a team of four") is shown by a line, or not at all.
  const ofSkill = (ref: string) => ref.startsWith("k:") || (/^r\d+$/.test(ref) && job.requirements[Number(ref.slice(1))]?.category === "skill");
  if (!skill || !refs.some(ofSkill)) return false;
  if ([skill, ...formsOf(job, asked)].some((form) => texts.some((text) => hasTerm(text, form)))) return false;
  const stored = review.skills;
  const entries: Record<string, ItemReview | undefined> = stored && typeof stored === "object" ? stored as Record<string, ItemReview> : {};
  const name = sameSkill(skill);
  // What a tailoring recorded about this skill before, whatever its spelling then.
  const [key, entry] = Object.entries(entries).find(([one]) => one.startsWith(NEW_SKILL) && sameSkill(one.slice(NEW_SKILL.length)) === name) ?? [];
  if (key !== undefined && entry && (entry.kept || entry.reviewed)) {
    // Added or decided on before, and not on the page now. A kept guess nobody confirmed: this yes confirms it. Anything
    // else is the person's doing (removed on the final page, deleted in the editor), and the skill stays away.
    if (!entry.inferred || entry.reviewed) return false;
    review.skills = { ...entries, [key]: { ...entry, inferred: false } };
    texts.push(skill);
    return true;
  }
  // In a list and yet not on the page: the person hid it.
  if ([...content.technicalSkills, ...content.professionalSkills].some((one) => sameSkill(one.name) === name)) return false;
  const list = question.group === "professional" ? content.professionalSkills : content.technicalSkills;
  if (list.length >= MAX_ITEMS) return false;
  list.push({ id: newId(), name: skill });
  // A proposal the checks refused, which the person never decided on, gives way to their yes.
  const others = Object.fromEntries(Object.entries(entries).filter(([one]) => one !== key));
  review.skills = { ...others, [`${NEW_SKILL}${skill}`]: { kept: true, inferred: false, reviewed: false, text: skill } };
  texts.push(skill);
  return true;
}

/**
 * The copy with the run's answers on it. With nothing to add, `changed` is false and the copy's own content and review
 * come back, so applying twice changes nothing the second time. The copy given is never changed.
 * Each answer is read as the bank reads it (`bankAnswer`), so an answer of another kind than its row does nothing: a
 * browser tab opened before level and certificate rows existed shows them with roles to tick and sends "Yes".
 */
export function applyAnswers(
  doc: Copy, run: Pick<TailorRun, "questions" | "answers">, job: JobExtraction,
): { content: CvContent; review: Review; changed: boolean } {
  const questions = new Map((run.questions ?? []).map((question) => [question.id, question]));
  // As `settle` reads it: the copy's own language, else the locale its content carries.
  const romanian = doc.language === "ro" || doc.content.locale === "ro";
  const content = structuredClone(doc.content);
  const review: Review = structuredClone(doc.review ?? {});
  let changed = false;
  const uses: Question[] = [];
  for (const answer of run.answers ?? []) {
    const question = questions.get(answer.questionId);
    const kept = question && bankAnswer(question, answer);
    if (!question || !kept || kept.answer === "no") continue;
    if (question.kind === "level") {
      if (question.language && kept.answer !== "yes" && setLevel(content, question.language, kept.answer, doc.language)) changed = true;
    } else if (question.kind === "holds") {
      if (addCertificate(content, question.skill?.trim() ?? "")) changed = true;
    } else uses.push(question);
  }
  // The tools and skills last, whatever the order of the answers: a certificate just added shows its own name. The copy
  // is read as a recruiter gets it: an AI change nobody confirmed, a hidden item or a line past a role's four shows nothing.
  const texts = uses.length > 0 ? visibleTexts(recruiterView(content, { job, review, baseSnapshot: doc.baseSnapshot })) : [];
  for (const question of uses) if (addSkill(content, review, question, job, texts, romanian)) changed = true;
  return changed ? { content, review, changed } : { content: doc.content, review: doc.review ?? {}, changed };
}
