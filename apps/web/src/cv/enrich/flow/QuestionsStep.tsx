import { useState } from "react";
import type { Experience, Locale, Question, QuestionPart, QuestionV2, WriteAnswer } from "@resumora/shared";
import { useT } from "../../../i18n/t.ts";
import { AnswerBox, withoutOpenBlanks, type Via } from "../AnswerBox.tsx";

type Props = {
  role: Experience;
  questions: readonly QuestionV2[];
  /** The CV's language: the answer box reads spoken answers in it. */
  locale: Locale;
  /** The answers are on their way to be written. */
  sending: boolean;
  /** The last write failed: the person can send again. */
  failed: boolean;
  onSend(answers: WriteAnswer[]): void;
  /** "Sari peste toate": the role stays as it is. */
  onSkipAll(): void;
};

/** A part's state: what the person picked, typed or said; skipped ("Sari peste"); or "Nu se aplică". */
type PartAnswer = { value: string; via: Via[]; mode: "answer" | "skip" | "na" };

const partKey = (q: QuestionV2, i: number) => `${q.id}/${i}`;
/** "Nu se aplică" only where a role may truly have none: tools and size. */
const canBeNa = (p: QuestionPart) => p.criterion === "tools" || p.criterion === "size";

/**
 * Step 4: one role's questions (at most 4). A composed question shows its parts one at a time. Each part has its options (a picked option can be edited), the person's
 * own words or voice, its own "Sari peste", and "Nu se aplică" on tools and size. Send needs at least one answered
 * part (P1); a part left alone is sent as skipped.
 */
export function QuestionsStep({ role, questions, locale, sending, failed, onSend, onSkipAll }: Props) {
  const t = useT();
  const [answers, setAnswers] = useState<Record<string, PartAnswer>>({});
  // Parts whose voice is busy; a part skipped mid-recording leaves the set, since its box unmounts without saying so.
  const [voiceBusy, setVoiceBusy] = useState<ReadonlySet<string>>(new Set());
  const busyPart = (k: string, busy: boolean) => setVoiceBusy((s) => {
    if (s.has(k) === busy) return s;
    const next = new Set(s);
    if (busy) next.add(k);
    else next.delete(k);
    return next;
  });
  // How many parts of each composed question are on screen: the next one appears once the one before is answered,
  // skipped or marked "Nu se aplică", and stays there even if that answer is taken back.
  const [reached, setReached] = useState<Record<string, number>>({});
  const of = (k: string): PartAnswer => answers[k] ?? { value: "", via: [], mode: "answer" };
  const textOf = (p: QuestionPart, a: PartAnswer) => withoutOpenBlanks(a.value, p.options).trim();
  const answered = (p: QuestionPart, a: PartAnswer) => a.mode === "na" || (a.mode === "answer" && textOf(p, a) !== "");
  const settled = (p: QuestionPart, a: PartAnswer) => a.mode !== "answer" || answered(p, a);
  const set = (q: QuestionV2, i: number, next: Partial<PartAnswer>) => {
    const k = partKey(q, i);
    if (next.mode && next.mode !== "answer") busyPart(k, false);
    const part = { ...of(k), ...next };
    setAnswers((a) => ({ ...a, [k]: part }));
    if (i + 1 < q.parts.length && settled(q.parts[i]!, part)) setReached((r) => ((r[q.id] ?? 1) > i + 1 ? r : { ...r, [q.id]: i + 2 }));
  };

  const built = (): WriteAnswer[] => questions.flatMap((q) => q.parts.map((p, i): WriteAnswer => {
    const a = of(partKey(q, i));
    const base = { questionId: q.id, criterion: p.criterion, lineId: p.lineId || q.lineId };
    if (a.mode === "na") return { ...base, text: "", kind: "na" };
    const text = textOf(p, a);
    if (a.mode === "skip" || !text) return { ...base, text: "", kind: "skip" };
    // typed or spoken words (also over a picked option) are the person's own; a pick alone is an option
    return { ...base, text, kind: a.via.some((v) => v !== "pick") ? "free" : "option" };
  }));
  const any = questions.some((q) => q.parts.some((p, i) => answered(p, of(partKey(q, i)))));

  return (
    <>
      <h2 className="fm-q" id="fm-step-title">{[role.title, role.company].filter(Boolean).join(" · ")}</h2>
      {questions.map((q) => (
        <section key={q.id} className="flow-question" aria-label={q.text}>
          <h3>{q.text}</h3>
          <p className="flow-gain">{t("flow.q.gain", { n: q.gain })}</p>
          {q.parts.slice(0, reached[q.id] ?? 1).map((p, i) => {
            const k = partKey(q, i);
            const a = of(k);
            const asked: Question = { bulletId: p.lineId || q.lineId || "role", text: p.prompt, options: p.options.slice(0, 4), kind: "detail" };
            return (
              <div key={k} className="flow-part">
                {q.parts.length > 1 && <p className="flow-part-prompt">{p.prompt}</p>}
                {a.mode === "answer" ? (
                  <AnswerBox question={asked} value={a.value} via={a.via} onChange={(value, via) => set(q, i, { value, via })}
                    locale={locale} label={p.prompt} readOnly={sending} onBusyChange={(busy) => busyPart(k, busy)} />
                ) : (
                  <p className="fm-fine">{t(a.mode === "skip" ? "flow.q.skipped" : "flow.q.naDone")}</p>
                )}
                {answered(p, a) && <p className="flow-noted" role="status">{t("flow.q.noted")}</p>}
                <div className="flow-part-foot">
                  {a.mode === "answer" ? (
                    <>
                      <button type="button" className="fm-ghost" disabled={sending} onClick={() => set(q, i, { mode: "skip" })}>{t("flow.q.skip")}</button>
                      {canBeNa(p) && <button type="button" className="fm-ghost" disabled={sending} onClick={() => set(q, i, { mode: "na" })}>{t("flow.q.na")}</button>}
                    </>
                  ) : (
                    <button type="button" className="fm-ghost" disabled={sending} onClick={() => set(q, i, { mode: "answer" })}>{t("flow.q.undo")}</button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}
      {failed && <p role="alert" className="ui-notice ui-notice--bad">{t("flow.q.failed")}</p>}
      {sending && <p className="fm-fine" aria-live="polite">{t("flow.q.writing")}</p>}
      <div className="fm-foot">
        <button type="button" className="fm-ghost" disabled={sending} onClick={onSkipAll}>{t("flow.q.skipAll")}</button>
        <button type="button" className="fm-btn" disabled={sending || voiceBusy.size > 0 || !any} onClick={() => onSend(built())}>{t("flow.q.send")}</button>
      </div>
    </>
  );
}
