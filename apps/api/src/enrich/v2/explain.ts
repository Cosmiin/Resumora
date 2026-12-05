import type { Locale } from "@resumora/shared";

/** A written line: `before` is its old text when the writer changed it. */
export type ExplainedLine = { id: string; text: string; before?: string };

/**
 * The writer's explanation as the person reads it (P20): lines named by position ("rândul 2"), never by id; answer ids
 * become "răspunsul tău"; an explanation under 15 characters is written by the code from what changed. Ported from the
 * trial (`enrichment-trial/run.mjs`). Languages other than Romanian get the English wording.
 */
export function fixExplanation(
  text: string, bullets: readonly ExplainedLine[], before: readonly { id: string }[], answeredIds: ReadonlySet<string>, appLang: Locale,
): string {
  const ro = appLang === "ro";
  const pos = new Map<string, number | null>(bullets.map((b, i) => [b.id, i + 1]));
  for (const b of before) if (!pos.has(b.id)) pos.set(b.id, null);
  const ids = [...pos.keys()].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  let t = (text || "").trim();
  if (ids.length) t = t.replace(new RegExp(`\\b(${ids.join("|")})\\b`, "g"), (m) => (pos.get(m) ? `§${pos.get(m)}` : "§?"));
  // any other line id the writer made up or kept from step 2
  t = t.replace(/\b[a-z]{2,3}b\d+[a-z0-9]*\b/g, "§?");
  t = t.replace(/\b(?:din |în |la )?(?:răspunsul|răspunsurile|răspunsului|answers?)\s+a\d+(?:\s*(?:,|și|and)\s*a\d+)*/gi, ro ? "din răspunsul tău" : "from your answer");
  t = t.replace(/\s*\(\s*a\d+(?:\s*,\s*a\d+)*\s*\)/g, "").replace(/\ba\d+\b/g, ro ? "răspunsul tău" : "your answer");
  t = t.replace(/\b(?:liniile|rândurile|lines)\s+§(\d+|\?)((?:\s*(?:,|și|and)\s*§(?:\d+|\?))+)/gi, (m, a, rest) => `${ro ? "rândurile" : "lines"} ${a}${rest.replace(/§/g, "")}`);
  t = t.replace(/\b(?:linia|rândul|line)\s+§(\d+)/gi, (m, n) => (ro ? `rândul ${n}` : `line ${n}`));
  t = t.replace(/§(\d+)/g, (m, n) => (ro ? `rândul ${n}` : `line ${n}`)).replace(/(?:\b(?:linia|rândul|line)\s+)?§\?/gi, ro ? "un rând" : "a line");
  t = t.replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
  // "linia" is feminine, "rândul" masculine: the most common agreement after the swap
  t = t.replace(/(rândul \d+ a rămas) neschimbată/g, "$1 neschimbat");
  t = t.charAt(0).toUpperCase() + t.slice(1);
  if (t.length >= 15) return t;
  const lst = (ns: number[]) => (ns.length === 1 ? `${ro ? "rândul" : "line"} ${ns[0]}` : `${ro ? "rândurile" : "lines"} ${ns.slice(0, -1).join(", ")} ${ro ? "și" : "and"} ${ns.at(-1)}`);
  const withAns = bullets.flatMap((b, i) => (b.before && answeredIds.has(b.id) ? [i + 1] : []));
  const other = bullets.flatMap((b, i) => (b.before && !answeredIds.has(b.id) ? [i + 1] : []));
  const out: string[] = [];
  // a role that had no lines: every line is new
  if (!before.length && bullets.length) {
    const n = bullets.length;
    return ro ? `Am scris ${n === 1 ? "un rând" : `${n} rânduri`} din răspunsurile tale.` : `I wrote ${n === 1 ? "1 line" : `${n} lines`} from your answers.`;
  }
  if (withAns.length) out.push(ro ? `Am adăugat răspunsurile tale în ${lst(withAns)}.` : `I added your answers to ${lst(withAns)}.`);
  if (other.length) out.push(ro ? `Am rescris ${lst(other)}.` : `I rewrote ${lst(other)}.`);
  return out.join(" ") || (ro ? "Rândurile au rămas cum erau." : "The lines stayed as they were.");
}
