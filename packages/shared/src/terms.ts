// One rule for "this term is on this text", used wherever code decides whether a CV shows an ad's word (design
// 2026-12-09, 6.3): whole words only ("Java" is not in "JavaScript"), letter case and accents ignored (also the
// Romanian ş/ș and ţ/ț, cedilla or comma below), and a term's words written apart, hyphenated or together counted
// alike ("Power BI" = "Power-BI" = "PowerBI").

/** Lower case, without accents (ş, ș and s are one letter), with single spaces. */
export function foldTerm(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** A word: letters and digits (each may carry combining marks), ending in + or # for names like C++ and C#. */
const WORD = /(?:[\p{L}\p{N}]\p{M}*)+[+#]*/gu;
/** What may stand between two words of one term: spaces, hyphens, slashes, dots, & and _. A comma or a bracket ends it. */
const JOIN = /^[\s\-/._&]*$/;

type Word = { folded: string; start: number; end: number };

const foldWord = (word: string) => word.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((match) => ({ folded: foldWord(match[0]), start: match.index, end: match.index + match[0].length }));
}

/**
 * Where `term` first stands in `text`, as positions in `text` itself: a run of whole words that, joined, spell the
 * term's words joined, with nothing but spaces, hyphens, slashes, dots, & or _ between them. Null when it is not there.
 */
export function termAt(text: string, term: string): { start: number; end: number } | null {
  const wanted = wordsOf(term).map((word) => word.folded).join("");
  if (!wanted) return null;
  const words = wordsOf(text);
  for (let first = 0; first < words.length; first++) {
    let spelled = "";
    for (let last = first; last < words.length; last++) {
      if (last > first && !JOIN.test(text.slice(words[last - 1]!.end, words[last]!.start))) break;
      spelled += words[last]!.folded;
      if (spelled === wanted) return { start: words[first]!.start, end: words[last]!.end };
      if (!wanted.startsWith(spelled)) break;
    }
  }
  return null;
}

/** True when `term` stands in `text` as whole words (see `termAt`). */
export const hasTerm = (text: string, term: string): boolean => termAt(text, term) !== null;

/**
 * The first text, in the order given, that holds one of a term's forms ("BI", "Business Intelligence"), with the
 * words as that text writes them: a quote that stands in the text character for character.
 */
export function findTerm(texts: readonly string[], forms: readonly string[]): { text: string; quote: string } | null {
  for (const text of texts) {
    for (const form of forms) {
      const at = termAt(text, form);
      if (at) return { text, quote: text.slice(at.start, at.end) };
    }
  }
  return null;
}
