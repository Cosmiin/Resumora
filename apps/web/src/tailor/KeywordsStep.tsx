import { labelState, type MatchScore } from "@resumora/shared";

/**
 * The ad's keywords from a score, read the way the score counts them: the ones the CV shows, the ones it shows only
 * something similar for (or in part, or as a guess), and the ones it does not show.
 */
export function keywordsOf(score: MatchScore | null): { has: string[]; similar: string[]; missing: string[] } {
  const words = { has: [] as string[], similar: [] as string[], missing: [] as string[] };
  for (const label of score?.labels ?? []) {
    if (label.kind !== "keyword" || !label.ref.startsWith("k:")) continue;
    const word = label.ref.slice(2).trim();
    if (!word) continue;
    const state = labelState(label);
    (state === "met" ? words.has : state === "partial" ? words.similar : words.missing).push(word);
  }
  return words;
}

