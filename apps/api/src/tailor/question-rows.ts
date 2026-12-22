// The questions before a tailoring, decided by code (design 2026-12-09, 6.7 and 6.8): from the Base score's labels, the
// job, the CV and the person's kept answers, which rows there are, what each stands for, whether its answer is already
// known, and which of them are asked. A model only writes their wording afterwards.
import {
  foldTerm, formsOf, hasTerm, labelWorth, languageGaps, languagesIn, onlyLanguages, raisedBy, termAt,
  type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type TailorQuestion as Question,
} from "@resumora/shared";
import { languageKey, skillKey, type BankRow } from "./answer-bank.ts";
import { readsJob } from "./score.ts";
import { NEGATIVE } from "./section-pass.ts";

/** The new rows one questions screen asks at most (design 6.7). A row whose answer is already known does not count. */
export const MAX_NEW_ROWS = 20;

/**
 * A row before it has its wording. skill: tick the roles a tool or skill was used in, or No. level: a language, with a
 * level to pick. holds: a certificate, yes or no.
 */
export type RowDraft = {
  kind: "skill" | "level" | "holds";
  /** The labels the row stands for: its requirements in the ad's order, then its keyword (the first of several, when it has more). */
  gaps: string[];
  /** The row's requirement; the first one when a language is asked for in several lines. */
  requirement?: { ref: string; text: string; kind: "must" | "nice"; category: string };
  /** The row's keyword, as the job spells it. */
  term?: string;
  /** A level row's language, by its English name. */
  language?: string;
  /** One of its requirements is a must-have, or its keyword stands in a must-have's line. */
  must: boolean;
  /** What the match gains once everything the row stands for is fully shown, by the score's own formula. */
  points: number;
  /** Where the row's first label stands among the score's labels: the ad's order. */
  place: number;
  /** The key the row's answer is kept under, when code can tell it before the wording. */
  bankKey?: string;
  /** The answer is already known: from the person's kept answers, or from what they said while enriching the CV. */
  known?: { from: "bank" | "enrich"; value: string; roleIds?: string[] };
};

/** A label's name as the score compares them: a keyword whatever its letter case. */
export const refKey = (ref: string) => (ref.startsWith("k:") ? ref.toLowerCase() : ref);
const termKey = (term: string) => term.trim().toLowerCase();

/**
 * The kept answer about a tool or skill called `name`: the one under the name's own key, else the one that carries
 * the name. An answer the wording call found to be the same tool under another name is kept under that other name's
 * key, and carries the name it was last asked under: its key alone would not find it again.
 */
export function keptUse(bank: readonly BankRow[], name: string): BankRow | undefined {
  const key = skillKey(name);
  return bank.find((row) => row.kind === "use" && row.key === key) ?? bank.find((row) => row.kind === "use" && skillKey(row.name) === key);
}

/**
 * What the person's kept answers say about a tool or skill: "No" for a kept no, "Yes" with the kept roles that are
 * still roles of the CV (in the CV's order). Nothing when no answer is kept under the key, or when every role of a
 * kept yes has left the CV: then the row is asked again as new.
 */
export function knownUse(bank: readonly BankRow[], key: string, cv: CvContent): RowDraft["known"] | undefined {
  const kept = bank.find((row) => row.key === key && row.kind === "use");
  if (kept?.answer === "no") return { from: "bank", value: "No" };
  if (kept?.answer !== "yes") return undefined;
  const roleIds = cv.experience.map((role) => role.id).filter((id) => kept.roleIds.includes(id));
  return roleIds.length > 0 ? { from: "bank", value: "Yes", roleIds } : undefined;
}

/** What the person's kept answers say about a language, by its key: the level picked, or "No" for "I don't speak it". */
export function knownLevel(bank: readonly BankRow[], key: string): RowDraft["known"] | undefined {
  const kept = bank.find((row) => row.key === key && row.kind === "level" && row.answer !== "yes");
  return kept && { from: "bank", value: kept.answer === "no" ? "No" : kept.answer };
}

/** What the person's kept answers say about a certificate, by its key: "Yes" or "No". */
export function knownHolds(bank: readonly BankRow[], key: string): RowDraft["known"] | undefined {
  const kept = bank.find((row) => row.key === key && row.kind === "holds");
  return kept && { from: "bank", value: kept.answer === "no" ? "No" : "Yes" };
}

