// Manual evaluation: the role read as a whole, with the real AI. Each sample role goes through the end of a round the
// way the app runs it: the role is scored, the answers are saved on it, the lines the round touches are rewritten one
// at a time (a thin role also gets new lines from its answers), what the lines did not take is placed, and then the
// whole-role step reads the result. For each role the report shows the lines before, after the line writers and at the
// end, with the explanation, what was left out, the three scores, the tries (what each wrote, what became of it and
// what the step asked for next) and the seconds.
// Fictional roles only (cases.ts). The owner's case of 2 Dec 2026 is modelled with invented data: one line, and three
// answers that each carry the same scale.
// Run from apps/api: npx vitest run --config vitest.eval.config.ts eval/enrich/whole-role
// EVAL_CASE=<part of a case id> runs only the matching cases.
// EVAL_ROLE_FILE=<a JSON file outside the repo> adds a role of your own, with its answers as notes:
//   { "locale": "en", "appLanguage": "ro", "role": { ... } }
// The report is saved to node_modules/.cache/eval/whole-role-last.txt (the test runner may hide what a test prints).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  CLEAR_AT, ExperienceSchema, ROLE_LINES_MAX, applyChanges, emptyCv, fingerprint, needsOrder, numbersIn,
  type Change, type Experience, type Locale,
} from "@resumora/shared";
import { providersFromEnv, type AiCallLog, type ModelDeps } from "../../src/ai/call-model.ts";
import { memoryCvRepo } from "../../src/cv/memory-repo.ts";
import { brainDump } from "../../src/enrich/brain-dump.ts";
import { checkChanges } from "../../src/enrich/check-changes.ts";
import { improveBullet } from "../../src/enrich/improve.ts";
import { memoryInsightsRepo } from "../../src/enrich/memory-repo.ts";
import { scoreRole } from "../../src/enrich/score.ts";
import { placeAnswers } from "../../src/enrich/use-answers.ts";
import { wholeRole } from "../../src/enrich/whole-role.ts";
import { WHOLE_ROLE_CASES, type WholeRoleCase } from "./cases.ts";

const OUT = join(import.meta.dirname, "../../node_modules/.cache/eval/whole-role-last.txt");
const envPick = (k: string) => process.env[k] ?? "";
const squash = (text: string) => text.trim().replace(/\s+/g, " ");
const texts = (role: Experience) => role.bullets.map((b) => b.text.trim()).filter((text) => text !== "");

/** A role of the person running the eval, from a file outside the repo. Its text goes only into the report. */
function ownRole(): WholeRoleCase[] {
  const file = process.env.EVAL_ROLE_FILE;
  if (!file) return [];
  if (!existsSync(file)) throw new Error(`EVAL_ROLE_FILE not found: ${file}`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as { locale?: Locale; appLanguage?: Locale; role?: unknown };
  return [{
    id: "own-role", about: "A role from EVAL_ROLE_FILE.", locale: raw.locale ?? "en",
    ...(raw.appLanguage ? { appLanguage: raw.appLanguage } : {}), role: ExperienceSchema.parse(raw.role),
  }];
}

/** As the path does it: a placed line replaces the round's own change for that line (or the text of a line it adds). */
function withPlaced(changes: readonly Change[], placed: readonly Change[]): Change[] {
  const out = [...changes];
  for (const c of placed) {
    const i = c.kind === "bullet" ? out.findIndex((x) => (x.kind === "bullet" && x.bulletId === c.bulletId) || (x.kind === "new" && x.id === c.bulletId)) : -1;
    const own = out[i];
    if (!own || c.kind !== "bullet") out.push(c);
    else if (own.kind === "new") out[i] = { ...own, text: c.text };
    else out[i] = { ...c, id: own.id };
  }
  return out;
}

/** The numbers that stand in more than one line: "40-60 in 3 lines". Empty when each number is said once. */
function repeated(lines: readonly string[]): string {
  const count = new Map<string, number>();
  for (const line of lines) for (const n of new Set(numbersIn(line))) count.set(n, (count.get(n) ?? 0) + 1);
  return [...count].filter(([, n]) => n > 1).map(([number, n]) => `${number} in ${n} lines`).join(", ");
}

/**
 * One answer of the model for the whole-role step: the pieces of work it listed, its lines, and the remarks it was sent
 * with (none on the first try). graded: the role as the grader then got it, and the lines it read as repeats.
 * closed: the step that made this try has answered, so a later grading is not about it.
 */
type Try = {
  remarks: string[]; work: string[]; lines: string[]; closed?: boolean;
  graded?: { listed: { id: string; text: string }[]; repeats: { id: string; of: string | null }[] };
};

/** fetch, with each answered whole-role request noted (what the step asked again for, what came back) and the grading that followed it. */
function tracing(tries: Try[]): typeof fetch {
  return async (input, init) => {
    const res = await fetch(input, init);
    try {
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
        messages?: { content?: unknown }[]; response_format?: { json_schema?: { name?: string } };
      };
      const task = body.response_format?.json_schema?.name;
      const user = String(body.messages?.[1]?.content ?? "");
      const content = async () => ((await res.clone().json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "{}";
      const last = tries.at(-1);
      if (res.ok && task === "enrich_whole_role") {
        const block = /<remarks>\n([\s\S]*?)\n<\/remarks>/.exec(user)?.[1] ?? "";
        const given = JSON.parse(await content()) as { work?: string[]; lines?: { text?: string }[] };
        tries.push({
          remarks: block.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2)),
          work: given.work ?? [], lines: (given.lines ?? []).map((l) => l.text ?? ""),
        });
      } else if (res.ok && task === "enrich_score" && last && !last.closed && !last.graded) {
        const listed = JSON.parse(/Bullets to grade \(JSON, each \{ id, text \}\):\n(.*)\n/.exec(user)?.[1] ?? "[]") as { id: string; text: string }[];
        const graded = JSON.parse(await content()) as { bullets?: { id?: string; issue?: string; duplicateOf?: string | null }[] };
        last.graded = {
          listed,
          repeats: (graded.bullets ?? []).filter((b) => b.duplicateOf != null || b.issue === "duplicate").map((b) => ({ id: b.id ?? "", of: b.duplicateOf ?? null })),
        };
      }
    } catch {
      // The trace is best effort: the run goes on without it.
    }
    return res;
  };
}

