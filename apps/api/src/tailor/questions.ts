import { z } from "zod";
import {
  adHash, findScored, formsOf, hasTerm, isLightTailorSection, isOtherOption, isRoleSection, languageName, LEVELS, MAX_TEXT, NoteSchema, newId, notePeriod,
  scoredItems, stepItems,
  type Answer, type CvContent, type Experience, type JobExtraction, type Locale, type MatchLabel, type MatchScore, type Note, type TailorQuestion as Question,
  type TailorRun, type TailorSection,
} from "@resumora/shared";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import { withWhy } from "./ad-line.ts";
import { bankRowsOf, certificateKey, loadBank, skillKey, type BankRow } from "./answer-bank.ts";
import { ApiError } from "../errors.ts";
import {
  acrossSystemPrompt, acrossUserMessage, questionSystemPrompt, questionUserMessage, rowsSystemPrompt, rowsUserMessage,
} from "./question-prompts.ts";
import {
  certificateRows, enrichedRoles, keptUse, knownHolds, knownUse, onePerCertificate, pickRows, refKey, refreshKnown, rowCandidates, type RowDraft,
} from "./question-rows.ts";
import { acrossNote, currentRole } from "./section-pass.ts";
import type { TailorRepo } from "./repo.ts";
import { steeringText } from "./steering.ts";
import { stripHeader } from "./strip-header.ts";

/** Job questions per run outside role steps; roles ask up to 5 (2 outside focus), Skills up to 5. */
export const MAX_RUN_QUESTIONS = 8;
export const MAX_ROLE_QUESTIONS = 5;
export const NON_FOCUS_ROLE_QUESTIONS = 2;
export const MAX_SKILL_QUESTIONS = 5;
/** Questions asked once for every role, before the first role. */
export const MAX_ACROSS_QUESTIONS = 5;

const ModelQuestionsSchema = z.object({
  questions: z.array(z.object({
    roleId: z.string().nullable(),
    bulletId: z.string().nullable(),
    /** Skills questions: the one skill asked about. */
    skill: z.string().nullable(),
    text: z.string(),
    kind: z.enum(["options", "confirm_inferred"]),
    options: z.array(z.string()),
    reason: z.string(),
    gap: z.string(),
  })),
});
const NOTE_VIA: Record<Exclude<Answer["via"], "skip">, Note["via"][number]> = { option: "pick", typed: "type", voice: "voice" };
const same = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

/** Current role first, then by the latest end or start date. */
export function newestRole(roles: Experience[]): Experience | undefined {
  return [...roles].sort((a, b) => Number(b.current) - Number(a.current)
    || (b.endDate || b.startDate).localeCompare(a.endDate || a.startDate) || b.startDate.localeCompare(a.startDate))[0];
}

/** Everything already answered for this job (or, with a role, for that role): its job notes on the CV and this run's answers. */
function answeredForJob(cv: CvContent, run: TailorRun, roleId: string | null) {
  const notes = scoredItems(cv).map(({ item }) => item).filter((role) => !roleId || role.id === roleId).flatMap((role) => {
    const period = notePeriod(role);
    return role.notes.filter((note) => note.jobId === run.jobId)
      .map(({ question, answer }) => ({ question, answer, ...(period ? { period } : {}) }));
  });
  const asked = new Map((run.questions ?? []).filter((question) => question.kind !== "flag" && (!roleId || question.roleId === roleId))
    .map((question) => [question.id, question]));
  const answers = (run.answers ?? []).flatMap((answer) => {
    const question = asked.get(answer.questionId);
    if (!answer.value || !question) return [];
    const role = question.roleId ? findScored(cv, question.roleId)?.item : undefined;
    const period = role ? notePeriod(role) : "";
    return [{ question: question.text, answer: answer.value, ...(period ? { period } : {}) }];
  });
  return [...notes, ...answers];
}

/**
 * New questions for one section, stored on the run. Experience asks about the run's current role only
 * (up to 5 per role, 2 outside focus); other sections share the run's cap of 8, Skills at most 5 of them.
 */
