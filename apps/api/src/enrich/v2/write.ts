import {
  ANALYSIS_POLICY, AskedCriterionSchema, LINE_MAX_CHARS, LineFactSchema, ResultMarkSchema, SkippableSchema,
  analysisFingerprint, formIssues, hasUnknownNumber, lostFacts, newId, roleMarks, scoreV2,
  type Bullet, type Experience, type Locale, type Marks, type RoleResult, type Skippable,
} from "@resumora/shared";
import { z } from "zod";
import { callModel } from "../../ai/call-model.ts";
import { ApiError } from "../../errors.ts";
import { aiError } from "../score.ts";
import { analyzeRole, type AnalyzeDeps } from "./analyze.ts";
import { fixExplanation } from "./explain.ts";
import { step5System, step5User, step6System, step6User, type WriterAnswer } from "./prompts.ts";
import { savedRole } from "./shape.ts";

const id = z.string().min(1).max(64);
export const WriteAnswerSchema = z.object({
  questionId: id,
  criterion: AskedCriterionSchema,
  /** The line the part is about; "" for a part about the role as a whole (a role with no lines). */
  lineId: z.string().max(64),
  text: z.string().max(2000),
  /** option: a picked (maybe edited) option; free: typed or spoken; skip: "Sari peste"; na: "Nu se aplică". */
  kind: z.enum(["option", "free", "skip", "na"]),
});
export type WriteAnswer = z.infer<typeof WriteAnswerSchema>;
export const WriteRoleBodySchema = z.object({ roleId: id, fingerprint: z.string().min(1).max(64), answers: z.array(WriteAnswerSchema).min(1).max(12) });

export type WrittenLine = { id: string; text: string; before?: string; usedAnswers: string[]; kept?: string };
export type WriteRoleAnswer = {
  lines: WrittenLine[];
  flaggedUnclear: { id: string; why: string }[];
  flaggedSupport: { id: string; old: string; new: string; why: string }[];
  explanation: string;
  /** Criteria the person marked "Nu se aplică", to keep on the role (with those it had). */
  skipped: Skippable[];
  scoreBefore: number | null;
  scoreAfter: number | null;
  drop: boolean;
  /** The analysis of the role as proposed, stored as pending for its fingerprint. */
  result: RoleResult;
};

const WriterSchema = z.object({ lines: z.array(z.object({ id: z.string(), text: z.string(), usedAnswers: z.array(z.string()) })), explanation: z.string() });
type Written = z.infer<typeof WriterSchema>;
const GradeSchema = z.object({
  lines: z.array(LineFactSchema),
  readable: z.array(z.object({ id: z.string(), ok: z.boolean(), why: z.string() })),
  supported: z.array(z.object({ id: z.string(), ok: z.boolean(), added: z.string() })),
  result: ResultMarkSchema,
});
type Graded = z.infer<typeof GradeSchema>;

const WRITE_TOKENS = (lines: number) => Math.min(8000, 1200 + 300 * Math.max(lines, 4));

/** changedUntouched: lines the writer changed though they had no answer and no form problem (asked again, then ignored). */
/**
 * Answers are in the app's language and the writer puts them into the CV's: a plain capitalised word an answer brings
 * ("București", "January") may come back translated ("Bucharest", "ianuarie"), so it is not counted as lost then. Acronyms,
 * names with an inner capital or digits ("SAP", "HubSpot", "S4") stay required, and so does any name the line already had.
 */
const translatable = (fact: string, line: string) => /^\p{Lu}\p{Ll}+$/u.test(fact) && !line.toLowerCase().includes(fact.toLowerCase());

type Check = { structure: boolean; lost: Record<string, string[]>; tooLong: string[]; changedUntouched: string[] };
type Line = Bullet & { before?: string; usedAnswers: string[]; kept?: string };

const keptWords = (appLang: Locale) =>
  appLang === "ro"
    ? { lost: (what: string) => `l-am păstrat ca să nu pierd ${what}`, invented: "l-am păstrat ca să nu adaug cifre pe care nu le-ai dat", long: "l-am păstrat ca să rămână sub 500 de caractere", line: "Rândul" }
    : { lost: (what: string) => `kept it so as not to lose ${what}`, invented: "kept it so as not to add numbers you didn't give", long: "kept it to stay under 500 characters", line: "Line" };

