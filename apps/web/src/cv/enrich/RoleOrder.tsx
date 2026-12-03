import { useState, type ReactNode } from "react";
import { applyChanges, keepsNumbers, numbersIn, type Change, type Experience, type Locale } from "@resumora/shared";
import { t } from "../../i18n/t.ts";

const squash = (text: string) => text.trim().replace(/\s+/g, " ");

/** A role's lines as they are and as a change set leaves them, in page order. Empty lines are left out. */
export function orderLines(role: Experience, changes: readonly Change[]): { old: string[]; next: string[] } {
  const texts = (r: Experience) => r.bullets.map((b) => b.text.trim()).filter((text) => text !== "");
  return { old: texts(role), next: texts(applyChanges(role, changes)) };
}

/** "5 lines → 3". Romanian puts "de" before 20 and up (and before whole hundreds). */
function countLine(before: number, after: number): string {
  if (before === 1) return t("enrich.order.count.one", { after });
  const de = before >= 20 && (before % 100 === 0 || before % 100 >= 20);
  return t(de ? "enrich.order.count.de" : "enrich.order.count.many", { before, after });
}

/**
 * What the whole-role step did, in three short parts: its own sentence on what changed and why, the lines counted
 * here in code (with "no number lost" only when the role has numbers and every one is still there), and the details
 * it left out. `linesOnly`: the step gave nothing this time, so the one sentence says the role is shown line by line.
 */
export function OrderSummary({ why, old, next, leftOut, linesOnly = false }: {
  why: string; old: readonly string[]; next: readonly string[]; leftOut: readonly string[]; linesOnly?: boolean;
}) {
  if (linesOnly) return <p className="od-note">{t("enrich.order.linesOnly")}</p>;
  const numbersKept = old.some((line) => numbersIn(line).length > 0) && keepsNumbers(old, next.join("\n"));
  const count = countLine(old.length, next.length) + (numbersKept ? ` · ${t("enrich.order.numbersKept")}` : "");
  return (
    <div className="od-sum">
      <p className="od-why">{why}</p>
      <p className="od-count">{count}</p>
      {leftOut.length > 0 && <p className="od-left">{t("enrich.order.leftOut", { list: leftOut.join("; ") })}</p>}
    </div>
  );
}

/** "Score 68 → 85", "Score stays at 85", or one number when the role had no score before. Nothing without a new one. */
export function ScoreLine({ before, after }: { before: number | null; after: number | null }) {
  if (after === null) return null;
  if (before !== null && before !== after) {
    return (
      <p className="od-score">
        <span className="visually-hidden">{t("enrich.run.done.fromTo", { from: before, to: after })}</span>
        <span aria-hidden="true" className={`rr-gain ${after > before ? "is-up" : "is-down"}`}>{t("enrich.order.score.moved", { from: before, to: after })}</span>
      </p>
    );
  }
  return <p className="od-score"><span className="rr-gain is-down">{t(before === null ? "enrich.order.score.only" : "enrich.order.score.same", { n: after })}</span></p>;
}

/** The new lines as a list. A line the old role did not have word for word is in yellow. */
export function NewLines({ old, next, locale }: { old: readonly string[]; next: readonly string[]; locale: Locale }) {
  const had = new Set(old.map(squash));
  return (
    <ul lang={locale}>
      {next.map((text, i) => <li key={i}>{had.has(squash(text)) ? text : <span className="rr-new">{text}</span>}</li>)}
    </ul>
  );
}

/** The role as it will read: its name, the score before and after, the new lines. */
export function NewRoleSheet({ name, meta, old, next, locale, score }: {
  name: string; meta: string; old: readonly string[]; next: readonly string[]; locale: Locale; score: { before: number | null; after: number | null };
}) {
  return (
    <div className="rr-sheet">
      <p className="rr-sheet-title" lang={locale}>{name}</p>
      {meta && <p className="rr-sheet-meta" lang={locale}>{meta}</p>}
      <ScoreLine before={score.before} after={score.after} />
      <NewLines old={old} next={next} locale={locale} />
    </div>
  );
}

/** The role's lines as they were, to compare with the new ones. */
export function OldRoleSheet({ old, locale }: { old: readonly string[]; locale: Locale }) {
  return (
    <section className="rr-sheet od-was" aria-label={t("enrich.order.wasTitle")}>
      <p className="od-was-title">{t("enrich.order.wasTitle")}</p>
      <ul lang={locale}>{old.map((text, i) => <li key={i}>{text}</li>)}</ul>
    </section>
  );
}

/**
 * Approve the whole role once: what changed and why, the new role with its score, and two answers for all of it,
 * "Keep the new role" or "Stay with the old one". No button per line; the old lines show on request.
 */
export function OrderApprove({ name, meta, old, next, locale, summary, score, busy, answers = true, onKeep, onOld }: {
  name: string; meta: string; old: readonly string[]; next: readonly string[]; locale: Locale;
  summary: ReactNode; score: { before: number | null; after: number | null }; busy: boolean;
  /** False when the role was put in order with no answer given this time: the screen does not speak of answers. */
  answers?: boolean;
  onKeep(): void; onOld(): void;
}) {
  const [was, setWas] = useState(false);
  return (
    <>
      <p className="fm-eyebrow">{t(answers ? "enrich.run.approve.eyebrow" : "enrich.order.eyebrow")}</p>
      <h2 className="rr-big" id="fm-step-title" tabIndex={-1}>{t("enrich.run.approve.title")}</h2>
      {summary}
      <NewRoleSheet name={name} meta={meta} old={old} next={next} locale={locale} score={score} />
      {was && <OldRoleSheet old={old} locale={locale} />}
      <div className="rr-actions">
        <button type="button" className="fm-btn" disabled={busy} onClick={onKeep}>{t("enrich.order.keep")}</button>
        <button type="button" className="ui-btn" disabled={busy} onClick={onOld}>{t("enrich.order.old")}</button>
        <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm rr-link" aria-expanded={was} onClick={() => setWas((v) => !v)}>
          {t(was ? "enrich.run.approve.hideWas" : "enrich.run.approve.was")}
        </button>
      </div>
    </>
  );
}
