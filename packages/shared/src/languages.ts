// Languages and their levels, read by code (design 2026-12-09, 6.3.2): one rule for every language requirement, so a
// must-have does not turn on how the model happened to read "fluent" that day (asked the same thing four times on
// 2 Dec 2026, the model called "Engleză | Intermediar" a match for "English at B1 level or above" three times out of four).
import type { CvContent, Locale } from "./cv.ts";
import { foldTerm, hasTerm, termAt } from "./terms.ts";

/** A CEFR level as a rank: A1 is 0, C2 is 5. */
export type LevelRank = 0 | 1 | 2 | 3 | 4 | 5;

/** The levels a person picks from for a language, lowest first: each stands at its own rank. */
export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type Level = (typeof LEVELS)[number];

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

/** The six languages a CV or the app can be in, in the order the table below writes a language's names. */
const NAME_LOCALES: readonly Locale[] = ["en", "ro", "fr", "de", "es", "it"];

/**
 * Each language under its names in English, Romanian, French, German, Spanish and Italian (folded), then the name a CV
 * in each of those languages writes, in that order (`languageName`).
 */
const LANGUAGES: { name: string; names: string[]; shown: string[] }[] = [
  ["English", "english engleza anglais englisch ingles inglese", "English Engleză Anglais Englisch Inglés Inglese"],
  ["Romanian", "romanian romana roumain rumanisch rumano rumeno", "Romanian Română Roumain Rumänisch Rumano Rumeno"],
  ["French", "french franceza francais franzosisch frances francese", "French Franceză Français Französisch Francés Francese"],
  ["German", "german germana allemand deutsch aleman tedesco", "German Germană Allemand Deutsch Alemán Tedesco"],
  ["Spanish", "spanish spaniola espagnol spanisch espanol spagnolo", "Spanish Spaniolă Espagnol Spanisch Español Spagnolo"],
  ["Italian", "italian italiana italien italienisch italiano", "Italian Italiană Italien Italienisch Italiano Italiano"],
  ["Portuguese", "portuguese portugheza portugais portugiesisch portugues portoghese", "Portuguese Portugheză Portugais Portugiesisch Portugués Portoghese"],
  ["Dutch", "dutch olandeza neerlandeza neerlandais niederlandisch neerlandes olandese", "Dutch Olandeză Néerlandais Niederländisch Neerlandés Olandese"],
  ["Polish", "polish poloneza polonais polnisch polaco polacco", "Polish Poloneză Polonais Polnisch Polaco Polacco"],
  ["Russian", "russian rusa russe russisch ruso russo", "Russian Rusă Russe Russisch Ruso Russo"],
  ["Ukrainian", "ukrainian ucraineana ukrainien ukrainisch ucraniano ucraino", "Ukrainian Ucraineană Ukrainien Ukrainisch Ucraniano Ucraino"],
  ["Hungarian", "hungarian maghiara ungara hongrois ungarisch hungaro ungherese", "Hungarian Maghiară Hongrois Ungarisch Húngaro Ungherese"],
  ["Czech", "czech ceha tcheque tschechisch checo ceco", "Czech Cehă Tchèque Tschechisch Checo Ceco"],
  ["Slovak", "slovak slovaca slovaque slowakisch eslovaco slovacco", "Slovak Slovacă Slovaque Slowakisch Eslovaco Slovacco"],
  ["Bulgarian", "bulgarian bulgara bulgare bulgarisch bulgaro", "Bulgarian Bulgară Bulgare Bulgarisch Búlgaro Bulgaro"],
  ["Greek", "greek greaca grec griechisch griego greco", "Greek Greacă Grec Griechisch Griego Greco"],
  ["Turkish", "turkish turca turc turkisch turco", "Turkish Turcă Turc Türkisch Turco Turco"],
  ["Arabic", "arabic araba arabe arabisch arabo", "Arabic Arabă Arabe Arabisch Árabe Arabo"],
  ["Hebrew", "hebrew ebraica hebreu hebraisch hebreo ebraico", "Hebrew Ebraică Hébreu Hebräisch Hebreo Ebraico"],
  ["Chinese", "chinese chineza chinois chinesisch chino cinese", "Chinese Chineză Chinois Chinesisch Chino Cinese"],
  ["Mandarin", "mandarin mandarina mandarino", "Mandarin Mandarină Mandarin Mandarin Mandarín Mandarino"],
  ["Cantonese", "cantonese cantoneza cantonais kantonesisch cantones", "Cantonese Cantoneză Cantonais Kantonesisch Cantonés Cantonese"],
  ["Japanese", "japanese japoneza japonais japanisch japones giapponese", "Japanese Japoneză Japonais Japanisch Japonés Giapponese"],
  ["Korean", "korean coreeana coreen koreanisch coreano", "Korean Coreeană Coréen Koreanisch Coreano Coreano"],
  ["Hindi", "hindi", "Hindi Hindi Hindi Hindi Hindi Hindi"],
  ["Swedish", "swedish suedeza suedois schwedisch sueco svedese", "Swedish Suedeză Suédois Schwedisch Sueco Svedese"],
  ["Norwegian", "norwegian norvegiana norvegien norwegisch noruego norvegese", "Norwegian Norvegiană Norvégien Norwegisch Noruego Norvegese"],
  ["Danish", "danish daneza danois danisch danes danese", "Danish Daneză Danois Dänisch Danés Danese"],
  ["Finnish", "finnish finlandeza finnois finnisch finlandes finlandese", "Finnish Finlandeză Finnois Finnisch Finlandés Finlandese"],
  ["Serbian", "serbian sarba serbe serbisch serbio serbo", "Serbian Sârbă Serbe Serbisch Serbio Serbo"],
  ["Croatian", "croatian croata croate kroatisch croato", "Croatian Croată Croate Kroatisch Croata Croato"],
].map(([name, names, shown]) => ({ name: name!, names: names!.split(" "), shown: shown!.split(" ") }));

