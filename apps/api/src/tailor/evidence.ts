// Two readings the match score does in code, so the result does not turn on how the model happened to write its
// answer: the model's quote as the CV has it, and whether a language level on the CV reaches the level an ad asks for.
// Both were found by asking the real model the same thing several times on 2 Dec 2026 and comparing its answers.
import type { CvContent } from "@resumora/shared";

const MARKS = `"'“”„‟«»‘’`;
const bare = (part: string) => {
  let from = 0;
  let to = part.length;
  while (from < to && (MARKS.includes(part[from]!) || part[from] === " ")) from++;
  while (to > from && (MARKS.includes(part[to - 1]!) || part[to - 1] === " ")) to--;
  return part.slice(from, to);
};
const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const inWord = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);

/**
 * The model's quote as the CV has it. A part that is not on the CV as given is read, in this order: without the
 * quotation marks the model put around what it copied ("SAGA" | "Excel", or one pair around the whole); in the CV's own
 * letter case, whole words only ("participated in…" for "Participated in…"); as a language of the CV and its level
 * given as one ("Engleză B2" for the two values "Engleză" and "B2"); as copies joined by a bare bar or a line break
 * instead of " | ". Marks that are the CV's own stay, and a part that is on the CV in none of these ways stays as it
 * is: the check after this one drops it.
 */
export function asOnCv(evidence: string, text: string[], languages: CvContent["languages"]): string {
  const on = (part: string) => !!part && text.some((value) => value.includes(part));
  const cased = (part: string) => {
    const low = part.toLowerCase();
    for (const value of text) {
      const at = low ? value.toLowerCase().indexOf(low) : -1;
      // Whole words only: in another letter case, "CAR" is not what "bancare" says.
      if (at >= 0 && value.toLowerCase().length === value.length && !inWord(value[at - 1]) && !inWord(value[at + part.length])) return value.slice(at, at + part.length);
    }
    return null;
  };
  const language = (part: string) => {
    const found = languages.find((item) => item.name.trim() && item.level.trim() && plain(part) === plain(`${item.name} ${item.level}`));
    return found ? `${found.name.trim()} | ${found.level.trim()}` : null;
  };
  const read = (part: string): string | null => (on(part) ? part : on(bare(part)) ? bare(part) : cased(bare(part)) ?? language(bare(part)));
  return evidence.split(" | ").map((part) => part.trim()).map((part) => {
    const whole = read(part);
    if (whole !== null) return whole;
    // Copies joined by a bare bar or a line break: each is read on its own, and all of them must be on the CV.
    const pieces = part.split(/\||\n/).map((piece) => piece.trim()).filter(Boolean);
    if (pieces.length < 2) return part;
    const copies = pieces.map(read);
    return copies.every((piece) => piece !== null) ? copies.join(" | ") : part;
  }).join(" | ");
}

/** Without accents, in lower case, with single spaces: "Engleză" and "engleza" are the same word. */
const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Every place `word` stands in `text` as whole words. Both already folded. */
function placesOf(text: string, word: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!inWord(text[at - 1]) && !inWord(text[at + word.length])) found.push(at);
  }
  return found;
}
/** Where `word` first stands in `text` as whole words, or -1. */
const wordAt = (text: string, word: string): number => placesOf(text, word)[0] ?? -1;

/**
 * Language levels as CEFR ranks (A1 is 0, C2 is 5), in the words CVs and ads use. The names made of two words come
 * first, so "upper-intermediate" is not read as "intermediate".
 */
const LEVEL_WORDS: [string[], number][] = [
  [["upper-intermediate", "upper intermediate", "mediu-avansat", "mediu avansat", "mediu spre avansat"], 3],
  [["c2", "native", "nativ", "nativa", "bilingual", "bilingv", "bilingva", "mother tongue", "limba materna", "proficient", "fluent", "fluenta", "langue maternelle", "muttersprache", "madrelingua", "lengua materna"], 5],
  [["c1", "advanced", "avansat", "avansata"], 4],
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
/**
 * Every level a text names, as ranks. `sentence` is for an ad's requirement, where a loose word counts only next to
 * the word for level; a CV's level field is read whole.
 */
function levelsIn(text: string, sentence = false): number[] {
  let rest = fold(text);
  const found: number[] = [];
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

/** One language under the names it has in the languages CVs and ads are written in (folded). */
const LANGUAGES: string[][] = [
  ["english", "engleza", "anglais", "englisch", "ingles", "inglese"],
  ["romanian", "romana", "roumain", "rumanisch", "rumano", "rumeno"],
  ["french", "franceza", "francais", "franzosisch", "frances", "francese"],
  ["german", "germana", "allemand", "deutsch", "aleman", "tedesco"],
  ["spanish", "spaniola", "espagnol", "spanisch", "espanol", "spagnolo"],
  ["italian", "italiana", "italien", "italienisch", "italiano"],
  ["hungarian", "maghiara", "ungara", "hongrois", "ungarisch"],
  ["russian", "rusa", "russe", "russisch"],
  ["portuguese", "portugheza", "portugais", "portugiesisch", "portugues"],
  ["dutch", "olandeza", "neerlandeza", "neerlandais", "niederlandisch"],
];
const namesOf = (language: string): string[] => LANGUAGES.find((names) => names.includes(fold(language))) ?? [fold(language)];

/**
 * Whether the CV's level in a language reaches the level a language requirement asks for, decided here and not by the
 * model: asked the same thing four times, the model called "Engleză | Intermediar" a match for "English at B1 level
 * or above" three times and a partial match once, and a must-have that flips moves the whole match.
 * Decides only the plain case: the requirement names a level (a CEFR code or a word for one) and exactly one language,
 * and the CV has that language with a level that can be read. met when the CV's level is at or above the one asked
 * for, partial when it is below. Null otherwise: the model's label stands.
 */
export function languageLevel(requirement: string, languages: CvContent["languages"]): { status: "met" | "partial"; evidence: string } | null {
  const asked = levelsIn(requirement, true);
  if (asked.length === 0) return null;
  const text = fold(requirement);
  const named = LANGUAGES.filter((names) => names.some((name) => wordAt(text, name) >= 0));
  const mine = languages.filter((language) => language.name.trim() && namesOf(language.name).some((name) => wordAt(text, name) >= 0));
  // Two languages in one requirement, or two entries for one language on the CV: not the plain case.
  if (named.length > 1 || mine.length !== 1) return null;
  const has = levelsIn(mine[0]!.level);
  if (has.length === 0) return null;
  return { status: Math.max(...has) >= Math.min(...asked) ? "met" : "partial", evidence: `${mine[0]!.name.trim()} | ${mine[0]!.level.trim()}` };
}
