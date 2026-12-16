import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Answer, Locale, TailorQuestion } from "@resumora/shared";
import { useT } from "../i18n/t.ts";
import { roleName } from "./ChangesList.tsx";
import { roleMeta, type Role } from "./role.ts";

/**
 * What a row holds. A tool or skill: the roles ticked, or "No". A language: its level, or "No". A certificate: "Yes" or
 * "No". Nothing yet: no value and no role.
 */
type Pick = { value: string | null; roleIds: string[] };
const NONE: Pick = { value: null, roleIds: [] };
const NO: Pick = { value: "No", roleIds: [] };

type Props = {
  /**
   * One per thing the job asks for: first the new ones, the most useful on top, then the ones whose answer is already
   * known (`known`), each with that answer (`prefill`).
   */
  questions: TailorQuestion[];
  /** The person's roles, in CV order. */
  roles: Role[];
  locale: Locale;
  /** The answers given before, when the screen is opened again. */
  answers?: Answer[];
  /** While the answers are being sent. */
  busy: boolean;
  /** One answer per question; a row left untouched is a skip, and a known row left as it is sends its answer. */
  onSubmit(answers: Answer[]): void;
  /** Leaves without sending anything: only when the screen was opened to change earlier answers. */
  onCancel?(): void;
  /**
   * Set when the screen opens by itself after the wait, because the match ended lower than with the Base CV (`from`,
   * then `to`): the questions are about what the tailored CV shows less of.
   */
  lower?: { from: number | null; to: number | null };
};

/** Roles shown in a row before "more". */
const ROLES = 3;

/** A tool or skill is answered by ticking the roles where it is true; a language by its level, a certificate by yes or no. */
const ticksRoles = (question: TailorQuestion) => question.kind !== "level" && question.kind !== "holds";
/** What a row is about, in a word or two: the language, the certificate, the tool or skill. */
const nameOf = (question: TailorQuestion) => question.skill?.trim() || question.text;

/** A stored value as a row of this kind holds it; nothing for a value that is not its kind's. */
function held(question: TailorQuestion, value: string, roleIds: string[] = []): Pick {
  if (value === "No") return NO;
  if (ticksRoles(question)) return { value: null, roleIds };
  return (question.kind === "level" ? question.options.includes(value) : value === "Yes") ? { value, roleIds: [] } : NONE;
}

/** A row's first state: the run's own answer to it when there is one, else what is already known, else nothing. */
function startOf(question: TailorQuestion, answer: Answer | undefined): Pick {
  if (!answer) return question.prefill ? held(question, question.prefill.value, question.prefill.roleIds) : NONE;
  if (answer.via === "skip" || answer.value === null) return NONE;
  // An answer from when the screen had "No, but I used something similar" is a no: that answer wrote nothing either.
  if (answer.use === "none" || answer.use === "similar") return NO;
  // A tick is read by its roles, as the server reads it. It answers only a row with roles to tick: a screen from before
  // languages and certificates had rows of their own showed every row that way, and the server keeps none of that.
  if (answer.use === "used") return ticksRoles(question) ? { value: null, roleIds: answer.roleIds ?? [] } : NONE;
  return held(question, answer.value);
}

/** What a row sends: its answer, as a row of its kind is read, or a skip for a row left untouched. */
function answerOf(question: TailorQuestion, { value, roleIds }: Pick, roles: Role[]): Answer {
  const questionId = question.id;
  if (value === "No") return { questionId, value, via: "option", use: "none" };
  if (value !== null) return { questionId, value, via: "option" };
  // A tick stands only for a role the CV has, in the CV's order.
  const ticked = roles.map((role) => role.id).filter((id) => roleIds.includes(id));
  return ticked.length > 0 ? { questionId, value: "Yes", via: "option", use: "used", roleIds: ticked } : { questionId, value: null, via: "skip" };
}

/**
 * Every question of a tailoring on one screen. The new rows are all open, in the order received: a tool or skill is
 * answered by ticking the roles where it is true, a language with its level, a certificate with yes or no, and each
 * with one tap for "no". A role the CV hints at comes first and says so, but nothing is ticked for the person: a tick
 * is their own statement, and it is what gets written. Under them, folded, the answers already known (kept from
 * earlier jobs, or read from the CV's enrichment): each is sent as it stands unless "Change" opens it.
 */
