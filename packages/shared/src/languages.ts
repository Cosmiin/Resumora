// Languages and their levels, read by code (design 2026-12-09, 6.3.2): one rule for every language requirement, so a
// must-have does not turn on how the model happened to read "fluent" that day (asked the same thing four times on
// 2 Dec 2026, the model called "Engleză | Intermediar" a match for "English at B1 level or above" three times out of four).
import type { CvContent } from "./cv.ts";
import { foldTerm, hasTerm, termAt } from "./terms.ts";

/** A CEFR level as a rank: A1 is 0, C2 is 5. */
export type LevelRank = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * Level words as ranks, folded, in the words CVs and ads use. fluent and proficient are C1, native and mother tongue
 * C2, on both sides: an ad asking "fluent" is met by a CV saying C1. The names made of two words come first, so
 * "upper-intermediate" is not read as "intermediate".
 */
const LEVEL_WORDS: [string[], LevelRank][] = [
  [["upper-intermediate", "upper intermediate", "mediu-avansat", "mediu avansat", "mediu spre avansat"], 3],
  [["c2", "native", "nativ", "nativa", "bilingual", "bilingv", "bilingva", "mother tongue", "limba materna", "langue maternelle", "muttersprache",
    "madrelingua", "lengua materna"], 5],
  [["c1", "advanced", "avansat", "avansata", "fluent", "fluenta", "proficient"], 4],
  [["b2"], 3],
  [["b1", "intermediate", "intermediar", "intermediara", "mediu", "medie", "medium", "conversational"], 2],
  [["a2", "elementary", "elementar", "elementara", "basic", "de baza"], 1],
  [["a1", "beginner", "incepator", "incepatoare"], 0],
];
/**
 * Level words that are ordinary words in an ad's sentence ("pentru un mediu internațional", "a medium-sized team").
 * In a sentence they name a level only next to the word for level ("nivel mediu", "medium level").
 */
const LOOSE_WORDS = new Set(["mediu", "medie", "medium"]);
const LEVEL_BEFORE = /(nivel|nivelul|level)[\s:-]*$/;
const LEVEL_AFTER = /^[\s-]*(nivel|level)/;
const inWord = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);
/** Every place `word` stands in `text` as whole words ("c1" in "c1+" too). Both folded. */
function placesOf(text: string, word: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!inWord(text[at - 1]) && !inWord(text[at + word.length])) found.push(at);
  }
  return found;
}

/**
 * Every level a text names, as ranks. `sentence` is for an ad's requirement, where a loose word counts only next to
 * the word for level; a CV's level field is read whole.
 */
export function levelsIn(text: string, sentence = false): LevelRank[] {
  let rest = foldTerm(text);
  const found: LevelRank[] = [];
  for (const [words, rank] of LEVEL_WORDS) {
    for (const word of words) {
      const loose = sentence && LOOSE_WORDS.has(word);
      const at = placesOf(rest, word).find((place) => !loose || LEVEL_BEFORE.test(rest.slice(0, place)) || LEVEL_AFTER.test(rest.slice(place + word.length)));
      if (at === undefined) continue;
      found.push(rank);
      rest = `${rest.slice(0, at)}${" ".repeat(word.length)}${rest.slice(at + word.length)}`;
    }
  }
  return found;
}

/** Each language under its names in English, Romanian, French, German, Spanish and Italian (folded). */
const LANGUAGES: { name: string; names: string[] }[] = [
  ["English", "english engleza anglais englisch ingles inglese"],
  ["Romanian", "romanian romana roumain rumanisch rumano rumeno"],
  ["French", "french franceza francais franzosisch frances francese"],
  ["German", "german germana allemand deutsch aleman tedesco"],
  ["Spanish", "spanish spaniola espagnol spanisch espanol spagnolo"],
  ["Italian", "italian italiana italien italienisch italiano"],
  ["Portuguese", "portuguese portugheza portugais portugiesisch portugues portoghese"],
  ["Dutch", "dutch olandeza neerlandeza neerlandais niederlandisch neerlandes olandese"],
  ["Polish", "polish poloneza polonais polnisch polaco polacco"],
  ["Russian", "russian rusa russe russisch ruso russo"],
  ["Ukrainian", "ukrainian ucraineana ukrainien ukrainisch ucraniano ucraino"],
  ["Hungarian", "hungarian maghiara ungara hongrois ungarisch hungaro ungherese"],
  ["Czech", "czech ceha tcheque tschechisch checo ceco"],
  ["Slovak", "slovak slovaca slovaque slowakisch eslovaco slovacco"],
  ["Bulgarian", "bulgarian bulgara bulgare bulgarisch bulgaro"],
  ["Greek", "greek greaca grec griechisch griego greco"],
  ["Turkish", "turkish turca turc turkisch turco"],
  ["Arabic", "arabic araba arabe arabisch arabo"],
  ["Hebrew", "hebrew ebraica hebreu hebraisch hebreo ebraico"],
  ["Chinese", "chinese chineza chinois chinesisch chino cinese"],
  ["Mandarin", "mandarin mandarina mandarino"],
  ["Cantonese", "cantonese cantoneza cantonais kantonesisch cantones"],
  ["Japanese", "japanese japoneza japonais japanisch japones giapponese"],
  ["Korean", "korean coreeana coreen koreanisch coreano"],
  ["Hindi", "hindi"],
  ["Swedish", "swedish suedeza suedois schwedisch sueco svedese"],
  ["Norwegian", "norwegian norvegiana norvegien norwegisch noruego norvegese"],
  ["Danish", "danish daneza danois danisch danes danese"],
  ["Finnish", "finnish finlandeza finnois finnisch finlandes finlandese"],
  ["Serbian", "serbian sarba serbe serbisch serbio serbo"],
  ["Croatian", "croatian croata croate kroatisch croato"],
].map(([name, names]) => ({ name: name!, names: names!.split(" ") }));

