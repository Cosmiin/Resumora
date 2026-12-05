import {
  MAX_LONG_TEXT, MAX_TEXT, newId, type Change, type Experience, type QuestionV2, type Skippable, type WriteAnswer, type WriteRoleAnswer,
} from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";

/** What the person chose for one line: the new text, the old one back, or their own edit. */
export type LineChoice = { mode: "new" | "old" | "edit"; text?: string };

/**
 * The answers the writer could use, in the order it numbered them (a1, a2…): the server counts only picked or typed
 * answers with text, as `writeRole` does.
 */
export const givenAnswers = (sent: readonly WriteAnswer[]) => sent.filter((a) => (a.kind === "option" || a.kind === "free") && a.text.trim());

/** The answers a written line used ("a2" → the second given answer). */
export function answersOf(usedAnswers: readonly string[], sent: readonly WriteAnswer[]): WriteAnswer[] {
  const given = givenAnswers(sent);
  return usedAnswers.flatMap((id) => {
    const a = given[Number(id.replace(/^a/, "")) - 1];
    return a ? [a] : [];
  });
}

/** The line's text after the person's choice. */
export function finalText(line: WriteRoleAnswer["lines"][number], choice: LineChoice | undefined, oldText: string | undefined): string {
  if (choice?.mode === "old") return oldText ?? line.text;
  if (choice?.mode === "edit") return (choice.text ?? line.text).trim();
  return line.text;
}

/**
 * "Aprob tot rolul": the CV actions that save the approved role — its changed lines (new lines for a role that had
 * none), every answer as a role note (so it is not asked again and the change shows its source), and the criteria the
 * person marked "Nu se aplică" kept on the role. `keepOld`: the person chose the old version of the whole role.
 */
export function approvalActions(input: {
  role: Experience;
  draft: WriteRoleAnswer;
  sent: readonly WriteAnswer[];
  questions: readonly QuestionV2[];
  choices: Record<string, LineChoice>;
  keepOld: boolean;
  now?: string;
}): CvAction[] {
  const { role, draft, sent, questions, choices, keepOld } = input;
  const actions: CvAction[] = [];
  const changes: Change[] = [];
  if (!keepOld) {
    for (const line of draft.lines) {
      const current = role.bullets.find((b) => b.id === line.id);
      const text = finalText(line, choices[line.id], current?.text).slice(0, MAX_TEXT);
      if (!text) continue;
      if (!current) changes.push({ id: line.id, kind: "new", text });
      else if (text !== current.text) changes.push({ id: newId(), kind: "bullet", bulletId: line.id, text });
    }
  }
  if (changes.length) actions.push({ type: "applyRoleChanges", roleId: role.id, changes });

  const askedAt = input.now ?? new Date().toISOString();
  const lineIds = new Set([...role.bullets.map((b) => b.id), ...draft.lines.map((l) => l.id)]);
  for (const a of givenAnswers(sent)) {
    const q = questions.find((x) => x.id === a.questionId);
    if (!q) continue;
    actions.push({
      type: "setNote", roleId: role.id,
      note: {
        id: newId(), question: q.text.slice(0, MAX_TEXT), answer: a.text.trim().slice(0, MAX_LONG_TEXT),
        ...(a.lineId && lineIds.has(a.lineId) ? { bulletId: a.lineId } : {}),
        via: [a.kind === "option" ? "pick" : "type"], askedAt,
      },
    });
  }
  const skipped = [...new Set<Skippable>([...(role.skipped ?? []), ...draft.skipped])];
  if (skipped.length !== (role.skipped ?? []).length) actions.push({ type: "setSkipped", roleId: role.id, skipped });
  return actions;
}

/** The words of `after` that are not in `before`, for highlighting what changed (a longest-common-subsequence on words). */
export function changedWords(before: string, after: string): { text: string; added: boolean }[] {
  const a = before.split(/(\s+)/);
  const b = after.split(/(\s+)/);
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: { text: string; added: boolean }[] = [];
  const push = (text: string, added: boolean) => {
    const last = out.at(-1);
    if (last && (last.added === added || !text.trim())) last.text += text;
    else out.push({ text, added: added && !!text.trim() });
  };
  let i = 0;
  let j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) {
      push(b[j]!, false);
      i++;
      j++;
    } else if (i < n && lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else {
      push(b[j]!, true);
      j++;
    }
  }
  return out;
}