export function GapQuestions({ questions, roles, locale, answers = [], busy, onSubmit, onCancel, lower }: Props) {
  const t = useT();
  const [picks, setPicks] = useState<Record<string, Pick>>(() => {
    const given = new Map(answers.map((answer) => [answer.questionId, answer]));
    return Object.fromEntries(questions.map((question) => [question.id, startOf(question, given.get(question.id))]));
  });
  const [allRoles, setAllRoles] = useState<string[]>([]);
  const [showKnown, setShowKnown] = useState(false);
  const pick = (id: string) => picks[id] ?? NONE;
  const set = (id: string, next: Pick) => setPicks((all) => ({ ...all, [id]: next }));
  const fresh = questions.filter((question) => !question.known);
  const known = questions.filter((question) => question.known);
  // The known rows shown as rows to answer: one that starts with nothing to send, and each one "Change" opened. Such a
  // row stays one while it is answered: a line takes its place only on a later visit.
  const [open, setOpen] = useState<string[]>(() =>
    known.filter((question) => answerOf(question, pick(question.id), roles).via === "skip").map((question) => question.id));
  // The row "Change" opened last. It took the place of the line the button sat on, so the keyboard moves there with it.
  const [changed, setChanged] = useState<string | null>(null);
  const opened = useRef<HTMLDivElement | null>(null);
  useEffect(() => { opened.current?.focus(); }, [changed]);
  const change = (id: string) => { setOpen((ids) => [...ids, id]); setChanged(id); };

  const toggle = (id: string, roleId: string) => {
    const now = pick(id).roleIds;
    set(id, { value: null, roleIds: now.includes(roleId) ? now.filter((x) => x !== roleId) : [...now, roleId] });
  };
  /** One choice at a time; the same choice again leaves the row untouched. */
  const choose = (id: string, value: string) => set(id, pick(id).value === value ? NONE : { value, roleIds: [] });
  const submit = () => onSubmit(questions.map((question) => answerOf(question, pick(question.id), roles)));

  const levelName = (level: string) => (level === "C2" ? t("tailor.gaps.levelTop") : level);
  const chip = (id: string, value: string, label: string) => (
    <button key={value} type="button" className="answer-opt" aria-pressed={pick(id).value === value} onClick={() => choose(id, value)}>{label}</button>
  );

  /** A row to answer: its question, why it is asked, and the choices of its kind. */
  const openRow = (question: TailorQuestion) => {
    const { id } = question;
    const heading = `gap-${id}`;
    const suggested = question.suggestedRoleIds ?? [];
    let title = question.text;
    let choices: ReactNode;
    if (question.kind === "level") {
      title = t("tailor.gaps.level", { language: nameOf(question) });
      choices = <>
        <div className="answer-opts">{question.options.map((level) => chip(id, level, levelName(level)))}</div>
        <div className="answer-opts">{chip(id, "No", t("tailor.gaps.levelNone"))}</div>
      </>;
    } else if (question.kind === "holds") {
      title = t("tailor.gaps.holds", { name: nameOf(question) });
      choices = <div className="answer-opts">{chip(id, "Yes", t("tailor.gaps.yes"))}{chip(id, "No", t("tailor.gaps.none"))}</div>;
    } else {
      const ticked = pick(id).roleIds;
      // The roles the CV hints at first, then CV order. A row opens with a few; a ticked one is always in sight.
      const ordered = [...roles.filter((r) => suggested.includes(r.id)), ...roles.filter((r) => !suggested.includes(r.id))];
      const first = ordered.filter((r, i) => i < Math.max(ROLES, suggested.length) || ticked.includes(r.id));
      const visible = allRoles.includes(id) ? ordered : first;
      const more = ordered.length - visible.length;
      choices = <>
        <div className="answer-opts">
          {visible.map((r) => <button key={r.id} type="button" className="answer-opt" aria-pressed={ticked.includes(r.id)} onClick={() => toggle(id, r.id)}>
            {[r.title.trim() || t("tailor.role.untitled"), roleMeta(r, locale)].filter(Boolean).join(" · ")}
            {suggested.includes(r.id) && <span className="tailor-gap-hinted"> · {t("tailor.gaps.hinted")}</span>}
          </button>)}
          {more > 0 && <button type="button" className="answer-opt is-other" onClick={() => setAllRoles((ids) => [...ids, id])}>
            {t(more === 1 ? "tailor.gaps.moreRolesOne" : "tailor.gaps.moreRoles", { n: more })}</button>}
        </div>
        <div className="answer-opts">{chip(id, "No", t("tailor.gaps.none"))}</div>
      </>;
    }
    return <div key={id} role="group" aria-labelledby={heading} className="ui-sheet ui-focusable tailor-gaprow"
      ref={id === changed ? opened : undefined} tabIndex={id === changed ? -1 : undefined}>
      <h2 className="ui-heading" id={heading}>{title}</h2>
      {question.need && <p className="ui-small tailor-gap-why">
        <b>{t(`tailor.gaps.need.${question.need}`)}</b>{" "}
        {question.adLine ? <q lang="und">{question.adLine}</q> : question.skill}
      </p>}
      {question.hint && suggested.length > 0 && <p className="ui-small ui-muted">{t("tailor.gaps.hint", { hint: question.hint })}</p>}
      {choices}
    </div>;
  };

  /** A known answer as one line: what it is about, the answer in words, and the way to change it. */
  const knownLine = (question: TailorQuestion) => {
    const heading = `gap-${question.id}`;
    const sent = answerOf(question, pick(question.id), roles);
    const names = roles.filter((role) => sent.roleIds?.includes(role.id)).map((role) => roleName(role) || t("tailor.role.untitled"));
    const said = sent.use === "used" ? t("tailor.gaps.yesIn", { roles: names.join("; ") })
      : sent.use === "none" ? t(question.kind === "level" ? "tailor.gaps.levelNone" : "tailor.gaps.none")
      : question.kind === "level" ? levelName(sent.value ?? "") : t("tailor.gaps.yes");
    // The enrichment's mark stays while the answer is the one the enrichment gave.
    const enriched = question.from === "enrich" && JSON.stringify(sent) === JSON.stringify(answerOf(question, startOf(question, undefined), roles));
    return <div key={question.id} role="group" aria-labelledby={heading} className="ui-sheet tailor-knownrow">
      <h2 id={heading}>{nameOf(question)}</h2>
      <p><span>{said}</span>{" "}{enriched && <span className="tailor-known-from">{t("tailor.gaps.fromEnrich")}</span>}</p>
      <button type="button" className="ui-btn ui-btn--quiet" onClick={() => change(question.id)}>{t("tailor.gaps.change")}</button>
    </div>;
  };

  return <section className="tailor-gaps ui-stack">
    <h1 className="ui-title">{lower
      ? (lower.from !== null && lower.to !== null ? t("tailor.gaps.lowerTitle", { from: lower.from, to: lower.to }) : t("tailor.gaps.lowerTitlePlain"))
      : fresh.length === 0 ? t("tailor.gaps.knownTitle")
      : t(fresh.length === 1 ? "tailor.gaps.titleOne" : "tailor.gaps.titleMany", { n: fresh.length })}</h1>
    <p className="ui-lead">{t(lower ? "tailor.gaps.lowerLead" : fresh.length === 0 ? "tailor.gaps.knownLead" : "tailor.gaps.lead")}</p>
    {onCancel && !lower && <p className="ui-notice" role="note">{t("tailor.gaps.again")}</p>}
    {fresh.map(openRow)}
    {known.length > 0 && <div className="tailor-known">
      <button type="button" className="ui-focusable tailor-known-fold" aria-expanded={showKnown} onClick={() => setShowKnown(!showKnown)}>
        <span>{t("tailor.gaps.known", { n: known.length })}</span><span aria-hidden="true">{showKnown ? "▾" : "▸"}</span>
      </button>
      <p className="ui-small ui-muted">{t("tailor.gaps.knownNote")}</p>
      {showKnown && known.map((question) => (open.includes(question.id) ? openRow(question) : knownLine(question)))}
    </div>}
    <p className="tailor-gaps-go">
      {onCancel && <button type="button" className="ui-btn ui-btn--quiet" disabled={busy} onClick={onCancel}>{t(lower ? "tailor.gaps.lowerSkip" : "tailor.gaps.cancel")}</button>}
      <button type="button" className="ui-btn ui-btn--primary" disabled={busy} onClick={submit}>{t(lower ? "tailor.gaps.lowerGo" : "tailor.gaps.go")}</button>
    </p>
  </section>;
}