/** Where a language first stands in `text` under any of its names, or -1. */
const placeOf = (text: string, names: readonly string[]) => Math.min(...names.map((name) => termAt(text, name)?.start ?? Infinity));

/** The languages a text names (their English names), in the order it names them. */
export function languagesIn(text: string): string[] {
  return LANGUAGES.map((language) => ({ name: language.name, at: placeOf(text, language.names) }))
    .filter(({ at }) => at !== Infinity).sort((a, b) => a.at - b.at).map(({ name }) => name);
}

type Status = "met" | "partial" | "missing";
const ORDER: Status[] = ["missing", "partial", "met"];
export type LanguageVerdict = {
  status: Status;
  /** The CV's entries for the languages named, as "name | level" (just the name without a level), joined with " | ". */
  evidence: string | null;
  /** The CV's names of the languages named whose level can't be read, when the ad asks for a level. */
  noLevel: string[];
};

/** A clause of a requirement: the levels named in it belong to its languages ("fluent English, basic German"). */
const CLAUSES = /[,;\n/]|\b(?:and|si|or|sau|ori)\b/;
/** Languages offered as alternatives: "English or German", "engleză sau germană". */
const EITHER = /\b(?:or|sau|ori)\b/;

/**
 * Whether the CV's languages meet a language requirement, decided by code. Every language the requirement names must
 * be on the CV, under any of its names (one of them when it offers them with "or": "English or German"); a language
 * not on the CV makes it missing. When a level is asked, a CV level at or above it is met, a lower one or one that
 * can't be read partial; with no level asked, a language on the CV is met. The levels in a language's own clause are
 * the ones asked of it; a language named without one takes every level the requirement names. Null when the
 * requirement names no language: the model decides.
 */
export function languageVerdict(requirement: string, languages: CvContent["languages"]): LanguageVerdict | null {
  const text = foldTerm(requirement);
  const inRow = (entry: { name: string }) => LANGUAGES.some((language) => language.names.some((name) => hasTerm(entry.name, name)));
  const named = [
    ...LANGUAGES.map((language) => ({ names: language.names, entries: languages.filter((entry) => language.names.some((name) => hasTerm(entry.name, name))) })),
    // A language the table doesn't know, by the CV's own name for it.
    ...languages.filter((entry) => entry.name.trim() && !inRow(entry)).map((entry) => ({ names: [foldTerm(entry.name)], entries: [entry] })),
  ].map((language) => ({ ...language, at: placeOf(text, language.names) })).filter(({ at }) => at !== Infinity).sort((a, b) => a.at - b.at);
  if (named.length === 0) return null;

  const clauses = text.split(CLAUSES);
  const everywhere = levelsIn(text, true);
  const verdicts = named.map(({ names, entries }) => {
    const own = clauses.filter((clause) => placeOf(clause, names) !== Infinity).flatMap((clause) => levelsIn(clause, true));
    const asked = own.length > 0 ? own : everywhere;
    const best = entries.map((entry) => ({ entry, rank: Math.max(-1, ...levelsIn(entry.level)) })).sort((a, b) => b.rank - a.rank)[0];
    if (!best) return { status: "missing" as Status, best, unreadable: false };
    if (asked.length === 0) return { status: "met" as Status, best, unreadable: false };
    const unreadable = best.rank < 0;
    return { status: (unreadable || best.rank < Math.min(...asked) ? "partial" : "met") as Status, best, unreadable };
  });
  // "or" between the first and the last language named: one of them is enough.
  const either = EITHER.test(text.slice(named[0]!.at, named[named.length - 1]!.at));
  const ranks = verdicts.map(({ status }) => ORDER.indexOf(status));
  const status = ORDER[either ? Math.max(...ranks) : Math.min(...ranks)]!;
  const evidence = status === "missing" ? null : verdicts
    .flatMap(({ best }) => (best ? [best.entry.level.trim() ? `${best.entry.name.trim()} | ${best.entry.level.trim()}` : best.entry.name.trim()] : []))
    .join(" | ");
  const noLevel = verdicts.flatMap(({ best, unreadable }) => (best && unreadable ? [best.entry.name.trim()] : []));
  return { status, evidence, noLevel };
}
