import type { CvContent, Experience } from "./cv.ts";

/** Longest bullet or proposal we accept (the same limit as the grader's concise check). */
export const PROPOSAL_MAX = 440;

export type AtsTip =
  | "tooLong"
  | "firstPerson"
  | "missingDates"
  | "missingTitle"
  | "fewBullets"
  | "manyBullets"
  | "oddCharacters";

// The words count only as written in normal text ("eu", "Eu", "me", "Me"...), so all-caps "EU"
// (European Union) and "ME" do not count.
const FIRST_PERSON_WORDS = /(?<![\p{L}\p{N}])(?:[Mm]y|[Mm]e|[Ee]u|[Mm]eu|[Mm]ea)(?![\p{L}\p{N}])/u;
// "I" counts only before a lowercase word or an apostrophe ("I managed", "I'm"), never in
// "I.T.", "I/O" or "Level I".
const FIRST_PERSON_I = /(?<![\p{L}\p{N}])I(?=['’]|\s+\p{Ll})/gu;
// Words that put a Roman numeral after them ("Phase I rollout"), in English and Romanian.
const NUMERAL_HEAD = /(?:phase|level|type|part|stage|tier|class|grade|chapter|step|category|section|volume|vol|group|series|fa[zț][aă]|nivel|etap[aă]|tip|clas[aă]|capitol|sec[țt]iune|pas|grup[aă]|serie|categorie|parte|volum)\s+$/iu;
const ODD_CHARS = /[\t★►✓]|\p{Extended_Pictographic}/u;

export function hasFirstPerson(text: string): boolean {
  if (FIRST_PERSON_WORDS.test(text)) return true;
  for (const m of text.matchAll(FIRST_PERSON_I)) {
    if (!NUMERAL_HEAD.test(text.slice(0, m.index))) return true;
  }
  return false;
}

export function atsChecks(role: Experience): AtsTip[] {
  const texts = role.bullets.map((b) => b.text);
  const tips: AtsTip[] = [];
  if (texts.some((t) => t.length > PROPOSAL_MAX)) tips.push("tooLong");
  if (texts.some(hasFirstPerson)) tips.push("firstPerson");
  if (!role.startDate || (!role.current && !role.endDate)) tips.push("missingDates");
  if (!role.title.trim()) tips.push("missingTitle");
  if (texts.length < 2) tips.push("fewBullets");
  if (texts.length > 8) tips.push("manyBullets");
  if (texts.some((t) => ODD_CHARS.test(t))) tips.push("oddCharacters");
  return tips;
}

export type SummaryCheck = {
  key: "sentences" | "firstPerson" | "length" | "mentionsRole" | "mentionsNumber";
  ok: boolean;
};

function sentenceCount(text: string): number {
  return text.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim()).length;
}

/** The latest role is the first experience in CV order, which is the order the editor shows. */
function mentionsRole(summary: string, latest: Experience | undefined): boolean {
  const title = latest?.title.trim().toLowerCase();
  if (!title) return false;
  const lower = summary.toLowerCase();
  const whole = (w: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(lower);
  if (whole(title)) return true;
  const words = title.match(/\p{L}{4,}/gu) ?? [];
  return words.some(whole);
}

export function summaryChecklist(cv: CvContent): SummaryCheck[] {
  const summary = cv.basics.summary;
  const sentences = sentenceCount(summary);
  return [
    { key: "sentences", ok: sentences >= 2 && sentences <= 4 },
    { key: "firstPerson", ok: !hasFirstPerson(summary) },
    { key: "length", ok: summary.length <= 600 },
    { key: "mentionsRole", ok: mentionsRole(summary, cv.experience[0]) },
    { key: "mentionsNumber", ok: /\d/.test(summary) },
  ];
}

export type SkillsCheck = { key: "nothingToSort" | "toolsListed"; ok: boolean; missing?: string[] };

const NOT_TOOLS = new Set([
  "CV", "HR", "CEO", "EU", "RO", "UK", "USA", "PM", "IT", "KPI", "KPIs", "ROI", "B2B", "B2C",
  "FY", "UE", "SRL", "SA", "TVA",
]);

function isToolLike(word: string): boolean {
  if (NOT_TOOLS.has(word) || /^Q[1-4]$/.test(word)) return false;
  return (
    /^\p{Lu}{2,6}$/u.test(word) || // SQL
    /^\p{L}+\p{N}+$/u.test(word) || // GA4
    /^\p{Lu}?\p{Ll}+(?:\p{Lu}+\p{Ll}*)+\p{N}*$/u.test(word) || // PowerBI, JavaScript
    /^\p{L}{2,}\.\p{L}{2,}$/u.test(word) // Node.js, not "e.g" or "U.S"
  );
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, "");

export function skillsChecklist(cv: CvContent): SkillsCheck[] {
  const listed = new Set(
    [...cv.technicalSkills, ...cv.professionalSkills, ...cv.unclearSkills].map((s) => squash(s.name)),
  );
  const missing: string[] = [];
  for (const role of cv.experience) {
    for (const bullet of role.bullets) {
      for (const raw of bullet.text.split(/[^\p{L}\p{N}.+#]+/u)) {
        const word = raw.replace(/^\.+|\.+$/g, "");
        if (word && isToolLike(word) && !listed.has(squash(word)) && !missing.includes(word)) missing.push(word);
      }
    }
  }
  return [
    { key: "nothingToSort", ok: cv.unclearSkills.length === 0 },
    { key: "toolsListed", ok: missing.length === 0, missing },
  ];
}

// Word scales may follow a space ("1,2 mil"). A single letter counts only when attached to the
// number ("3M users") and not followed by a letter, digit or "&", so "3 M&A" and "6 M" are not scales.
const SCALES: [RegExp, number][] = [
  [/^\s?(?:miliarde|miliard|billions?|mld|bn)(?![\p{L}\p{N}])/iu, 1_000_000_000],
  [/^\s?(?:milioane|milion|millions?|mil)(?![\p{L}\p{N}])/iu, 1_000_000],
  [/^\s?mii(?![\p{L}\p{N}])/iu, 1_000],
  [/^B(?![\p{L}\p{N}&])/u, 1_000_000_000],
  [/^M(?![\p{L}\p{N}&])/u, 1_000_000],
  [/^[kK](?![\p{L}\p{N}&])/u, 1_000],
];

/**
 * Reads one number token. Ruling: a comma or dot followed by exactly 3 digits, with no scale
 * suffix, is a thousands separator ("1,200" and "1.200" are both 1200); the first group may not
 * start with 0, so "0.250" is a decimal. Any other single separator is a decimal ("1,2" and
 * "1.2" are both 1.2). Spaces, non-breaking spaces and apostrophes between groups of 3 digits
 * ("10 000", "10'000") are thousands separators too.
 */
function parseNumber(raw: string, hasScale: boolean): number {
  const token = raw.replace(/[\s\u00a0\u202f']/g, "");
  if (!hasScale && /^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(token)) return Number(token.replace(/[.,]/g, ""));
  const parts = token.split(/[.,]/);
  if (parts.length === 1) return Number(token);
  const decimals = parts.pop()!;
  return Number(`${parts.join("")}.${decimals}`);
}

const NUMBER = /(?<![\p{Lu}\p{N}])(?:\d{1,3}(?:[\s\u00a0\u202f']\d{3})+(?:[.,]\d+)?(?!\d)|\d+(?:[.,]\d+)*)/gu;

/** Numbers in `text` as plain strings: separators normalised, scales applied, `%` and units dropped. */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const rest = text.slice(m.index + m[0].length);
    const scale = SCALES.find(([re]) => re.test(rest));
    const value = parseNumber(m[0], Boolean(scale)) * (scale?.[1] ?? 1);
    out.push(String(scale ? Math.round(value) : Math.round(value * 1e6) / 1e6));
  }
  return out;
}

type Counted = { number: string; shown: string; words: string[] };
type Placed = Counted & { start: number; end: number };

/** Each number of a line with where it stands, so a range ("10–25") can be shown as it is written. */
function placedNumbers(text: string): Placed[] {
  const numbers = numbersIn(text);
  return [...text.matchAll(NUMBER)].map((m, i) => {
    let end = m.index + m[0].length;
    // A scale ("1.2M", "3 mil") and a percent sign are part of the number as written, never one of its words.
    const scale = SCALES.map(([re]) => re.exec(text.slice(end))).find(Boolean);
    if (scale) end += scale[0].length;
    if (text[end] === "%") end += 1;
    const words = [...text.slice(end).matchAll(/\p{L}+/gu)].map((w) => w[0]).filter((w) => w.length >= 4).slice(0, 3)
      .map((w) => w.toLowerCase().slice(0, 5));
    return { number: numbers[i]!, shown: text.slice(m.index, end), words, start: m.index, end };
  });
}

/**
 * The numbers of a line with what they count (score/15): each number as `numbersIn` reads it, as it is written, and
 * the first three words of four letters or more that follow it, cut to five letters. The two ends of a range
 * ("40–60 weekly shipments") get the same words.
 */
export function countedNumbers(text: string): Counted[] {
  return placedNumbers(text).map(({ number, shown, words }) => ({ number, shown, words }));
}

/**
 * Whether a line only says numbers that earlier lines of the role already say (score/15: a number earns the Result
 * points once). A number is said before when an earlier line holds the same number followed by a same word, so
 * "a team of 3" is not "3 projects". Null when the line has no number, or has one that no earlier line says.
 * `text`: the line's numbers as written, a range as it stands. `line`: from 1, the first earlier line that says the
 * line's first number.
 */
export function saidBefore(line: string, earlier: readonly string[]): { text: string; line: number } | null {
  const own = placedNumbers(line);
  if (own.length === 0) return null;
  const before = earlier.map(countedNumbers);
  const where = (n: Counted) => before.findIndex((l) => l.some((e) => e.number === n.number && e.words.some((w) => n.words.includes(w))));
  const first = where(own[0]!);
  if (first < 0 || own.slice(1).some((n) => where(n) < 0)) return null;
  const shown: string[] = [];
  for (let i = 0; i < own.length; i++) {
    let last = i;
    while (last + 1 < own.length && /^\s?[–—-]\s?$/.test(line.slice(own[last]!.end, own[last + 1]!.start))) last++;
    shown.push(line.slice(own[i]!.start, own[last]!.end));
    i = last;
  }
  return { text: [...new Set(shown)].join(", "), line: first + 1 };
}

// A whole run of letters and digits, with "." or "," allowed only between two digits ("USD1,800").
const WORD_RUN = /(?<![\p{L}\p{N}])(?:[\p{L}\p{N}]|(?<=\p{N})[.,](?=\p{N}))+/gu;
// A plain number with a scale or unit that numbersIn already reads ("5k", "1.2M", "3bn", "20min",
// "10x", "x3"). These stay with numbersIn and are not compared as glued tokens.
const NUMBER_WITH_UNIT =
  /^(?:\d+(?:[.,]\d+)*(?:k|m|b|bn|mld|mil|mii|milion|milioane|miliard|miliarde|millions?|billions?|min|mins|h|hrs?|x|s|sec|ms|d|days?|w|wk|mo|y|yrs?|pp|pts?|kg|km|kb|mb|gb|tb)|x\d+(?:[.,]\d+)*)$/u;

/**
 * Glued tokens: runs with at least one letter and one digit, in any order ("USD1800", "GA4",
 * "2024Q3", "1H2025"), lowercased. numbersIn cannot read them, so they are compared whole.
 */
function gluedTokens(text: string): string[] {
  return [...text.matchAll(WORD_RUN)]
    .map((m) => m[0].toLowerCase())
    .filter((t) => /\p{L}/u.test(t) && /\p{N}/u.test(t) && !NUMBER_WITH_UNIT.test(t));
}

/** True when the proposal has a number, or a glued token like "USD1800", that appears in none of the sources. */
export function hasUnknownNumber(proposal: string, sources: string[]): boolean {
  const known = new Set(sources.flatMap(numbersIn));
  if (numbersIn(proposal).some((n) => !known.has(n))) return true;
  const knownGlued = new Set(sources.flatMap(gluedTokens));
  return gluedTokens(proposal).some((t) => !knownGlued.has(t));
}