/**
 * Steps 5 and 6 for one role (5 Dec 2026): the writer puts the answers into the role (one retry when it loses a fact,
 * breaks the lines' structure or runs over 500 characters; a line that still loses something stays as it was), then a
 * grader checks each changed line is readable and supported (one combined fix and a second grade). Marks of criteria
 * the person did not answer stay as the analysis had them. Nothing is saved to the CV: the person approves each line.
 */
export async function writeRole(deps: AnalyzeDeps, input: z.infer<typeof WriteRoleBodySchema>): Promise<WriteRoleAnswer> {
  const { role, content } = await savedRole(deps.cv, input.roleId, input.fingerprint);
  const analysis = await analyzeRole(deps, { roleId: input.roleId, fingerprint: input.fingerprint });
  const locale = content.locale;
  const appLang = deps.questionLanguage ?? locale;
  const marksBefore = analysis.analysis!.marks;
  const questions = new Map(analysis.analysis!.questions.map((q) => [q.id, q]));

  const given = input.answers.filter((a) => a.kind === "option" || a.kind === "free").filter((a) => a.text.trim());
  const skipped = [...new Set<Skippable>([...(role.skipped ?? []), ...input.answers.flatMap((a) => (a.kind === "na" && SkippableSchema.safeParse(a.criterion).success ? [a.criterion as Skippable] : []))])];
  if (!given.length && skipped.length === (role.skipped ?? []).length) throw new ApiError(400, "nothing_to_write", "Every question was skipped: the role stays as it is.");

  const empty = !role.bullets.length;
  const ids = new Set(role.bullets.map((b) => b.id));
  const answers: (WriterAnswer & { lineId: string })[] = given.map((a, i) => {
    const q = questions.get(a.questionId);
    const part = q?.parts.find((p) => p.criterion === a.criterion && p.lineId === a.lineId) ?? q?.parts.find((p) => p.criterion === a.criterion);
    const lineId = ids.has(a.lineId) ? a.lineId : ids.has(q?.lineId ?? "") ? q!.lineId : "";
    return { id: `a${i + 1}`, criterion: a.criterion, question: q ? `${q.text}${part ? ` (${part.prompt})` : ""}` : a.criterion, answer: a.text.trim(), lineId };
  });
  const byLine: Record<string, WriterAnswer[]> = {};
  for (const { lineId, ...a } of answers) (byLine[lineId] ??= []).push(a);
  const issues = formIssues(role.bullets);
  const answerTexts = (lineId: string) => (byLine[lineId] ?? []).map((a) => a.answer);
  const rewrite = (lineId: string) => Boolean((byLine[lineId] ?? []).length || issues[lineId]);

  const before = scoreV2(marksBefore, role.bullets, role.skipped ?? []);
  if (!given.length) {
    // Only "Nu se aplică": no line changes, the score leaves those criteria out.
    const after = scoreV2(marksBefore, role.bullets, skipped);
    const result = pendingResult(role, locale, skipped, role.bullets, analysis.analysis!.lines, marksBefore, after, appLang);
    await deps.insights.putPending(role.id, result);
    return { lines: role.bullets.map((b) => ({ ...b, usedAnswers: [] })), flaggedUnclear: [], flaggedSupport: [], explanation: "", skipped, scoreBefore: before, scoreAfter: after, drop: false, result };
  }

  const system5 = step5System(locale, appLang, role.current, empty);
  const user5 = step5User(role, byLine, issues);
  const write = async (user: string) => {
    try {
      return await callModel(deps.model, { userId: deps.userId, task: "enrich_v2_write", schema: WriterSchema, system: system5, user, maxOutputTokens: WRITE_TOKENS(role.bullets.length) });
    } catch (err) {
      aiError(err);
    }
  };
  const check = (w: Written): Check => {
    const res: Check = { structure: true, lost: {}, tooLong: [], changedUntouched: [] };
    if (!empty) res.structure = w.lines.map((l) => l.id).join(",") === role.bullets.map((b) => b.id).join(",");
    for (const l of w.lines) {
      const b = role.bullets.find((x) => x.id === l.id);
      const sources = b ? [b.text, ...answerTexts(b.id)] : [];
      const lost = b ? lostFacts(sources, l.text, locale).filter((f) => appLang === locale || !translatable(f, b.text)) : [];
      const invented = b && hasUnknownNumber(l.text, [...sources, ...answerTexts("")]);
      if (lost.length || invented) res.lost[l.id] = invented ? [...lost, "?"] : lost;
      if (l.text.length > LINE_MAX_CHARS) res.tooLong.push(l.id);
      if (b && !rewrite(b.id) && l.text.trim() !== b.text) res.changedUntouched.push(l.id);
    }
    if (empty) {
      const all = answers.map((a) => a.answer);
      const lost = lostFacts(all, w.lines.map((l) => l.text).join(" "), locale).filter((f) => appLang === locale || !translatable(f, ""));
      if (lost.length || w.lines.some((l) => hasUnknownNumber(l.text, all))) res.lost.all = lost;
      if (!w.lines.length || w.lines.length > 4) res.structure = false;
    }
    return res;
  };
  const build = (w: Written, c: Check): Line[] | null => {
    const kept = keptWords(appLang);
    if (empty) return c.structure && !c.lost.all && !c.tooLong.length ? w.lines.map((l) => ({ id: l.id, text: l.text.trim(), usedAnswers: l.usedAnswers })) : null;
    if (!c.structure) return null;
    return role.bullets.map((b) => {
      const l = w.lines.find((x) => x.id === b.id)!;
      if (!rewrite(b.id) || l.text.trim() === b.text) return { ...b, usedAnswers: [] };
      const lost = c.lost[b.id]?.filter((x) => x !== "?");
      if (c.lost[b.id]) return { ...b, usedAnswers: [], kept: lost?.length ? kept.lost(lost.join(", ")) : kept.invented };
      // A line already over 500 takes the new text: keeping it would drop the answer and fix nothing.
      if (c.tooLong.includes(b.id) && b.text.length <= LINE_MAX_CHARS) return { ...b, usedAnswers: [], kept: kept.long };
      return { id: b.id, text: l.text.trim(), before: b.text, usedAnswers: l.usedAnswers };
    });
  };

  let w = await write(user5);
  let c = check(w);
  if (!c.structure || c.changedUntouched.length || Object.keys(c.lost).length || c.tooLong.length) {
    const notes: string[] = [];
    if (!c.structure) notes.push("you changed the lines' ids or their number");
    if (c.changedUntouched.length) notes.push(`you changed lines that have no answers and no form problem, copy them exactly: ${c.changedUntouched.join(", ")}`);
    if (Object.keys(c.lost).length) notes.push(`you lost these, keep every one: ${JSON.stringify(c.lost)}`);
    if (c.tooLong.length) notes.push(`these lines are over 500 characters, condense them under 500 and put the added result at the end: ${c.tooLong.join(", ")}`);
    const again = await write(`${user5}\n\nYour previous answer had problems: ${notes.join("; ")}. Write it again.`).catch(() => null);
    if (again) {
      w = again;
      c = check(again);
    }
  }
  let lines = build(w, c);
  if (!lines) throw new ApiError(502, "ai_bad_answer", "The AI gave an answer we couldn't use. Try again.");
  let explanation = w.explanation;

  const changesFor = (ls: Line[]) => Object.fromEntries(ls.filter((l) => l.before !== undefined).map((l) => [l.id, { old: l.before!, answers: answerTexts(l.id) }]));
  const grade = async (ls: Line[]): Promise<Graded> => {
    try {
      return await callModel(deps.model, {
        userId: deps.userId, task: "enrich_v2_grade", schema: GradeSchema,
        system: step6System(appLang), user: step6User({ ...role, bullets: ls }, changesFor(ls)), maxOutputTokens: WRITE_TOKENS(ls.length),
      });
    } catch (err) {
      aiError(err);
    }
  };
  const changed = (ls: Line[]) => new Set(ls.filter((l) => l.before !== undefined || empty).map((l) => l.id));
  const unclear = (g: Graded, ls: Line[]) => g.readable.filter((x) => !x.ok && changed(ls).has(x.id));
  const unsupported = (g: Graded, ls: Line[]) => g.supported.filter((x) => !x.ok && ls.some((l) => l.id === x.id && l.before !== undefined));
  let g = await grade(lines);
  const firstUnclear = unclear(g, lines);
  const firstUnsupported = unsupported(g, lines);
  if (firstUnclear.length || firstUnsupported.length) {
    const notes: string[] = [];
    if (firstUnclear.length) notes.push(`A reader could not understand these lines: ${JSON.stringify(firstUnclear.map((x) => ({ id: x.id, why: x.why })))}. Write them so each one reads clearly, keeping every fact.`);
    if (firstUnsupported.length) notes.push(`These lines claim something that is neither in the old line nor in the answers: ${JSON.stringify(firstUnsupported.map((x) => ({ id: x.id, added: x.added })))}. Remove it; never change who did the work.`);
    const fixed = await write(`${user5}\n\n${notes.join("\n")}`).catch(() => null);
    const fixedLines = fixed ? build(fixed, check(fixed)) : null;
    const regraded = fixedLines ? await grade(fixedLines).catch(() => null) : null;
    if (fixed && fixedLines && regraded) {
      lines = fixedLines;
      g = regraded;
      explanation = fixed.explanation;
    }
  }

  const words = keptWords(appLang);
  const answeredLines = new Set(answers.map((a) => a.lineId));
  explanation = fixExplanation(explanation, lines, role.bullets, answeredLines, appLang);
  const keptNotes = lines.flatMap((l, i) => (l.kept ? [`${words.line} ${i + 1}: ${l.kept}.`] : []));
  if (keptNotes.length) explanation = `${explanation} ${keptNotes.join(" ")}`;

  // A new role's lines get ids of their own once written.
  const final: Line[] = empty ? lines.map((l) => ({ ...l, id: newId() })) : lines;
  const rename = new Map(lines.map((l, i) => [l.id, final[i]!.id]));
  const graded = g.lines.flatMap((f) => (rename.has(f.id) ? [{ ...f, id: rename.get(f.id)! }] : []));
  const bullets = final.map(({ id: lineId, text }) => ({ id: lineId, text }));
  const after = roleMarks(graded, { ...g.result, lines: g.result.lines.flatMap((l) => (rename.has(l) ? [rename.get(l)!] : [])) }, bullets);
  const answered = new Set(answers.map((a) => a.criterion));
  const locked: Marks = {
    what: answered.has("what") || empty ? after.what : marksBefore.what,
    result: answered.has("result") || empty ? after.result : marksBefore.result,
    tools: answered.has("tools") || empty ? after.tools : marksBefore.tools,
    size: answered.has("size") || empty ? after.size : marksBefore.size,
    form: after.form,
  };
  const scoreAfter = scoreV2(locked, bullets, skipped);
  const result = pendingResult(role, locale, skipped, bullets, graded, locked, scoreAfter, appLang);
  await deps.insights.putPending(role.id, result);

  const flaggedSupport = unsupported(g, lines).flatMap((x) => {
    const l = lines!.find((y) => y.id === x.id);
    return l?.before !== undefined ? [{ id: rename.get(x.id) ?? x.id, old: l.before, new: l.text, why: x.added }] : [];
  });
  return {
    lines: final,
    flaggedUnclear: unclear(g, lines).map((x) => ({ id: rename.get(x.id) ?? x.id, why: x.why })),
    flaggedSupport,
    explanation,
    skipped,
    scoreBefore: before,
    scoreAfter,
    drop: before !== null && scoreAfter !== null && scoreAfter < before,
    result,
  };
}

/** The analysis of the role as proposed: no questions (they were just answered), stored for the new fingerprint. */
function pendingResult(
  role: Experience, locale: Locale, skipped: Skippable[], bullets: Bullet[], lines: z.infer<typeof LineFactSchema>[], marks: Marks, score: number | null, appLang: Locale,
): RoleResult {
  const next: Experience = { ...role, bullets, skipped };
  return {
    roleId: role.id, policy: ANALYSIS_POLICY, fingerprint: analysisFingerprint(next, locale), score,
    bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: bullets.length <= 1, questionLanguage: appLang,
    analysis: { lines, marks, questions: [] },
  };
}