export async function askQuestions(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: { userId: string; run: TailorRun; job: JobExtraction; cv: CvContent; section: TailorSection; roleId?: string; questionLanguage?: Locale },
): Promise<Question[]> {
  // The lighter sections' Final touches ask nothing: they are reworded, reordered and offered for hiding only.
  if (isLightTailorSection(input.section)) return [];
  const roleId = currentRole(input.run, input.section, input.roleId);
  const cv = stripHeader(input.cv).cv;
  const role = roleId ? stepItems(cv, input.section).find((r) => r.id === roleId) : undefined;
  // A CV without roles has nothing to ask in Experience.
  if (isRoleSection(input.section) && !role) return [];
  // A project is reworded only from what it already holds: tailoring asks nothing about it (no per-keyword fishing).
  if (role && findScored(cv, role.id)?.kind === "project") return [];
  const stored = input.run.tailoredCvId ? await deps.tailor.getSteering(input.run.tailoredCvId) : null;
  const roleIds = new Set(scoredItems(input.cv).map(({ item }) => item.id));
  const focusRoleIds = (stored?.steering.focusRoleIds ?? []).filter((id) => roleIds.has(id));
  const nonFocus = !!role && focusRoleIds.length > 0 && !focusRoleIds.includes(role.id);
  const roleMax = nonFocus ? NON_FOCUS_ROLE_QUESTIONS : MAX_ROLE_QUESTIONS;
  const asked = input.run.questions ?? [];
  // Flag questions from the section checks are not job questions and do not count toward the caps.
  const jobQuestions = asked.filter((question) => question.kind !== "flag");
  const inRole = (question: Question) => question.section === input.section && question.roleId === roleId;
  const runLeft = MAX_RUN_QUESTIONS - jobQuestions.filter((question) => !isRoleSection(question.section)).length;
  const max = role ? roleMax - jobQuestions.filter(inRole).length
    : input.section === "skills" ? Math.min(runLeft, MAX_SKILL_QUESTIONS - jobQuestions.filter((question) => question.section === "skills").length)
    : runLeft;
  if (max <= 0) return [];
  const score = await deps.tailor.getScore(input.run.jobId, "base");
  const latest = role && input.run.tailoredCvId
    ? await deps.tailor.getScore(input.run.jobId, "tailored", input.run.tailoredCvId) : null;
  const doc = latest && input.run.tailoredCvId ? await deps.tailor.readTailoredCv(input.run.tailoredCvId) : null;
  // Steering restarts reset the document's score to Base; old tailored scores stay in history.
  const tailoredScore = doc ? doc.score : latest;
  const sameRequirements = tailoredScore?.requirementTexts !== undefined
    && tailoredScore.requirementTexts.length === input.job.requirements.length
    && tailoredScore.requirementTexts.every((text, index) => text === input.job.requirements[index]!.text);
  const met = new Set((tailoredScore?.labels ?? [])
    .filter((label) => (label.kind === "keyword" || sameRequirements) && label.status === "met" && !label.inferred)
    .map((label) => label.ref.startsWith("k:") ? label.ref.toLowerCase() : label.ref));
  // A gap is asked once per run: once asked (in a role, in another section, or for every role at once), answered or
  // skipped, it is never asked again. The answer to an all-roles question is reused in every role.
  const askedGaps = new Set(jobQuestions.flatMap((question) => (question.gap ? [question.gap] : [])));
  const open = (ref: string) => !askedGaps.has(ref);
  const gaps = (score?.labels ?? []).filter((label) => (label.status !== "met" || label.inferred) && !met.has(label.ref.startsWith("k:") ? label.ref.toLowerCase() : label.ref) && open(label.ref));
  if (score && gaps.length === 0) return [];
  const gapRefs = new Set(gaps.map((label) => label.ref));
  const answered = answeredForJob(input.cv, input.run, roleId);
  const steering = steeringText({ ...stored?.steering, focusRoleIds }, cv, role?.id);
  let reply: z.infer<typeof ModelQuestionsSchema>;
  try {
    reply = await callModel(deps.model, {
      userId: input.userId, task: "tailor_questions", tier: "cheap", schema: ModelQuestionsSchema,
      system: questionSystemPrompt,
      user: questionUserMessage({
        section: input.section, cv, job: input.job, gaps, answered, max, steering, questionLanguage: input.questionLanguage,
        ...(role ? { role: { kind: findScored(cv, role.id)!.kind, ...role } } : {}),
      }),
      maxOutputTokens: 4000,
    });
  } catch {
    throw new ApiError(502, "ai_failed", `Couldn't tailor ${input.section}. Try again.`);
  }

  const seen = new Set([...answered.map((item) => same(item.question)), ...asked.map((question) => same(question.text))]);
  const fresh: Question[] = [];
  const skills = input.section === "skills";
  for (const { roleId: named, bulletId, skill, ...question } of reply.questions) {
    const text = question.text.trim().slice(0, MAX_TEXT);
    // Skills asks about skills only: a question tied to a role belongs to Experience.
    if (skills && named) continue;
    if (!text || seen.has(same(text)) || fresh.length >= max || (score && !gapRefs.has(question.gap))) continue;
    seen.add(same(text));
    const onBullet = role && bulletId && role.bullets.some((bullet) => bullet.id === bulletId) ? { bulletId } : {};
    const aboutSkill = skills ? { kind: "skill" as const, ...(skill?.trim() ? { skill: skill.trim().slice(0, MAX_TEXT) } : {}) } : {};
    const options = question.options.filter((option) => !isOtherOption(option));
    fresh.push({ ...question, text, options, id: newId(), section: input.section, ...onBullet, ...aboutSkill,
      roleId: role ? role.id : named && roleIds.has(named) ? named : null });
  }
  if (fresh.length > 0) await deps.tailor.updateRun(input.run.id, { questions: [...asked, ...fresh] });
  return fresh;
}

