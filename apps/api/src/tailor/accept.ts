import { z } from "zod";
import { sameSkill } from "../skill-name.ts";
import {
  applyGuesses, CvContentSchema, findScored, isLightTailorSection, isRoleSection, MAX_ITEMS, MAX_LONG_TEXT, MAX_TEXT, NoteSchema, newId, recruiterView, scoredItems,
  stepOrder, visibleTexts, type CvContent, type Job, type JobExtraction, type MatchLabel, type MatchScore, type Note, type Proposal, type SectionKey, type TailoredCv, type TailorRun, type TailorSection,
} from "@resumora/shared";
import type { ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import { ApiError } from "../errors.ts";
import type { JobRepo } from "../jobs/repo.ts";
import { newestRole } from "./questions.ts";
import type { Review, TailorRepo } from "./repo.ts";
import { scoreMatch, usableScore } from "./score.ts";
import { currentRole, lightList, NEW_BULLET, sectionItems } from "./section-pass.ts";
import { jobNotFound } from "./start.ts";

/** `text`: a summary guess's edited wording (its item id is "summary#<n>"), or a kept line the person reworded. */
const Choice = z.object({ itemId: z.string(), keep: z.boolean(), text: z.string().trim().min(1).max(MAX_TEXT).optional() });
export const AcceptBodySchema = z.object({
  decisions: z.array(Choice).max(500).default([]),
  inferred: z.array(Choice).max(500).default([]),
  flags: z.array(z.object({ questionId: z.string(), confirmed: z.boolean() })).max(100).default([]),
  /** Experience: the role being accepted (must be the run's current role). */
  roleId: z.string().optional(),
});
export type AcceptBody = z.infer<typeof AcceptBodySchema>;

/** Per-item review state, stored under the section in `tailored_cvs.review`. */
export type ItemReview = { kept: boolean; inferred: boolean; reviewed: boolean; text: string; reason?: string };

/** New skills share the item id "new-skill", so each is addressed by its text. */
export const reviewKey = (p: Pick<Proposal, "itemId" | "text">) => (p.itemId === "new-skill" ? `new-skill:${p.text}` : p.itemId);
/** The flag question the section pass wrote for a flagged proposal: by its key (older runs: by the quoted text). */
const flagQuestionFor = (run: TailorRun, section: TailorSection, p: Proposal) =>
  (run.questions ?? []).find((q) => q.kind === "flag" && q.section === section
    && (q.itemId ? q.itemId === `${reviewKey(p)}|${p.field}` : q.text.startsWith(`Please check: "${p.text}"`)));
export const LAYOUT_ITEMS = ["layout", "headline"];

const titleWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/**
 * The CV's titles with a headline in first place. A headline that holds another of the titles ("Business Analyst and
 * Solution Architect" beside "Solution Architect") would print that title twice, so the title it holds is dropped.
 */
export function withHeadline(titles: string[], headline: string): string[] {
  const held = ` ${titleWords(headline)} `;
  return [headline, ...titles.slice(1).filter((title) => !held.includes(` ${titleWords(title)} `))];
}

function apply(cv: CvContent, p: Proposal, section: TailorSection): void {
  if (section === "achievements" || isLightTailorSection(section)) {
    const list = lightList(cv, section);
    // "Most relevant first": a new order of every item, each once; anything else is ignored.
    if (p.itemId === "order") {
      const ids = p.text.split(",").map((id) => id.trim());
      const byId = new Map(list.map((item) => [item.id, item]));
      if (ids.length === list.length && new Set(ids).size === ids.length && ids.every((id) => byId.has(id))) {
        list.splice(0, list.length, ...ids.map((id) => byId.get(id)!));
      }
      return;
    }
    // "Hide for this job?": hidden on this tailored CV only (the editor can show it again).
    if (p.itemId.startsWith("hide:")) {
      const item = list.find((i) => i.id === p.itemId.slice("hide:".length));
      if (item) item.hidden = true;
      return;
    }
    const line = list.flatMap((item) => item.bullets ?? []).find((l) => l.id === p.itemId);
    if (line) return void (line.text = p.text);
  }
  if (p.itemId === "layout") {
    const order = p.text.split(",") as SectionKey[];
    const current = new Set(cv.layout.order);
    if (order.length === current.size && order.every((key) => current.has(key))) cv.layout.order = order;
    return;
  }
  if (p.itemId === "headline") cv.basics.titles = withHeadline(cv.basics.titles, p.text);
  else if (p.itemId === "summary") cv.basics.summary = p.text;
  else if (p.itemId === "new-skill") {
    // Section passes read the Base CV, so a re-tailor (or a retry) can propose a skill an earlier accept already added.
    const name = sameSkill(p.text);
    const known = [...cv.technicalSkills, ...cv.professionalSkills, ...cv.unclearSkills].some((s) => sameSkill(s.name) === name);
    // Its field is its group (older runs sent "name": technical, as before).
    const list = p.field === "professionalSkills" ? cv.professionalSkills : cv.technicalSkills;
    if (!known && list.length < MAX_ITEMS) list.push({ id: newId(), name: p.text });
  }
  else {
    for (const { item: role } of scoredItems(cv)) {
      if (role.id === p.itemId) return void ((role as Record<string, unknown>)[p.field] = p.text);
      const bullet = role.bullets.find((b) => b.id === p.itemId);
      if (bullet) return void (bullet.text = p.text);
    }
    const item = [...cv.technicalSkills, ...cv.professionalSkills, ...cv.awards, ...cv.languages].find((i) => i.id === p.itemId);
    if (item) (item as Record<string, unknown>)[p.field] = p.text;
  }
}

/** The labels of the CV's latest score that still apply to the job: requirement labels only while its requirements are unchanged. */
/** An earlier score's labels that still speak about this job: every keyword, and the requirements while the ad's lines are the same. */
function comparable(previous: MatchScore | null | undefined, job: JobExtraction): MatchLabel[] {
  const sameRequirements = previous?.requirementTexts !== undefined
    && previous.requirementTexts.length === job.requirements.length
    && previous.requirementTexts.every((text, index) => text === job.requirements[index]!.text);
  return previous?.labels.filter((label) => label.kind === "keyword" || sameRequirements) ?? [];
}

async function previousLabels(
  deps: { tailor: TailorRepo }, cv: { id: string; jobId: string; score: MatchScore | null }, job: JobExtraction,
): Promise<MatchLabel[] | undefined> {
  const previous = cv.score ?? await deps.tailor.getScore(cv.jobId, "tailored", cv.id)
    ?? await deps.tailor.getScore(cv.jobId, "base");
  return previous ? comparable(previous, job) : undefined;
}

/**
 * Score 2 for a tailored CV as a recruiter gets it: an AI change nobody confirmed reads in the Base wording. It starts
 * from the copy's own latest score while that speaks about this ad, else from the Base score (design 6.5), and its rise
 * guard reads the copy's start: the Base snapshot as a recruiter gets it. The person's level is the one a match/2 Base
 * score read: tailoring changes the wording, not the career. `base`: the job's Base score when the caller holds it.
 */
export async function scoreTailored(
  deps: { model: ModelDeps; tailor: TailorRepo },
  input: {
    userId: string; job: JobExtraction; base?: MatchScore | null;
    cv: { id: string; jobId: string; content: CvContent; review: Review | null; score: MatchScore | null; baseSnapshot: CvContent };
  },
): Promise<MatchScore> {
  const { cv, job } = input;
  const base = input.base === undefined ? await deps.tailor.getScore(cv.jobId, "base") : input.base;
  const own = cv.score ?? await deps.tailor.getScore(cv.jobId, "tailored", cv.id);
  return scoreMatch({ model: deps.model, similar: deps.tailor }, {
    userId: input.userId, view: recruiterView(cv.content, { job, review: cv.review, baseSnapshot: cv.baseSnapshot }), job,
    previous: usableScore(own, job) ?? base, startTexts: visibleTexts(recruiterView(cv.baseSnapshot, { job })),
    seniority: base?.policy === "match/2" ? base.cvSeniority : undefined,
  });
}

/**
 * The kept changes that take away words a requirement or keyword was met with before this step (26 Nov: a reworded
 * line lost "shared change documentation", the only evidence for "knowledge management", and the score fell 82 → 80).
 * Each change is tried alone on the step's starting CV: one that leaves fewer texts a recruiter gets quoting an evidence
 * part is dropped (a note or a line past a role's four does not count, as in the score).
 */
function evidenceDropped(
  labels: MatchLabel[] | undefined, start: CvContent, kept: { key: string; applied: Proposal }[], section: TailorSection, job: JobExtraction,
): Set<string> {
  const parts = [...new Set((labels ?? []).filter((label) => label.status !== "missing" && !label.inferred && label.evidence)
    .flatMap((label) => label.evidence!.split(" | ").map((part) => part.trim())).filter(Boolean))];
  if (parts.length === 0) return new Set();
  const count = (cv: CvContent) => {
    const texts = visibleTexts(recruiterView(cv, { job }));
    return parts.map((part) => texts.filter((text) => text.includes(part)).length);
  };
  const before = count(start);
  return new Set(kept.filter(({ applied }) => {
    const alone = structuredClone(start);
    apply(alone, applied, section);
    return count(alone).some((n, i) => n < before[i]!);
  }).map(({ key }) => key));
}

/**
 * Accepts the current section: writes the kept proposals into the tailored CV, records the review,
 * saves Score 2, and moves the run on (done after `layout`). The job's application status is never touched.
 */
export async function acceptSection(
  deps: { model: ModelDeps; tailor: TailorRepo; cv: CvRepo; jobs: JobRepo; now(): Date },
  input: { userId: string; run: TailorRun; job: Job; section: TailorSection; body: AcceptBody; redo?: boolean },
): Promise<{ run: TailorRun; score: MatchScore }> {
  const { run, section, body } = input;
  // A redo accepts a finished role (checked by the caller) and leaves the run where it is.
  if (!input.redo && (run.status === "done" || run.currentSection !== section)) {
    throw new ApiError(409, "section_not_current", "This section isn't the current step.");
  }
  const roleId = input.redo ? body.roleId ?? null : currentRole(run, section, body.roleId);
  if (!input.job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
  const doc = run.tailoredCvId ? await deps.tailor.readTailoredCv(run.tailoredCvId) : null;
  if (!doc) throw jobNotFound();

  const { content, review, notes } = await mergeStep(deps, {
    run, job: input.job.extracted, section, roleId, body, doc, proposals: run.proposals ?? [], fromBase: !!input.redo,
  });
  const score = await scoreTailored(deps, {
    userId: input.userId, cv: { id: doc.id, jobId: run.jobId, content, review, score: doc.score, baseSnapshot: doc.baseSnapshot }, job: input.job.extracted,
  });
  if (await deps.tailor.saveTailoredCv(doc.id, doc.version, { content, review, score }) === "conflict") {
    throw new ApiError(409, "version_conflict", "This tailored CV was saved somewhere else first.");
  }
  await deps.tailor.saveScore(run.jobId, "tailored", doc.id, score);

  if (notes.length > 0) {
    const base = (await deps.cv.get()).content;
    const roleIds = new Set(scoredItems(base).map(({ item }) => item.id));
    const fallback = newestRole(base.experience)?.id;
    const byRole = new Map<string, Note[]>();
    for (const { roleId, note } of notes) {
      const target = roleId && roleIds.has(roleId) ? roleId : fallback;
      if (target) byRole.set(target, [...(byRole.get(target) ?? []), note]);
    }
    for (const [roleId, list] of byRole) await deps.cv.addJobNotes(roleId, list);
  }

  if (input.redo) return { run, score };
  // The step's next item in CV order, then the next section after its last item (a role step starts on its first item).
  const order = roleId ? stepOrder(run, content, section) : [];
  const nextRole = roleId ? order[order.indexOf(roleId) + 1] ?? null : null;
  const next = nextRole ? section : run.sections[run.sections.indexOf(section) + 1] ?? null;
  const currentRoleId = nextRole ?? (isRoleSection(next) ? stepOrder(run, content, next)[0] ?? null : null);
  const updated = await deps.tailor.updateRun(run.id, {
    currentSection: next, status: next ? "running" : "done", ...(roleId || isRoleSection(next) ? { currentRoleId } : {}),
  });
  if (!updated) throw jobNotFound();
  return { run: updated, score };
}

/**
 * One step's proposals written into a copy of the tailored CV, with the step's review state: kept unless flagged (or
 * as the person chose), a change that drops met evidence left out. Saves nothing: the caller scores and saves.
 * `fromBase`: a role, project or volunteering role starts again from its Base wording (a redo, or a step written again).
 * `source`: the CV that wording is read from when it is not the Base CV itself (a copy in another language: its translation).
 */
export async function mergeStep(
  deps: { tailor: TailorRepo; cv: CvRepo; now(): Date },
  input: { run: TailorRun; job: JobExtraction; section: TailorSection; roleId: string | null; body: AcceptBody; doc: TailoredCv; proposals: Proposal[]; fromBase: boolean; source?: CvContent },
): Promise<{ content: CvContent; review: Review; notes: { roleId: string | null; note: Note }[]; changed: number }> {
  const { run, section, roleId, body, doc } = input;
  const content = structuredClone(doc.content);
  const source = async () => input.source ?? (await deps.cv.get()).content;
  if (input.fromBase && roleId) {
    // The redone proposals replace the role's earlier ones: start again from its Base wording.
    const baseRole = findScored(await source(), roleId)?.item;
    for (const list of [content.experience, content.projects, content.volunteering] as CvContent["experience"][]) {
      const at = list.findIndex((role) => role.id === roleId);
      if (baseRole && at >= 0) list[at] = structuredClone(baseRole);
    }
  }
  if (input.fromBase && section === "layout") {
    // Written again, the layout step starts from the person's own titles and section order.
    content.basics.titles = [...doc.baseSnapshot.basics.titles];
    content.layout.order = [...doc.baseSnapshot.layout.order];
  }
  if (section === "achievements" || isLightTailorSection(section)) {
    // The pass proposed changes on the Base items, so each accept of a lighter section starts again from them: items
    // added to the Base CV since the first tailoring appear, and "Keep the original" restores wording, order and hiding.
    const list = lightList(content, section);
    list.splice(0, list.length, ...structuredClone(lightList(await source(), section)));
  }
  const ids = new Set(section === "layout" ? LAYOUT_ITEMS : sectionItems(content, section, roleId).keys());
  // Lines added to this role on 27 Nov (`new-bullet:<roleId>:<n>`) are gone with its Base wording: so is their review state.
  const added = `${NEW_BULLET}:${roleId}:`;
  const decisions = new Map(body.decisions.map((d) => [d.itemId, d.keep]));
  const inferred = new Map(body.inferred.map((d) => [d.itemId, d.keep]));
  // A kept line the person reworded on the review (a bullet, a description, the summary). Never a flagged one:
  // its confirmation is recorded with the wording that was checked.
  const reworded = new Map(body.decisions.flatMap((d) => (d.keep && d.text !== undefined ? [[d.itemId, d.text] as const] : [])));
  const guessChoices = new Map(body.inferred.map((d) => [d.itemId, d.text === undefined ? { keep: d.keep } : { keep: d.keep, text: d.text }]));
  const flags = new Map(body.flags.map((f) => [f.questionId, f.confirmed]));
  const state: Record<string, ItemReview> = {};
  const notes: { roleId: string | null; note: Note }[] = [];
  const kept: { key: string; applied: Proposal }[] = [];
  for (const p of input.proposals.filter((proposal) => ids.has(proposal.itemId))) {
    const key = reviewKey(p);
    let keep: boolean | undefined;
    if (p.flags.length > 0) {
      // A flagged item stays only when the user confirms it; unanswered means the Base wording.
      const question = flagQuestionFor(run, section, p);
      keep = question ? flags.get(question.id) : undefined;
      if (keep && question) {
        notes.push({ roleId: question.roleId, note: NoteSchema.parse({
          id: newId(), question: question.text.slice(0, MAX_TEXT), answer: p.text.slice(0, MAX_LONG_TEXT), via: ["pick"], askedAt: deps.now().toISOString(), jobId: run.jobId,
        }) });
      }
    } else {
      keep = p.inferred ? inferred.get(key) ?? decisions.get(key) : decisions.get(key);
    }
    let applied = p;
    const own = reworded.get(key);
    if (own !== undefined && keep && !p.flags.length && !p.guesses?.length && (p.field === "text" || p.field === "description" || p.itemId === "summary")) {
      applied = { ...p, text: own };
    }
    if (p.guesses?.length && (keep ?? true)) {
      // Each summary guess is its own item: removed, edited, or left undecided (kept, unreviewed).
      const choices = p.guesses.map((_, i) => guessChoices.get(`${key}#${i}`));
      applied = { ...p, text: applyGuesses(p.text, p.guesses, choices) };
      p.guesses.forEach((guess, i) => {
        const choice = choices[i];
        state[`${key}#${i}`] = { kept: choice?.keep ?? true, inferred: true, reviewed: choice !== undefined,
          text: choice?.keep && choice.text !== undefined ? choice.text : guess.text, reason: guess.reason };
      });
    }
    // A guess keeps its reason, which the guided review shows.
    state[key] = { kept: keep ?? !p.flags.length, inferred: p.inferred, reviewed: keep !== undefined, text: applied.text,
      ...(p.inferred && p.reason ? { reason: p.reason } : {}) };
    if (keep ?? !p.flags.length) kept.push({ key, applied });
  }
  // A step must not end below where it started: a change that drops met evidence is left out, and its line keeps the
  // wording it had (shown as not kept).
  const dropped = evidenceDropped(await previousLabels(deps, { id: doc.id, jobId: run.jobId, score: doc.score }, input.job),
    structuredClone(content), kept, section, input.job);
  for (const { key, applied } of kept) {
    if (dropped.has(key)) {
      // The line's summary guesses went with it.
      for (const at of Object.keys(state)) if (at === key || at.startsWith(`${key}#`)) state[at] = { ...state[at]!, kept: false };
    }
    else apply(content, applied, section);
  }
  const parsed = CvContentSchema.safeParse(content);
  if (!parsed.success) throw new ApiError(502, "ai_failed", `Couldn't tailor ${section}. Try again.`);

  // A role's accept replaces only that role's items; the other roles keep their review.
  const others = roleId ? Object.fromEntries(Object.entries((doc.review?.[section] ?? {}) as Record<string, ItemReview>)
    // The lines added to this role before go with its earlier wording.
    .filter(([key]) => !ids.has(key) && !key.startsWith(added))) : {};
  const review: Review = { ...(doc.review ?? {}), [section]: { ...others, ...state } };
  return { content: parsed.data, review, notes, changed: kept.length - dropped.size };
}