/** Where a language first stands in `text` under any of its names, or -1. */
const placeOf = (text: string, names: readonly string[]) => Math.min(...names.map((name) => termAt(text, name)?.start ?? Infinity));

/** The languages a text names (their English names), in the order it names them. */
export function languagesIn(text: string): string[] {
  return LANGUAGES.map((language) => ({ name: language.name, at: placeOf(text, language.names) }))
    .filter(({ at }) => at !== Infinity).sort((a, b) => a.at - b.at).map(({ name }) => name);
}

/**
 * The name a CV written in `locale` gives a language ("English" in "ro" is "Engleză"), with its own letters. `english`
 * is the language's English name, as `languagesIn` gives it; null for a language the table does not know.
 */
export function languageName(english: string, locale: Locale): string | null {
  return LANGUAGES.find((language) => language.name === english)?.shown[NAME_LOCALES.indexOf(locale)] ?? null;
}

const NAMES = new Set(LANGUAGES.flatMap(({ names }) => names));
/** What may stand beside a language's name in a text about the language alone, folded: a level, or one of these words. */
const BESIDE_NAME = new Set([
  ...LEVEL_WORDS.flatMap(([words]) => words.flatMap((word) => word.split(/[\s-]/))),
  // The words for language and level.
  ..."language languages limba limbi limbii langue sprache idioma lengua lingua level nivel nivelul niveau livello".split(" "),
  // How it is known and used.
  ..."skills knowledge command proficiency fluency speaker spoken speaking written writing reading communication".split(" "),
  ..."good very excellent strong business professional cunostinte vorbit vorbita scris scrisa citit comunicare bun buna foarte excelent excelenta".split(" "),
  ..."and or in of at si sau de".split(" "),
]);