/** Requirements a person may have met in several roles; education, languages and certificates are asked elsewhere. */
const ACROSS_CATEGORIES = new Set(["skill", "experience", "other"]);

/**
 * The questions answered once for all roles (a tool, skill or practice the CV misses), asked before the first role's own
 * questions, so no role asks them again: the person ticks the roles, names something similar, or says neither. Asked once per run, and only
 * when the CV has two roles or more.
 */
export async function askAcross(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: { userId: string; run: TailorRun; job: JobExtraction; cv: CvContent; questionLanguage?: Locale },
): Promise<Question[]> {
  const asked = input.run.questions ?? [];
  if (asked.some((question) => question.scope === "all")) return [];
  const cv = stripHeader(input.cv).cv;
  if (cv.experience.length < 2) return [];
  const score = await deps.tailor.getScore(input.run.jobId, "base");
  if (!score) return [];
  const answered = new Set(asked.filter((question) => question.kind !== "flag" && question.gap).map((question) => question.gap));
  const gaps = score.labels.filter((label) => (label.status !== "met" || label.inferred) && !answered.has(label.ref)
    && (label.kind === "keyword" || ACROSS_CATEGORIES.has(input.job.requirements[Number(label.ref.slice(1))]?.category ?? "")));
  if (gaps.length === 0) return [];
  const gapRefs = new Set(gaps.map((label) => label.ref));
  let reply: z.infer<typeof ModelQuestionsSchema>;
  try {
    reply = await callModel(deps.model, {
      userId: input.userId, task: "tailor_questions", tier: "cheap", schema: ModelQuestionsSchema,
      system: acrossSystemPrompt,
      user: acrossUserMessage({ cv, job: input.job, gaps, answered: answeredForJob(input.cv, input.run, null), max: MAX_ACROSS_QUESTIONS,
        questionLanguage: input.questionLanguage }),
      maxOutputTokens: 2000,
    });
  } catch {
    throw new ApiError(502, "ai_failed", "Couldn't tailor experience. Try again.");
  }
  const fresh: Question[] = [];
  const seen = new Set<string>();
  for (const question of reply.questions) {
    const text = question.text.trim().slice(0, MAX_TEXT);
    // The answer becomes "Used <skill>" on the roles ticked: a question without its short name is dropped.
    const skill = question.skill?.trim().slice(0, MAX_TEXT);
    if (!text || !skill || !gapRefs.has(question.gap) || seen.has(question.gap) || fresh.length >= MAX_ACROSS_QUESTIONS) continue;
    seen.add(question.gap);
    fresh.push({ id: newId(), section: "experience", roleId: null, text, kind: "skill", options: [], reason: question.reason, gap: question.gap,
      scope: "all", skill });
  }
  if (fresh.length > 0) await deps.tailor.updateRun(input.run.id, { questions: [...asked, ...fresh] });
  return fresh;
}