/**
 * The CV's roles in which the enrichment already names a tool or skill, under any of `terms`, as a whole word: in one
 * of the role's facts, or in the answer of one of its enrichment notes. A note written for a job is not read, nor one
 * that answers no.
 */
export function enrichedRoles(cv: CvContent, terms: readonly string[]): string[] {
  const names = (text: string) => terms.some((term) => hasTerm(text, term));
  return cv.experience.filter((role) => (role.facts?.items ?? []).some(names)
    || role.notes.some((note) => note.jobId === undefined && !NEGATIVE.test(note.answer) && names(note.answer))).map((role) => role.id);
}

type Line = NonNullable<RowDraft["requirement"]>;
type Keyword = { ref: string; term: string };
/** A row being put together. `named`: the job's keywords standing in the requirement's line the row starts from. */
type Open = { kind: RowDraft["kind"]; lines: Line[]; keywords: Keyword[]; language?: string; named?: string[] };
const byPlace = (a: Line, b: Line) => Number(a.ref.slice(1)) - Number(b.ref.slice(1));

/** What may follow a role's name in a job's title: a bracket, a comma, a bar, or a dash with spaces around it. */
const AFTER_ROLE = /\s*[(\[,|]|\s[-–—]\s/u;
/**
 * True when a keyword is the job's own title: the whole title, or, for a keyword of two words or more, the role's name
 * the title starts with, up to its first bracket, comma, bar or spaced dash ("Data Engineer" in "Data Engineer (m/f/d) -
 * Cluj"). One word before such a mark can as well be a tool or a field ("Python (Django) Developer"): it stays a keyword.
 */
function isTitle(term: string, title: string): boolean {
  const folded = foldTerm(term);
  return folded === foldTerm(title) || (folded.includes(" ") && folded === foldTerm(title.split(AFTER_ROLE)[0]!));
}

/**
 * The job's keywords as the rows read them: as the job spells them, once each whatever their letter case, in the ad's
 * order, without the job's own title. `named`: the ones a line names, under their term or one of its forms.
 * `certified`: the ones a certificate's line names. A certificate is often called after its tool ("Zapier Certified
 * Expert"), so a keyword that the line holds only inside a longer one does not count: it is another thing.
 */
function keywordsOf(job: JobExtraction) {
  const terms = new Map<string, string>();
  for (const term of job.keywords ?? []) if (term.trim() && !isTitle(term, job.title) && !terms.has(termKey(term))) terms.set(termKey(term), term);
  const formsFor = (term: string) => [term, ...formsOf(job, term)];
  const stands = (text: string, term: string) => formsFor(term).some((form) => hasTerm(text, form));
  const named = (text: string) => [...terms.values()].filter((term) => stands(text, term));
  /** The text with a keyword taken out wherever it stands. */
  const without = (text: string, term: string) => {
    let left = text;
    for (const form of formsFor(term)) for (let at = termAt(left, form); at; at = termAt(left, form)) left = `${left.slice(0, at.start)}|${left.slice(at.end)}`;
    return left;
  };
  const certified = (text: string) => named(text).filter((term, _, all) => {
    const longer = all.filter((other) => stands(other, term) && !stands(term, other));
    return stands(longer.reduce(without, text), term);
  });
  return { terms, formsFor, stands, named, certified };
}

/** The line that asks for a certificate and names the keyword as one (`keywordsOf`): the first such line. */
export function certificateLineOf(job: JobExtraction): (term: string) => string | undefined {
  const { certified } = keywordsOf(job);
  const lines = job.requirements.filter((line) => line.category === "certification").map(({ text }) => ({ text, names: certified(text) }));
  return (term) => lines.find(({ names }) => names.includes(term))?.text;
}

/**
 * Every row there is to ask: the requirements' rows in the ad's order, then the rows of the keywords that joined none.
 * `labels` are asked about, each unless it is in `asked` or fully shown; the points are counted on `score` (the Base
 * score; after a lower match, the Base score with the fallen labels in place of its own). `cv` is the Base CV with its
 * header stripped.
 *
 * A requirement counts only while the score reads the job's lines as they are (`readsJob`), a keyword only while the
 * job still has it. A tool, skill, experience or other requirement and a keyword get a tick-the-roles row; a
 * certificate a yes-or-no row; a language requirement one level row per language it still asks for (`languageGaps`),
 * and all the lines and keywords of one language share its row; education gets none. A keyword about a language alone
 * ("German B2", "written English"), or one that names a language and stands in a language requirement's line, is read
 * as such a requirement is: never a tick-the-roles row, and no row at all when the CV shows the language at that level.
 *
 * A keyword's row joins a requirement's tick-the-roles or yes-or-no row when it is the one keyword of the job (shown
 * on the CV or not) standing in that line, under its term or one of its forms: the first such line. Then the two say
 * the same thing. In a certificate's line only the keywords it names as certificates count (`keywordsOf`). A
 * tick-the-roles line that names several of the job's keywords is asked through them: every tick-the-roles row with one
 * of those keywords stands for the line too, and the line has no row of its own. So nothing is asked twice, and a "Yes"
 * is about one tool, never about the line's others. The line keeps its own row only when no such row exists (each
 * keyword in it is fully shown, was asked before, is about a language, is the job's title, or joined a certificate's
 * row). A certificate's line that names several keywords waits for the wording, which says what each of them is
 * (`certificateRows`).
 *
 * A keyword that is the job's own title (`isTitle`) is left out here as if the job did not list it: no row, and it
 * counts in no line. A title is matched through the CV's title, not asked about. Jobs read before the keyword list
 * left the title out keep it among their keywords.
 *
 * Known before the wording: a level row by its language's key, a row with a keyword by the kept answer about that
 * keyword (`keptUse`), then by the enrichment. A requirement's row without a keyword and a certificate's row are
 * decided once they are worded.
 */
export function rowCandidates(input: {
  score: MatchScore; labels: readonly MatchLabel[]; job: JobExtraction; cv: CvContent; bank: readonly BankRow[]; asked?: ReadonlySet<string>;
}): RowDraft[] {
  const { score, job, cv, bank } = input;
  const { terms, formsFor, stands, named, certified } = keywordsOf(job);
  const asked = new Set([...(input.asked ?? [])].map(refKey));
  const open = input.labels.filter((label) => !asked.has(refKey(label.ref)) && labelWorth(label) < 1);

  const rows: Open[] = [];
  const levelRow = (language: string): Open => {
    let row = rows.find((one) => one.kind === "level" && one.language === language);
    if (!row) rows.push(row = { kind: "level", lines: [], keywords: [], language });
    return row;
  };

  const sameAd = readsJob(score, job);
  const lines = open.flatMap((label): Line[] => {
    const requirement = label.kind === "requirement" && sameAd ? job.requirements[Number(label.ref.slice(1))] : undefined;
    return requirement ? [{ ref: label.ref, text: requirement.text, kind: requirement.kind, category: requirement.category }] : [];
  }).sort(byPlace);
  for (const line of lines) {
    if (line.category === "language") for (const language of languageGaps(line.text, cv.languages)) levelRow(language).lines.push(line);
    else if (line.category !== "education") {
      const held = line.category === "certification";
      rows.push({ kind: held ? "holds" : "skill", lines: [line], keywords: [], named: held ? certified(line.text) : named(line.text) });
    }
  }

  const order = [...terms.keys()];
  const keywords = open.flatMap((label): Keyword[] => {
    const term = label.kind === "keyword" ? terms.get(termKey(label.ref.slice(2))) : undefined;
    return term ? [{ ref: label.ref, term }] : [];
  }).sort((a, b) => order.indexOf(termKey(a.term)) - order.indexOf(termKey(b.term)));
  const aboutLanguage = (term: string) => onlyLanguages(term)
    || (languagesIn(term).length > 0 && job.requirements.some((line) => line.category === "language" && stands(line.text, term)));
  for (const keyword of keywords) {
    if (aboutLanguage(keyword.term)) {
      for (const language of languageGaps(keyword.term, cv.languages)) levelRow(language).keywords.push(keyword);
      continue;
    }
    // The first line, in the ad's order, that names this keyword and no other: the two say the same thing.
    const says = rows.find((row) => row.named?.length === 1 && row.named[0] === keyword.term);
    if (says) says.keywords.push(keyword);
    else rows.push({ kind: "skill", lines: [], keywords: [keyword] });
  }
  // A tick-the-roles line that names several keywords is asked through the tick-the-roles rows that have one of them.
  const stay: Open[] = [];
  for (const row of rows) {
    const several = row.kind === "skill" && row.named && row.named.length > 1 ? row.named : [];
    const through = rows.filter((one) => one.kind === "skill" && one.keywords.some(({ term }) => several.includes(term)));
    if (through.length === 0) stay.push(row);
    else for (const one of through) one.lines.push(...row.lines);
  }

  const inMust = new Set([...terms.values()].filter((term) => job.requirements.some((line) => line.kind === "must" && stands(line.text, term))));
  const placeOf = (ref: string) => {
    const at = score.labels.findIndex((label) => refKey(label.ref) === refKey(ref));
    return at < 0 ? score.labels.length : at;
  };
  return stay.map((row): RowDraft => {
    const own = [...row.lines].sort(byPlace);
    const gaps = [...own.map((line) => line.ref), ...row.keywords.map((keyword) => keyword.ref)];
    const term = row.keywords[0]?.term;
    const draft: RowDraft = {
      kind: row.kind, gaps, ...(own[0] ? { requirement: own[0] } : {}), ...(term ? { term } : {}), ...(row.language ? { language: row.language } : {}),
      must: own.some((line) => line.kind === "must") || (!!term && inMust.has(term)),
      points: raisedBy(score, job, gaps), place: placeOf(gaps[0]!),
    };
    if (row.kind === "level" && row.language) {
      const bankKey = languageKey(row.language);
      const known = knownLevel(bank, bankKey);
      return { ...draft, bankKey, ...(known ? { known } : {}) };
    }
    if (row.kind !== "skill" || !term) return draft;
    const bankKey = keptUse(bank, term)?.key ?? skillKey(term);
    if (!bankKey) return draft;
    const roleIds = enrichedRoles(cv, formsFor(term));
    const known = knownUse(bank, bankKey, cv) ?? (roleIds.length > 0 ? { from: "enrich" as const, value: "Yes", roleIds } : undefined);
    return { ...draft, bankKey, ...(known ? { known } : {}) };
  });
}

/** Rows that say the same thing, as one: the first one's words and name, with every label the rows stand for. */
function asOne<Row extends RowDraft>(rows: readonly Row[], { score, job }: { score: MatchScore; job: JobExtraction }): Row {
  const first = rows[0]!;
  if (rows.length === 1) return first;
  const refs = [...new Set(rows.flatMap((row) => row.gaps))];
  const gaps = [...refs.filter((ref) => !ref.startsWith("k:")).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), ...refs.filter((ref) => ref.startsWith("k:"))];
  const requirement = rows.flatMap((row) => row.requirement ?? []).sort(byPlace)[0];
  return { ...first, gaps, ...(requirement ? { requirement } : {}), must: rows.some((row) => row.must),
    points: raisedBy(score, job, gaps), place: Math.min(...rows.map((row) => row.place)) };
}

/**
 * The rows once the wording call has said which keywords are certificates themselves (`isCertificate`): each of them is
 * asked about once, yes or no. Only a keyword without a line of its own, which a line that asks for a certificate names,
 * is taken for one: a "Yes" puts its name among the CV's certificates, so the reply's word alone is not enough.
 *
 * Like a tick-the-roles line that names several keywords, a certificate's line is asked through the yes-or-no rows whose
 * keyword it names ("PMP or CAPM certification"): each stands for the line too, and the line has no row of its own. It
 * keeps one when it names none of them (its keywords are tools, say). A certificate that such lines hold only inside a
 * longer one's name ("ITIL" in "ITIL 4 Foundation") is that one, called shorter: it joins its row.
 */
export function certificateRows<Row extends RowDraft>(
  rows: readonly Row[], isCertificate: (row: Row) => boolean, input: { score: MatchScore; job: JobExtraction },
): Row[] {
  const { stands, certified } = keywordsOf(input.job);
  const lineOf = certificateLineOf(input.job);
  const called = rows.filter((row) => row.kind === "skill" && row.term && !row.requirement && isCertificate(row));
  // Each row that stays, with the rows that join it.
  const stay = new Map<Row, Row[]>();
  for (const row of rows) {
    if (row.kind === "holds" && row.term) stay.set(row, [row]);
    else if (called.includes(row) && lineOf(row.term!)) {
      const certificate = { ...row, kind: "holds" as const };
      // The key it had is a tool's: a certificate's is made from its name.
      delete certificate.bankKey;
      stay.set(row, [certificate]);
    }
  }
  const held = [...stay.values()];
  for (const row of rows) {
    if (stay.has(row)) continue;
    const into = row.kind === "holds" ? held.filter(([one]) => certified(row.requirement!.text).includes(one!.term!))
      : called.includes(row) ? held.filter(([one]) => stands(one!.term!, row.term!)).slice(0, 1) : [];
    for (const same of into) same.push(row);
    if (into.length === 0) stay.set(row, [row]);
  }
  return rows.flatMap((row) => (stay.has(row) ? asOne(stay.get(row)!, input) : []));
}

/** The rows once the certificates have their names: lines that ask for one certificate under one name are one row. */
export function onePerCertificate<Row extends RowDraft>(rows: readonly Row[], input: { score: MatchScore; job: JobExtraction }): Row[] {
  const same = (row: Row) => (row.kind === "holds" && row.bankKey ? rows.filter((one) => one.kind === "holds" && one.bankKey === row.bankKey) : [row]);
  return rows.flatMap((row) => (same(row)[0] === row ? asOne(same(row), input) : []));
}

/**
 * The rows as they are shown: the new ones (no known answer) and the known ones, each with the most points first, then
 * the must-haves, then the ad's order. The new ones are cut to `max`; the known ones never are.
 */
export function pickRows<Row extends RowDraft>(rows: readonly Row[], max = MAX_NEW_ROWS): { fresh: Row[]; known: Row[] } {
  const ordered = [...rows].sort((a, b) => b.points - a.points || Number(b.must) - Number(a.must) || a.place - b.place);
  return { fresh: ordered.filter((row) => !row.known).slice(0, max), known: ordered.filter((row) => row.known) };
}

/**
 * Rows prepared ahead of a tailoring (a draft), as they stand for a run that starts now. A draft is tied to the CV a
 * recruiter reads, and the person's kept answers and the CV's enrichment change without changing that, so whether a
 * row's answer is known is worked out again: by the row's key in the kept answers, a tool or skill also by its name
 * (`keptUse`, whose key the row then takes), then by the enrichment under its name or another form the job keeps for
 * it. A row now answered comes back filled in; one whose answer is no longer known is asked again.
 * A row's suggestion of roles stands only on those roles' own lines as they are now, as when the row was built.
 * The new rows keep their order, a row asked again comes after them, and they are cut to `MAX_NEW_ROWS`; the known
 * rows follow, never cut. The rows given are not changed.
 */
export function refreshKnown(rows: readonly Question[], input: { bank: readonly BankRow[]; cv: CvContent; job: JobExtraction }): Question[] {
  const { bank, cv, job } = input;
  const lines = new Map(cv.experience.map((role) => [role.id, role.bullets.map((bullet) => bullet.text)]));
  const fresh: Question[] = [];
  const again: Question[] = [];
  const known: Question[] = [];
  for (const row of rows) {
    const bare = { ...row };
    delete bare.known;
    delete bare.from;
    delete bare.prefill;
    if (bare.suggestedRoleIds) {
      const hint = bare.hint ?? "";
      const suggested = hint ? bare.suggestedRoleIds.filter((roleId) => lines.get(roleId)?.some((line) => line.includes(hint))) : [];
      if (suggested.length > 0) bare.suggestedRoleIds = suggested;
      else {
        delete bare.suggestedRoleIds;
        delete bare.hint;
      }
    }
    let now: RowDraft["known"];
    if (row.kind === "level") now = row.bankKey ? knownLevel(bank, row.bankKey) : undefined;
    else if (row.kind === "holds") now = row.bankKey ? knownHolds(bank, row.bankKey) : undefined;
    else {
      const skill = row.skill?.trim() ?? "";
      const kept = bank.find((one) => one.kind === "use" && one.key === row.bankKey) ?? (skill ? keptUse(bank, skill) : undefined);
      if (kept) bare.bankKey = kept.key;
      const roleIds = skill ? enrichedRoles(cv, [skill, ...formsOf(job, skill)]) : [];
      now = (kept && knownUse(bank, kept.key, cv)) ?? (roleIds.length > 0 ? { from: "enrich", value: "Yes", roleIds } : undefined);
    }
    if (now) known.push({ ...bare, known: true, from: now.from, prefill: { value: now.value, ...(now.roleIds ? { roleIds: now.roleIds } : {}) } });
    else (row.known ? again : fresh).push(bare);
  }
  return [...[...fresh, ...again].slice(0, MAX_NEW_ROWS), ...known];
}