/**
 * True when a text is about a language, or a few, and nothing else: every word of it is a language's name, a level, or
 * a word for how a language is known or used ("German B2", "limba engleză", "written English", "English and French").
 * "French cuisine" and "German tax law" are about something else.
 */
export function onlyLanguages(text: string): boolean {
  const words = foldTerm(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.some((word) => NAMES.has(word)) && words.every((word) => NAMES.has(word) || BESIDE_NAME.has(word));
}

type Status = "met" | "partial" | "missing";
/** A CV's language entry, as far as the rule reads it. */
type CvLanguage = { name: string; level: string };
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
  const read = readLanguages(requirement, languages);
  if (!read) return null;
  const { status, verdicts } = read;
  const evidence = status === "missing" ? null : verdicts
    .flatMap(({ best }) => (best ? [best.entry.level.trim() ? `${best.entry.name.trim()} | ${best.entry.level.trim()}` : best.entry.name.trim()] : []))
    .join(" | ");
  const noLevel = verdicts.flatMap(({ best, unreadable }) => (best && unreadable ? [best.entry.name.trim()] : []));
  return { status, evidence, noLevel };
}

/**
 * The languages a requirement still asks for (their English names, in its order): each one it names that the CV does
 * not show at the level asked (not listed, a lower level, or a level that can't be read), read as `languageVerdict`
 * reads it. Empty once the requirement is met (one language of an "or" is enough), when it names no language, and for
 * a language the table does not know.
 */
export function languageGaps(requirement: string, languages: readonly CvLanguage[]): string[] {
  const read = readLanguages(requirement, languages);
  if (!read || read.status === "met") return [];
  return read.verdicts.flatMap(({ name, status }) => (name !== null && status !== "met" ? [name] : []));
}

/** Each language a requirement names with how the CV stands on it, in the requirement's order, and the status of the whole. */
function readLanguages(requirement: string, languages: readonly CvLanguage[]) {
  const text = foldTerm(requirement);
  const inRow = (entry: { name: string }) => LANGUAGES.some((language) => language.names.some((name) => hasTerm(entry.name, name)));
  const named = [
    ...LANGUAGES.map((language) => ({ name: language.name as string | null, names: language.names,
      entries: languages.filter((entry) => language.names.some((name) => hasTerm(entry.name, name))) })),
    // A language the table doesn't know, by the CV's own name for it.
    ...languages.filter((entry) => entry.name.trim() && !inRow(entry)).map((entry) => ({ name: null, names: [foldTerm(entry.name)], entries: [entry] })),
  ].map((language) => ({ ...language, at: placeOf(text, language.names) })).filter(({ at }) => at !== Infinity).sort((a, b) => a.at - b.at);
  if (named.length === 0) return null;

  const clauses = text.split(CLAUSES);
  const everywhere = levelsIn(text, true);
  const verdicts = named.map(({ name, names, entries }) => {
    const own = clauses.filter((clause) => placeOf(clause, names) !== Infinity).flatMap((clause) => levelsIn(clause, true));
    const asked = own.length > 0 ? own : everywhere;
    const best = entries.map((entry) => ({ entry, rank: Math.max(-1, ...levelsIn(entry.level)) })).sort((a, b) => b.rank - a.rank)[0];
    if (!best) return { name, status: "missing" as Status, best, unreadable: false };
    if (asked.length === 0) return { name, status: "met" as Status, best, unreadable: false };
    const unreadable = best.rank < 0;
    return { name, status: (unreadable || best.rank < Math.min(...asked) ? "partial" : "met") as Status, best, unreadable };
  });
  // "or" between the first and the last language named: one of them is enough.
  const either = EITHER.test(text.slice(named[0]!.at, named[named.length - 1]!.at));
  const ranks = verdicts.map(({ status }) => ORDER.indexOf(status));
  return { status: ORDER[either ? Math.max(...ranks) : Math.min(...ranks)]!, verdicts };
}