/** The wording call's reply: one row for each row it was sent, under the id the row came with. */
const ModelRowsSchema = z.object({
  rows: z.array(z.object({
    row: z.string(),
    /** What the thing asked about is, said before the question: the verb follows it. Null for a certificate's row. */
    what: z.enum(["product", "work", "certificate"]).nullable(),
    text: z.string().nullable(), skill: z.string().max(80).nullable(), group: z.enum(["technical", "professional"]).nullable(),
    /** The roles whose own lines hint at it, and the words that do. */
    roleIds: z.array(z.string()), hint: z.string().nullable(),
    /** The kept answer, by its name, that is about this very tool or skill. */
    answeredBy: z.string().nullable(),
    /** A certificate's row: the certificate's own name, as the ad's line writes it. */
    name: z.string().max(120).nullable(),
  })),
});
const ROWS_FAILED = "Couldn't tailor experience. Try again.";
/** A row with its wording: what it asks, the name its answer goes by, and the roles whose own lines hint at it. */
type WordedRow = RowDraft & { text: string; skill: string; group?: "technical" | "professional"; suggestedRoleIds?: string[]; hint?: string };

/**
 * The rows asked before a tailoring (design 6.7 and 6.8). Code decides them (question-rows.ts): which rows there are,
 * their order, the 20 new ones, and whose answer is already known. One model call then writes the wording of the new
 * tick-the-roles and certificate rows; a language's row needs none, and with nothing to word no call is made. The new
 * rows come first, the most points first; the rows whose answer is known come after them, filled in.
 *
 * `fallen`: the second round, after a match that ended lower. Then only those labels are asked about, each row is
 * worth what its labels would bring back (the Base score with them in place of its own), is marked `supplement`, and
 * no known row is shown. `asked`: the labels a row of the run already stands for.
 *
 * What the reply may change: a row's wording, the name of a row without a keyword, where that name goes on a CV, the
 * roles that hint at it (kept only with words that stand in one of their own lines), the kept answer it is the same
 * tool as (only a name that was sent), a certificate's name (only one that stands in the ad's line, and that holds the
 * row's keyword when it has one: a "Yes" has to show on the CV what the row stands for), and which keywords of a
 * certificate's line are certificates themselves (`certificateRows`). A requirement's tick-the-roles row has to come
 * back with its text and a name, as a requirement's label has to come back from the scorer: without them the call fails
 * and nothing is asked. A keyword's row is asked under its own term then.
 */
