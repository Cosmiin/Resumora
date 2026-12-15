// How the match score reads the model's quote in code, so the result does not turn on how the model happened to write
// its answer (found by asking the real model the same thing several times on 2 Dec 2026 and comparing its answers),
// and whether the quote is on the CV at all. Whether a language level reaches the one an ad asks for is the shared
// language rule's (`languageVerdict`).
import { romanianDiacritics, type CvContent } from "@resumora/shared";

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

/**
 * Where `part` stands in `text`, as `text` writes it, with the Romanian cedilla letters (ş, ţ) and the comma-below
 * ones (ș, ț) read alike; null when it is not there. A letter written with a combining cedilla is one letter.
 */
function inText(text: string, part: string): string | null {
  let folded = "";
  const starts: number[] = [];
  for (let at = 0; at < text.length;) {
    const width = /[sStT]/.test(text[at]!) && text[at + 1] === "\u0327" ? 2 : 1;
    starts.push(at);
    folded += romanianDiacritics(text.slice(at, at + width));
    at += width;
  }
  starts.push(text.length);
  const wanted = romanianDiacritics(part);
  const at = folded.indexOf(wanted);
  return at < 0 ? null : text.slice(starts[at], starts[at + wanted.length]);
}

/**
 * The quote as the CV writes it, or null when it is not on the CV: each " | " part must stand inside one of `texts`
 * (the texts a recruiter reads), cedilla and comma-below letters read alike, and comes back in the CV's own letters.
 */
export function cvQuote(evidence: string, texts: readonly string[]): string | null {
  const parts = evidence.split(" | ").map((part) => part.trim());
  const found = parts.map((part) => (part ? texts.map((text) => inText(text, part)).find((quote) => quote !== null) ?? null : null));
  return found.every((quote) => quote !== null) ? found.join(" | ") : null;
}