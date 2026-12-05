import { t } from "../i18n/t.ts";
import type { Lift } from "./score-lifts.ts";

/** How big a part of the lines (or roles) a reason is about, in words. */
export type Share = "almostAll" | "most" | "half" | "some" | "few";

export function shareOf(count: number, of: number): Share {
  const p = count / of;
  if (p >= 0.9) return "almostAll";
  if (p >= 0.6) return "most";
  if (p >= 0.4) return "half";
  if (p >= 0.15) return "some";
  return "few";
}

/** The share as a percent rounded to 5, never 0 or 100: those read as "none" and "all", which have their own sentences. */
export function percentOf(count: number, of: number): number {
  return Math.min(95, Math.max(5, Math.round((count / of) * 20) * 5));
}

/**
 * One reason in plain words: "Most of your lines (about 85%) don't show a result…" rather than "38 of 45 lines…".
 * All of them, or just one, keep their own sentences.
 */
export function liftText(l: Pick<Lift, "kind" | "count" | "of">): string {
  if (l.count >= l.of) return t(`import.lift.${l.kind}.all`);
  if (l.count === 1) return t(`import.lift.${l.kind}.one`);
  const unit = l.kind === "scale" || l.kind === "tools" ? "roles" : "lines";
  const share = t(`import.lift.share.${unit}.${shareOf(l.count, l.of)}`, { pct: percentOf(l.count, l.of) });
  return t(`import.lift.${l.kind}`, { share });
}