export async function buildRows(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: { userId: string; job: JobExtraction; cv: CvContent; base: MatchScore; fallen?: readonly MatchLabel[]; language: Locale;
    adText?: string | null; asked?: ReadonlySet<string> },
): Promise<Question[]> {
  const cv = stripHeader(input.cv).cv;
  if (cv.experience.length === 0) return [];
  const bank = await loadBank(deps.tailor);
  const fallen = input.fallen && new Map(input.fallen.map((label) => [refKey(label.ref), label]));
  const score = fallen ? { ...input.base, labels: input.base.labels.map((label) => fallen.get(refKey(label.ref)) ?? label) } : input.base;
  const candidates = rowCandidates({ score, labels: input.fallen ?? input.base.labels, job: input.job, cv, bank, ...(input.asked ? { asked: input.asked } : {}) });
  const picked = pickRows(candidates);
  // A language's row is built without the model: every other new row goes to it, under an id of its own.
  const sent = picked.fresh.filter((row) => row.kind !== "level").map((row, index) => ({ ...row, row: `q${index + 1}` }));
  // The kept answers the model may say a row repeats, by their names: the newest answer of a name.
  const names = new Map<string, BankRow>();
  for (const kept of bank) if (kept.kind === "use" && !names.has(kept.name)) names.set(kept.name, kept);

  const replies = new Map<string, z.infer<typeof ModelRowsSchema>["rows"][number]>();
  if (sent.length > 0) {
    let reply: z.infer<typeof ModelRowsSchema>;
    try {
      reply = await callModel(deps.model, {
        userId: input.userId, task: "tailor_questions", tier: "cheap", schema: ModelRowsSchema, system: rowsSystemPrompt,
        user: rowsUserMessage({ cv, job: input.job, rows: sent, known: [...names.keys()], questionLanguage: input.language }),
        maxOutputTokens: 6000,
      });
    } catch {
      throw new ApiError(502, "ai_failed", ROWS_FAILED);
    }
    // The first reply row of an id is the one read; a row under an id that was not sent is never looked up.
    for (const one of reply.rows) if (!replies.has(one.row)) replies.set(one.row, one);
  }

  const lines = new Map(cv.experience.map((role) => [role.id, role.bullets.map((bullet) => bullet.text)]));
  const worded = (row: RowDraft & { row?: string }): WordedRow | null => {
    const { row: id, ...draft } = row;
    const reply = id ? replies.get(id) : undefined;
    if (draft.kind === "level") {
      // Its language, named in the language of the questions: the rows' own rule gives every level row one.
      const name = languageName(draft.language!, input.language) ?? draft.language!;
      return { ...draft, text: name, skill: name };
    }
    if (draft.kind === "holds") {
      // The certificate is named in the ad's own words: by the reply only when the line holds that name, and the name the
      // row's keyword; else by the keyword.
      const said = reply?.name?.trim() ?? "";
      const about = !draft.term || [draft.term, ...formsOf(input.job, draft.term)].some((form) => hasTerm(said, form));
      const name = said && about && draft.requirement && hasTerm(draft.requirement.text, said) ? said : draft.term ?? "";
      if (!name) return null;
      const bankKey = certificateKey(name);
      const known = knownHolds(bank, bankKey);
      return { ...draft, text: name, skill: name, bankKey, ...(known ? { known } : {}) };
    }
    // A row that was not sent is known by its keyword already, and is shown under it.
    const text = reply?.text?.trim().slice(0, MAX_TEXT) || (id && draft.requirement ? "" : draft.term ?? "");
    const skill = draft.term ?? reply?.skill?.trim() ?? "";
    if (!text || !skill) throw new ApiError(502, "ai_failed", ROWS_FAILED);
    // A suggestion stands only on the role's own words: a hint that is not in a suggested role goes, with that role.
    const hint = reply?.hint?.trim().slice(0, MAX_TEXT) ?? "";
    const suggested = hint ? [...new Set(reply?.roleIds ?? [])].filter((roleId) => lines.get(roleId)?.some((line) => line.includes(hint))) : [];
    const ready: WordedRow = { ...draft, text, skill, ...(reply?.group ? { group: reply.group } : {}),
      ...(suggested.length > 0 ? { suggestedRoleIds: suggested, hint } : {}) };
    // Known before the wording, by its keyword: it stays as the rows' own rule found it.
    if (draft.known) return ready;
    // Still new once it is worded: the kept answer the reply names, else the kept answer about the row's own name,
    // else the enrichment under that name.
    const kept = names.get(reply?.answeredBy?.trim() ?? "") ?? keptUse(bank, skill);
    const roleIds = enrichedRoles(cv, [skill]);
    const known = (kept && knownUse(bank, kept.key, cv)) ?? (roleIds.length > 0 ? { from: "enrich" as const, value: "Yes", roleIds } : undefined);
    return { ...ready, bankKey: kept?.key ?? skillKey(skill), ...(known ? { known } : {}) };
  };
  // Each certificate is asked about once, whatever lines and keywords name it.
  const by = { score, job: input.job };
  const settled = certificateRows(sent, (row) => replies.get(row.row)?.what === "certificate", by);
  const rows = onePerCertificate([...settled, ...picked.fresh.filter((row) => row.kind === "level"), ...picked.known].flatMap((row) => worded(row) ?? []), by);
  // A row that turned out known moves to the known ones, by the same order; its place among the new ones is not
  // refilled. After a lower match no known row is shown.
  const shown = pickRows(rows);
  return [...shown.fresh, ...(fallen ? [] : shown.known)].map((row): Question => withWhy({
    id: newId(), section: "experience", roleId: null, text: row.text, kind: row.kind, options: row.kind === "level" ? [...LEVELS] : [],
    reason: row.requirement?.text ?? row.term ?? row.skill, gap: row.gaps[0]!, gaps: row.gaps, scope: "all", skill: row.skill,
    ...(row.language ? { language: row.language } : {}), ...(row.bankKey ? { bankKey: row.bankKey } : {}), ...(row.group ? { group: row.group } : {}),
    ...(row.suggestedRoleIds ? { suggestedRoleIds: row.suggestedRoleIds, hint: row.hint } : {}),
    ...(row.known ? { known: true, from: row.known.from, prefill: { value: row.known.value, ...(row.known.roleIds ? { roleIds: row.known.roleIds } : {}) } } : {}),
    ...(fallen ? { supplement: true } : {}),
  }, input.job, input.adText));
}