/** What the step logged about a try it did not use as it came ("whole role try"): numbers and kinds, no text. */
type Noted = { attempt?: number; outcome?: string; problems?: string[]; score?: number; floor?: number; repeats?: number; numbers?: number; twice?: number; leftOut?: number };

/** What became of a try, from the step's own log line for it. No line: the try was given as it came. */
function verdict(e: Noted | undefined): string {
  if (!e) return "given as it came";
  if (e.outcome === "checks") return `refused, rules broken: ${(e.problems ?? []).join(", ")}`;
  if (e.outcome === "ungraded") return "refused, could not be graded";
  if (e.outcome === "same") return "the same lines again, so the earlier try stands";
  if (e.outcome === "failed") return "could not run (the AI service failed), so the earlier try stands";
  const open = `${e.repeats ?? 0} read as a repeat, ${e.numbers ?? 0} numbers in more than one line, ${e.twice ?? 0} lines with a number said twice, ${e.leftOut ?? 0} left out with room`;
  return e.outcome === "score" ? `refused, score ${e.score} is below the start, ${e.floor} (${open})`
    : `can be used, score ${e.score} against ${e.floor} at the start; asked once more (${open})`;
}

type Row = {
  id: string; outcome: string; tries: number; seconds: number; before: number; written: number; final: number;
  start: number | null; linesOnly: number | null; end: number | null; repeats: string; kept: boolean | null;
};