/**
 * Ahead of a tailoring, from the job page (design 6.8): the job's rows are built once (`buildRows`, first round) and
 * kept as the job's draft, so the questions screen opens without a wait. A draft is tied to the CV a recruiter reads
 * (the Base score's hash), to the ad's lines and keywords (`adHash`) and to the language the rows are written in.
 * Nothing is prepared from a score that keeps no hash, for a job that already has a tailored CV, or while the job's
 * draft still stands for all three. A failed wording call is 502 ai_failed, and nothing is kept.
 */
export async function prepareQuestions(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: { userId: string; jobId: string; job: JobExtraction; cv: CvContent; base: MatchScore; language: Locale; adText?: string | null },
): Promise<void> {
  const { cvHash } = input.base;
  if (!cvHash || (await deps.tailor.listTailoredCvs(input.jobId)).length > 0) return;
  const ad = adHash(input.job);
  const kept = await deps.tailor.questionDraft(input.jobId);
  if (kept && kept.cvHash === cvHash && kept.adHash === ad && kept.language === input.language) return;
  const rows = await buildRows(deps, { userId: input.userId, job: input.job, cv: input.cv, base: input.base, language: input.language, adText: input.adText });
  await deps.tailor.saveQuestionDraft(input.jobId, { cvHash, adHash: ad, language: input.language, rows });
}

/**
 * The rows of a run's questions screen (`buildRows`), asked once per run: afterwards the stored rows come back. Each is
 * answered for all roles, so the answers are saved the same way and no later step asks again.
 *
 * The first round takes the job's prepared rows (`prepareQuestions`) while they still stand for the CV the Base score
 * read, for the ad as it is and for the language of the questions: then no model is called, and only what is known
 * is worked out again (`refreshKnown`). The draft stays, for the job's next run.
 *
 * `supplement`: the tailored CV's labels that count for less than the Base CV's did (the match ended lower). Then
 * only those are asked about, each marked as supplementary, whatever was asked before; and only once: a run that
 * already holds supplementary questions (its own, or carried into its restart) gets none.
 */
export async function askGaps(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: { userId: string; run: TailorRun; job: JobExtraction; cv: CvContent; questionLanguage?: Locale; adText?: string | null;
    supplement?: MatchLabel[] },
): Promise<Question[]> {
  const asked = input.run.questions ?? [];
  if (input.supplement) {
    if (asked.some((question) => question.supplement)) return [];
  } else {
    const stored = asked.filter((question) => question.scope === "all");
    // Questions stored before each said why it is asked get that now, on the way out.
    if (stored.length > 0) return stored.map((question) => (question.need ? question : withWhy(question, input.job, input.adText)));
  }
  const base = await deps.tailor.getScore(input.run.jobId, "base");
  if (!base) return [];
  const language = input.questionLanguage ?? input.cv.locale;
  // Nothing is asked twice in a run: a label that a row of the run already stands for is left out.
  const refs = new Set(asked.filter((question) => question.kind !== "flag").flatMap((question) => question.gaps ?? (question.gap ? [question.gap] : [])));
  // A draft knows nothing of what a run already asked, so it serves only a run that asked nothing yet.
  const draft = input.supplement || refs.size > 0 ? null : await deps.tailor.questionDraft(input.run.jobId);
  const fresh = draft && draft.cvHash === base.cvHash && draft.adHash === adHash(input.job) && draft.language === language
    ? refreshKnown(draft.rows, { bank: await loadBank(deps.tailor), cv: input.cv, job: input.job })
    : await buildRows(deps, {
      userId: input.userId, job: input.job, cv: input.cv, base, language, adText: input.adText, asked: refs,
      ...(input.supplement ? { fallen: input.supplement } : {}),
    });
  if (fresh.length > 0) await deps.tailor.updateRun(input.run.id, { questions: [...asked, ...fresh] });
  return fresh;
}

/**
 * Stores answers on the run and saves each new non-skip answer as a job note on its role (or the newest role). Then
 * the answers to rows asked for every role are kept in the person's bank, once per tool, skill, language or
 * certificate, for the jobs that follow.
 */
export async function saveAnswers(
  deps: { cv: CvRepo; tailor: TailorRepo; now(): Date },
  run: TailorRun,
  answers: Answer[],
): Promise<void> {
  const questions = new Map((run.questions ?? []).map((question) => [question.id, question]));
  if (answers.some((answer) => !questions.has(answer.questionId))) {
    throw new ApiError(400, "invalid_content", "That question isn't part of this run.");
  }
  const stored = new Map((run.answers ?? []).map((answer) => [answer.questionId, answer]));
  const content = (await deps.cv.get()).content;
  const roleIds = new Set(scoredItems(content).map(({ item }) => item.id));
  const fallback = newestRole(content.experience)?.id;
  const noted = new Map(scoredItems(content).map(({ item }) => [item.id, item.notes]));
  const byRole = new Map<string, Note[]>();
  for (const answer of answers) {
    const before = stored.get(answer.questionId);
    if (answer.via === "skip" || !answer.value?.trim()) continue;
    const question = questions.get(answer.questionId)!;
    // An answer sent again as it was leaves no second note. An all-roles answer can keep its words and change the
    // roles ticked ("Yes" for one role, then "Yes" for two), so that one is compared role by role, below.
    if (before?.value === answer.value && before.via === answer.via && question.scope !== "all") continue;
    // A flag answer is about the tailored wording, not a fact about the person: no note.
    if (question.kind === "flag") continue;
    // A confirmed skill goes on every role it was used in ("Used SQL (Yes)"); other answers on their question's role.
    const usedIn = question.kind === "skill" ? (answer.roleIds ?? []).filter((id) => roleIds.has(id)) : [];
    const own = question.roleId && roleIds.has(question.roleId) ? question.roleId : fallback;
    // An all-roles question notes only the roles ticked: the tool itself, or the similar one named as itself, never as the tool asked.
    const across = question.scope === "all";
    if (across && (answer.use === "none" || usedIn.length === 0)) continue;
    const targets = usedIn.length > 0 ? [...new Set(usedIn)] : own ? [own] : [];
    const text = across
      ? acrossNote(question, answer) ?? ""
      : usedIn.length > 0 && question.skill ? `Used ${question.skill} (${answer.value.trim()})` : answer.value.trim();
    for (const roleId of targets) {
      // A role that already carries this note for this job (ticked before, or in an earlier run) gets no second one.
      if (across && noted.get(roleId)?.some((note) => note.jobId === run.jobId && note.question === question.text && note.answer === text)) continue;
      const note = NoteSchema.parse({ id: newId(), question: question.text, answer: text, via: [NOTE_VIA[answer.via]],
        askedAt: deps.now().toISOString(), jobId: run.jobId });
      byRole.set(roleId, [...(byRole.get(roleId) ?? []), note]);
    }
  }
  for (const [roleId, notes] of byRole) await deps.cv.addJobNotes(roleId, notes);
  for (const answer of answers) stored.set(answer.questionId, answer);
  await deps.tailor.updateRun(run.id, { answers: [...stored.values()] });
  const kept = bankRowsOf(run, answers);
  if (kept.length === 0) return;
  // An empty bank takes in the earlier runs' answers before its first row is kept: afterwards it would no longer be
  // empty, and they would never come in.
  await loadBank(deps.tailor);
  await deps.tailor.saveBankRows(kept);
}