async function round(c: WholeRoleCase, model: ModelDeps, tries: Try[], noted: Noted[], say: (line: string) => void): Promise<Row> {
  const cv = memoryCvRepo();
  // As in the app: the role is scored before its questions are asked, and the answers are saved as notes afterwards.
  // The score is kept by the role's fingerprint, which the notes are not part of, so the step compares with that score.
  const first = await cv.save({ ...emptyCv(c.locale), experience: [{ ...c.role, notes: [] }] }, 0);
  const deps = { cv, insights: memoryInsightsRepo("eval"), model, userId: "eval", questionLanguage: c.appLanguage ?? c.locale };
  const input = { roleId: c.role.id, fingerprint: fingerprint(c.role, c.locale) };
  const list = (lines: readonly string[]) => lines.forEach((text, i) => say(`    ${i + 1}. ${text}`));

  say("");
  say(`=== ${c.id} (CV in ${c.locale}, app in ${c.appLanguage ?? c.locale}) · ${c.role.title}, ${c.role.company} ===`);
  say(`  ${c.about}`);
  const start = await scoreRole(deps, input);
  await cv.save({ ...emptyCv(c.locale), experience: [c.role] }, first.version);
  say(`  before (score ${start.score ?? "none"}${start.thin ? ", thin" : ""}):`);
  list(texts(c.role));
  if (c.role.notes.length) say("  answers:");
  for (const n of c.role.notes) say(`    - ${n.question} -> ${n.answer}${n.bulletId ? ` [about line ${c.role.bullets.findIndex((b) => b.id === n.bulletId) + 1}]` : " [about the role]"}`);

  // The round's line writers: a line with an answer, a weak line, and every line below the top grade when an answer
  // was about the whole role. A thin role with such an answer also gets new lines from its answers.
  const answeredLines = new Set(c.role.notes.flatMap((n) => (n.bulletId ? [n.bulletId] : [])));
  const answeredRole = c.role.notes.some((n) => !n.bulletId);
  const grades = new Map(start.bullets.map((b) => [b.id, b.score]));
  const upTo = answeredRole ? 100 : CLEAR_AT;
  let changes: Change[] = [];
  for (const b of c.role.bullets) {
    if (b.text.trim() === "" || !(answeredLines.has(b.id) || (grades.get(b.id) ?? 0) < upTo)) continue;
    try {
      const answer = await improveBullet(deps, { ...input, bulletId: b.id });
      if ("proposal" in answer && squash(answer.proposal.text) !== squash(b.text)) changes.push({ id: `bullet:${b.id}`, kind: "bullet", bulletId: b.id, text: answer.proposal.text });
    } catch (err) {
      say(`  ! the line writer failed for line ${b.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (start.thin && answeredRole) {
    try {
      const dump = await brainDump(deps, { ...input, source: "answers" });
      for (const p of dump.proposals) changes.push({ id: `new-${p.id}`.slice(0, 64), kind: "new", text: p.text });
    } catch (err) {
      say(`  ! new lines from the answers failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const questions = [...new Set(c.role.notes.map((n) => n.question))].slice(0, 20);
  if (questions.length) {
    try {
      changes = withPlaced(changes, (await placeAnswers(deps, { ...input, changes, questions })).changes);
    } catch (err) {
      say(`  ! placing the answers failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const written = texts(applyChanges(c.role, changes));

  // The app runs the step only when the round changed a line or the role needs order (over four lines, or a repeat).
  const runs = changes.length > 0 || needsOrder(c.role, start);
  const from = tries.length;
  const fromNoted = noted.length;
  const t0 = Date.now();
  let outcome = runs ? "failed" : "not run";
  let answer: Awaited<ReturnType<typeof wholeRole>> | null = null;
  if (runs) {
    try {
      answer = await wholeRole(deps, { ...input, changes, questions });
      outcome = answer.ok ? "ok" : answer.reason;
    } catch (err) {
      say(`  ! the whole-role step failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const seconds = Math.round((Date.now() - t0) / 100) / 10;
  const made = tries.slice(from);
  for (const t of made) t.closed = true;

  // What the round shows without the step: the line changes, checked as before (what would lower the score is held).
  const check = changes.length ? await checkChanges(deps, { ...input, changes, hold: true }).catch(() => null) : null;
  const linesOnly = check ? check.result.score : start.score;
  say(`  after the line writers (${changes.length} change${changes.length === 1 ? "" : "s"}; score with these only: ${linesOnly ?? "none"}${check?.held.length ? `, ${check.held.length} held` : ""}):`);
  list(written);
  if (repeated(written)) say(`    said more than once: ${repeated(written)}`);

  const final = answer?.ok ? texts(applyChanges(c.role, answer.changes))
    : check ? texts(applyChanges(c.role, changes.filter((ch) => check.kept.includes(ch.id)))) : written;
  const end = answer?.ok ? answer.result.score : linesOnly;
  say(`  whole role: ${outcome} · ${made.length} ${made.length === 1 ? "try" : "tries"} · ${seconds} s`);
  // Each try: what became of it (from the step's log), the work it listed, its lines, and what was sent back about them.
  const log = noted.slice(fromNoted);
  const given = answer?.ok ? final.map(squash).join("\n") : null;
  made.forEach((t, i) => {
    const shown = given !== null && t.lines.map(squash).filter((text) => text !== "").join("\n") === given;
    say(`    try ${i + 1}: ${verdict(log.find((e) => e.attempt === i + 1))}${shown ? " · THESE LINES ARE SHOWN" : ""}`);
    say(`      work listed: ${t.work.join(" · ") || "none"}`);
    t.lines.forEach((text) => say(`      · ${text}`));
    if (t.graded) {
      // The role as the grader got it, when that is not the try's own lines in their order.
      const got = t.graded.listed.map((l) => squash(l.text)).filter((text) => text !== "");
      if (got.join("\n") !== t.lines.map(squash).filter((text) => text !== "").join("\n")) {
        say(`      the grader got ${got.length} lines:`);
        got.forEach((text) => say(`        - ${text}`));
      }
      const textOf = (id: string | null) => JSON.stringify(t.graded!.listed.find((l) => l.id === id)?.text ?? id ?? "?");
      for (const r of t.graded.repeats) say(`      the grader read ${textOf(r.id)} as a repeat of ${textOf(r.of)}`);
    }
    for (const r of made[i + 1]?.remarks ?? []) say(`      remark: ${r}`);
  });
  if (answer?.ok) {
    say(`    why: ${answer.why}`);
    say(`    left out: ${answer.leftOut.length ? answer.leftOut.join("; ") : "nothing"}`);
  }
  say(`  what the person is shown (score ${end ?? "none"}${answer?.ok ? "" : ", the line changes"}):`);
  list(final);
  if (repeated(final)) say(`    said more than once: ${repeated(final)}`);
  // "kept": a line no answer was about, and that the line writers left alone, is still on the page word for word.
  const touched = new Set(changes.flatMap((ch) => (ch.kind === "bullet" || ch.kind === "remove" ? [ch.bulletId] : [])));
  const shown = new Set(final.map(squash));
  const kept = c.expect === "kept" ? c.role.bullets.filter((b) => !touched.has(b.id) && b.text.trim() !== "").every((b) => shown.has(squash(b.text))) : null;
  if (kept !== null) say(`  expected: the lines the round did not touch stay word for word: ${kept ? "yes" : "NO"}`);
  return {
    id: c.id, outcome, tries: made.length, seconds, before: texts(c.role).length, written: written.length, final: final.length,
    start: start.score, linesOnly, end, repeats: repeated(final), kept,
  };
}

it("the whole-role step on sample roles", async () => {
  const calls: AiCallLog[] = [];
  const tries: Try[] = [];
  const model: ModelDeps = {
    providers: providersFromEnv({
      OPENROUTER_API_KEY: envPick("OPENROUTER_API_KEY"), OPENROUTER_MODEL: envPick("OPENROUTER_MODEL"),
      OPENAI_API_KEY: envPick("OPENAI_API_KEY"), OPENAI_MODEL: envPick("OPENAI_MODEL"),
    }),
    fetch: tracing(tries),
    logCall: async (entry: AiCallLog) => void calls.push(entry),
  };
  const only = process.env.EVAL_CASE;
  const cases = [...WHOLE_ROLE_CASES, ...ownRole()].filter((c) => !only || c.id.includes(only));
  const report: string[] = [];
  const say = (line: string) => { report.push(line); console.log(line); };
  // The step logs one line for each try it did not use as it came: kept here for the report, everything else passes.
  const noted: Noted[] = [];
  const plainError = console.error;
  console.error = (...args: unknown[]) => {
    try {
      const entry = JSON.parse(String(args[0])) as Noted & { msg?: string };
      if (entry.msg === "whole role try") return void noted.push(entry);
    } catch {
      // Not a log entry of the step.
    }
    plainError(...args);
  };
  const started = Date.now();
  say("=== the role read as a whole ===");
  const rows: Row[] = [];
  try {
    for (const c of cases) rows.push(await round(c, model, tries, noted, say));
  } finally {
    console.error = plainError;
  }

  say("");
  say("case | outcome | tries | seconds | lines before > written > shown | score start > lines only > shown | said more than once");
  for (const r of rows) {
    say(`${r.id} | ${r.outcome} | ${r.tries} | ${r.seconds} | ${r.before} > ${r.written} > ${r.final} | ${r.start ?? "-"} > ${r.linesOnly ?? "-"} > ${r.end ?? "-"} | ${r.repeats || "-"}${r.kept === false ? " | an untouched line was CHANGED" : ""}`);
  }
  const used = [...new Set(calls.filter((l) => l.status === "ok").map((l) => `${l.provider}/${l.model}`))].join(", ");
  const refused = calls.filter((l) => l.status === "error").length;
  say(`model calls answered: ${calls.length - refused} · ${used}${refused ? ` · ${refused} requests refused by a provider and sent to the next one` : ""} · run length ${Math.round((Date.now() - started) / 1000)} s`);
  mkdirSync(join(OUT, ".."), { recursive: true });
  writeFileSync(OUT, report.join("\n"));

  expect(rows).toHaveLength(cases.length);
  // What the code guarantees whenever the step answers with a role: at most four lines, and no lower score.
  for (const r of rows.filter((x) => x.outcome === "ok")) {
    expect(r.final).toBeLessThanOrEqual(ROLE_LINES_MAX);
    expect(r.end ?? 0).toBeGreaterThanOrEqual(r.start ?? 0);
  }
});
