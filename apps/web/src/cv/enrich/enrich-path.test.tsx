import { useReducer, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, fingerprint, type BudgetItem, type CvContent, type Experience, type Note, type RoleResult } from "@resumora/shared";
import { cvReducer, type CvAction } from "../edit/cvReducer.ts";
import type { RoleScoreState } from "./useRoleScores.ts";
import { ApiClientError } from "../../lib/api-error.ts";

const api = vi.hoisted(() => ({ reportFailure: vi.fn(), improveBullet: vi.fn(), brainDump: vi.fn(), orderRole: vi.fn(), checkChanges: vi.fn(), placeAnswersOnCv: vi.fn(), getSkillSuggestions: vi.fn() }));
vi.mock("./enrich-api.ts", () => api);

const note = (question: string, answer: string): Note => ({ id: `n-${question}`, question, answer, via: ["type"], askedAt: "2026-11-17T00:00:00Z" });
// Each step is a stub: these tests are about the path around them.
vi.mock("./ToolsStep.tsx", () => ({
  ToolsStep: ({ onDone }: { onDone(n: { roleId: string; note: Note }[]): void }) => (
    <div><p>Tools step</p><button type="button" onClick={() => onDone([])}>Tools done</button></div>
  ),
}));
vi.mock("./BudgetStep.tsx", () => ({
  BudgetStep: ({ items, onAnswer, onTalk, onRoleDone, onDone }: { items: BudgetItem[]; onAnswer(i: BudgetItem, t: string, v: string[]): void; onTalk(r: string, t: string, v: string[]): void; onRoleDone?(r: string): void; onDone(): void }) => (
    <div>
      <button type="button" onClick={() => {
        const first = items[0]!.roleId;
        for (const i of items) if (i.roleId === first) onAnswer(i, `Answer to ${i.question.text}`, ["type"]);
        onRoleDone?.(first);
      }}>Leave the first role</button>
      <p>Budget: {items.map((i) => i.question.text).join(" | ")}</p>
      <button type="button" onClick={() => { for (const i of items) onAnswer(i, `Answer to ${i.question.text}`, ["type"]); onDone(); }}>Answer all</button>
      <button type="button" onClick={() => { onAnswer(items[0]!, "First answer", ["type"]); onAnswer(items[0]!, "Corrected answer", ["type"]); }}>Answer twice</button>
      <button type="button" onClick={() => { onTalk("r1", `Talked before ${items[0]!.question.text}`, ["type"]); onDone(); }}>Talk and finish</button>
      <button type="button" onClick={() => {
        const line = items.find((i) => i.kind === "line")!;
        const twin = { ...line, question: { ...line.question, bulletId: `${line.roleId}b2` } } as BudgetItem;
        onAnswer(line, "About line one", ["type"]);
        onAnswer(twin, "About line two", ["type"]);
      }}>Same wording, two lines</button>
    </div>
  ),
}));

import { EnrichPath, averageScore, strengthWeights } from "./EnrichPath.tsx";

const role = (id: string, over: Partial<Experience> = {}): Experience => ({
  id, company: "Acme", title: `Role ${id}`, location: "", startDate: "2020-01", endDate: "", current: false, description: "",
  bullets: [{ id: `${id}b1`, text: "Did reports." }, { id: `${id}b2`, text: "Cut costs by 10% in a year." }], notes: [], ...over,
});
const grade = (id: string, score: number) => ({
  id, score, contribution: "specific" as const, clarity: "specific" as const, specificity: "specific" as const,
  impact: "missing" as const, issue: "impact" as const, tip: null, question: null,
});
function result(r: Experience, score: number, over: Partial<RoleResult> = {}): RoleResult {
  return { roleId: r.id, policy: "score/8", fingerprint: fingerprint(r, "en"), score, nextStep: null, thin: false,
    bullets: [grade(`${r.id}b1`, 60), grade(`${r.id}b2`, 90)],
    questions: [{ bulletId: `${r.id}b1`, text: `What changed in ${r.id}?`, options: [], kind: "result" }],
    roleQuestions: [{ id: "rq1", text: "What does Acme do?", options: [], kind: "role", topic: "company" }, { id: "rq2", text: `Did anyone report to you in ${r.id}?`, options: [], kind: "role", topic: "leadership" }],
    ...over };
}
const r1 = role("r1");
const r2 = role("r2", { company: "Beta" });
const cv: CvContent = { ...emptyCv("en"), experience: [r1, r2] };
const ready = (r: Experience, score: number, over: Partial<RoleResult> = {}): RoleScoreState => ({ state: "ready", result: result(r, score, over) });

function Harness({ initial, onAction, onClose = () => {}, extra, start = cv, onScore, autoStart, live }: { initial: Map<string, RoleScoreState>; onAction?(a: CvAction): void; onClose?(): void; extra?: string; start?: CvContent; onScore?(r: RoleResult): void; autoStart?: boolean; /** A score the path puts is shown, as the editor does. */ live?: boolean }) {
  const [state, apply] = useReducer(cvReducer, start);
  const [scores, setScores] = useState(initial);
  return (
    <>
      <button type="button" onClick={() => setScores(new Map([
        ["r1", ready(state.experience[0]!, 88, extra ? { roleQuestions: [{ id: "rq9", text: extra, options: [], kind: "role", topic: "other" }] } : {})],
        ["r2", ready(state.experience[1]!, 80, { questions: [], roleQuestions: [] })]]))}>Rescore</button>
      <EnrichPath cv={state} scores={scores} waitForSave={() => Promise.resolve()} onClose={onClose} autoStart={autoStart}
        onScore={(r) => { onScore?.(r); if (live) setScores((m) => new Map(m).set(r.roleId, { state: "ready", result: r })); }}
        dispatch={(a) => { onAction?.(a); apply(a); }} />
    </>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.improveBullet.mockImplementation(({ bulletId }: { bulletId: string }) => Promise.resolve({ proposal: { bulletId, text: `Better ${bulletId}.` }, bulletBefore: 60, bulletAfter: 90, roleBefore: 60, roleAfter: 70, cached: false }));
  api.brainDump.mockResolvedValue({ proposals: [], roleBefore: null, roleAfterAll: null });
  api.placeAnswersOnCv.mockResolvedValue({ changes: [] });
  api.getSkillSuggestions.mockResolvedValue({ suggestions: [], sort: [] });
  // The whole-role step finds nothing to put in order unless a test says otherwise: the line changes are what is shown.
  api.orderRole.mockResolvedValue({ ok: false, reason: "nothing" });
  // Keeps every change, and predicts the role at 85.
  api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) =>
    Promise.resolve({ result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` }, kept: changes.map((c) => c.id), held: [] }));
});

/** The change list put on the CV for a role. */
const appliedTo = (actions: CvAction[], roleId: string) =>
  actions.flatMap((a) => (a.type === "applyRoleChanges" && a.roleId === roleId ? a.changes : []));
/** The approval screen a round with a change ends in: "Looks good" puts the prepared roles on the CV. */
const approve = async () => userEvent.click(await screen.findByRole("button", { name: "Looks good" }));
const LINE_BY_LINE = "I couldn't put the whole role in order this time, so its lines changed one at a time.";

describe("the short path", () => {
  // r2 has nothing left to ask: only its weak line is worked on.
  const scores = () => new Map<string, RoleScoreState>([["r1", ready(r1, 60)], ["r2", ready(r2, 70, { questions: [], roleQuestions: [] })]]);

  it("shows that it is reading the CV, and no score, until every role is checked", async () => {
    render(<Harness initial={new Map([["r1", ready(r1, 60)], ["r2", { state: "scoring" }]])} />);
    expect(screen.getByRole("heading", { name: "Reading your CV…" })).toBeInTheDocument();
    // r1 already has its score: a number now would move when r2's arrives.
    expect(screen.queryByText(/Your CV:/)).toBeNull();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
    // (88*3 + 80*2) / 5 = 84.8
    expect(screen.getByRole("heading", { name: "Your CV: 85" })).toBeInTheDocument();
    expect(screen.queryByText("Reading your CV…")).toBeNull();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
  });

  it("shows the CV's score at the start, then tools, the questions, the roles to approve and the end", async () => {
    const actions: CvAction[] = [];
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} />);
    // Weighted: r1 counts 3, r2 counts 2 → (60*3 + 70*2) / 5 = 64.
    expect(screen.getByRole("heading", { name: "Your CV: 64" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByText("Tools step")).toBeInTheDocument();
    expect(screen.queryByText(/Your CV:/)).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    // The company question is never in the budget; the role's own question and the line question are.
    const budget = await screen.findByText(/^Budget:/);
    expect(budget.textContent).not.toContain("What does Acme do?");
    expect(budget.textContent).toContain("Did anyone report to you in r1?");
    expect(budget.textContent).toContain("What changed in r1?");
    expect(screen.queryByText(/Your CV:/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
    expect(actions.some((a) => a.type === "setNote" && a.note.question === "What changed in r1?")).toBe(true);
    // Every changed role is shown once, with no button per line, and nothing is on the CV before "Looks good".
    expect(await screen.findByRole("heading", { name: "Your roles, put in order" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply all" })).toBeNull();
    expect(appliedTo(actions, "r1")).toEqual([]);
    await approve();
    expect(await screen.findByRole("button", { name: "Keep editing" })).toBeInTheDocument();
    expect(appliedTo(actions, "r1")).toEqual([
      { id: "bullet:r1b1", kind: "bullet", bulletId: "r1b1", text: "Better r1b1." },
      // A question about the whole role was answered: lines below 100 are worked on too.
      { id: "bullet:r1b2", kind: "bullet", bulletId: "r1b2", text: "Better r1b2." },
    ]);
    // r2 got no answers: only its weak line is tidied.
    expect(appliedTo(actions, "r2")).toEqual([{ id: "bullet:r2b1", kind: "bullet", bulletId: "r2b1", text: "Better r2b1." }]);
    // Every answer of this round is offered to be placed, on the role with its prepared changes.
    expect(api.placeAnswersOnCv).toHaveBeenCalledWith(expect.objectContaining({
      roleId: "r1", fingerprint: fingerprint(r1, "en"),
      questions: expect.arrayContaining(["What changed in r1?", "Did anyone report to you in r1?"]),
    }));
    expect(api.checkChanges).toHaveBeenCalledWith(expect.objectContaining({ roleId: "r1", hold: true }));
    await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
    expect(await screen.findByRole("heading", { name: "Your CV: 64 → 85" })).toBeInTheDocument();
  });

  it("an answer is saved with the line or the role topic it was about, and a topic already answered is not asked again", async () => {
    const actions: CvAction[] = [];
    // The role already says whether anyone reported to the person, in other words than the question waiting.
    const told = role("r1", { notes: [{ ...note("Did you lead people?", "No"), topic: "leadership" }] });
    render(<Harness initial={new Map([["r1", ready(told, 60)], ["r2", ready(r2, 70, { questions: [], roleQuestions: [] })]])}
      start={{ ...cv, experience: [told, r2] }} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await screen.findByText("Tools step");
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    expect(await screen.findByText("Budget: What changed in r1?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
    const saved = actions.flatMap((a) => (a.type === "setNote" ? [a.note] : [])).find((n) => n.question === "What changed in r1?");
    expect(saved).toMatchObject({ bulletId: "r1b1" });
    expect(saved).not.toHaveProperty("topic");
  });

  it("a question about the role is saved with its topic", async () => {
    const actions: CvAction[] = [];
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await screen.findByText("Tools step");
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
    const saved = actions.flatMap((a) => (a.type === "setNote" ? [a.note] : [])).find((n) => n.question === "Did anyone report to you in r1?");
    expect(saved).toMatchObject({ topic: "leadership" });
    expect(saved).not.toHaveProperty("bulletId");
  });

  it("8 more questions starts another round without asking a question twice", async () => {
    render(<Harness initial={scores()} extra="Which teams did you work with in r1?" />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    const first = (await screen.findByText(/^Budget:/)).textContent ?? "";
    await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
    await approve();
    await screen.findByRole("button", { name: "Keep editing" });
    await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
    await userEvent.click(await screen.findByRole("button", { name: "1 more question" }));
    const second = (await screen.findByText(/^Budget:/)).textContent ?? "";
    expect(second).toBe("Budget: Which teams did you work with in r1?");
    expect(first).toContain("What changed in r1?");
  });

  it("after a round, asks for skills once the save is done and shows them on the end screen; Add all puts them in one addSkills", async () => {
    const actions: CvAction[] = [];
    api.getSkillSuggestions.mockResolvedValue({ suggestions: [
      { name: "Gem", group: "technicalSkills", lines: [{ roleId: "r1", text: "Gem" }], picked: true },
      { name: "Reporting", group: "professionalSkills", lines: [{ roleId: "r1", text: "Did reports." }], picked: false },
    ], sort: [] });
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await screen.findByText(/^Budget:/);
    expect(api.getSkillSuggestions).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
    // The skills are read from the saved CV, so they are asked for only once the roles are approved.
    await screen.findByRole("button", { name: "Looks good" });
    expect(api.getSkillSuggestions).not.toHaveBeenCalled();
    await approve();
    await userEvent.click(await screen.findByRole("button", { name: "Add all 2" }));
    expect(api.getSkillSuggestions).toHaveBeenCalledTimes(1);
    const adds = actions.filter((a) => a.type === "addSkills");
    expect(adds).toHaveLength(1);
    expect(adds[0]).toMatchObject({ type: "addSkills", skills: [
      { id: expect.any(String), name: "Gem", group: "technicalSkills" },
      { id: expect.any(String), name: "Reporting", group: "professionalSkills" },
    ] });
    expect(screen.getByRole("status")).toHaveTextContent("2 skills added to your CV.");
  });

  it("a failed skills request shows the end screen without the block or an error", async () => {
    api.getSkillSuggestions.mockRejectedValue(new Error("down"));
    render(<Harness initial={scores()} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
    await approve();
    await screen.findByRole("button", { name: "Keep editing" });
    await waitFor(() => expect(api.getSkillSuggestions).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Your roles show/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an answer from an earlier round is not shown after More questions starts a new one", async () => {
    let release: (v: unknown) => void = () => {};
    // Round 1's answer is held back; round 2's never comes, so only round 1's could fill the block.
    api.getSkillSuggestions
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockImplementationOnce(() => new Promise(() => {}));
    render(<Harness initial={scores()} extra="Which teams did you work with in r1?" />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
    await approve();
    await screen.findByRole("button", { name: "Keep editing" });
    await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
    await userEvent.click(await screen.findByRole("button", { name: "1 more question" }));
    await screen.findByText(/^Budget:/);
    await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
    // Round 2 changes no line (they are already the better ones), so it has nothing to approve.
    await screen.findByRole("button", { name: "Keep editing" });
    await waitFor(() => expect(api.getSkillSuggestions).toHaveBeenCalledTimes(2));
    // Round 1's answer arrives on round 2's end screen: it must not show there.
    release({ suggestions: [{ name: "Gem", group: "technicalSkills", lines: [{ roleId: "r1", text: "Gem" }], picked: true }], sort: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(/Your roles show/)).toBeNull();
  });

  it("goes from the tools to the roles to approve and the end when there is nothing to ask", async () => {
    const actions: CvAction[] = [];
    const quiet = new Map<string, RoleScoreState>([["r1", ready(r1, 60, { questions: [], roleQuestions: [] })], ["r2", ready(r2, 70, { questions: [], roleQuestions: [] })]]);
    render(<Harness initial={quiet} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await approve();
    await screen.findByRole("button", { name: "Keep editing" });
    expect(screen.queryByText(/^Budget:/)).toBeNull();
    // Only the weak line (60) is rewritten, not the one at 90.
    expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1"]);
    expect(appliedTo(actions, "r2").map((c) => c.id)).toEqual(["bullet:r2b1"]);
    expect(api.improveBullet.mock.calls.map(([b]) => b.bulletId)).toEqual(["r1b1", "r2b1"]);
  });

  it("answering a question again (after Back) replaces its note", async () => {
    const actions: CvAction[] = [];
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Answer twice" }));
    const notes = actions.flatMap((a) => (a.type === "setNote" && a.note.answer.endsWith("answer") ? [a.note] : []));
    expect(notes.map((n) => n.answer)).toEqual(["First answer", "Corrected answer"]);
    expect(notes[1]!.id).toBe(notes[0]!.id);
  });

  it("a free answer in a second round is kept next to the first one", async () => {
    const actions: CvAction[] = [];
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} extra="Which teams did you work with in r1?" />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Talk and finish" }));
    await approve();
    await screen.findByRole("button", { name: "Keep editing" });
    await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
    await userEvent.click(await screen.findByRole("button", { name: "1 more question" }));
    await userEvent.click(await screen.findByRole("button", { name: "Talk and finish" }));
    const talks = actions.flatMap((a) => (a.type === "setNote" && a.note.answer.startsWith("Talked before") ? [a.note] : []));
    expect(talks).toHaveLength(2);
    expect(talks[1]!.id).not.toBe(talks[0]!.id);
  });

  it("two lines asked the same words keep two notes", async () => {
    const actions: CvAction[] = [];
    render(<Harness initial={scores()} onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
    await userEvent.click(await screen.findByRole("button", { name: "Same wording, two lines" }));
    const notes = actions.flatMap((a) => (a.type === "setNote" && a.note.answer.startsWith("About line") ? [a.note] : []));
    expect(notes).toHaveLength(2);
    expect(notes[1]!.id).not.toBe(notes[0]!.id);
  });

  describe("preparing", () => {
    const toPrepared = async (onAction?: (a: CvAction) => void, onScore?: (r: RoleResult) => void) => {
      render(<Harness initial={scores()} onAction={onAction} onScore={onScore} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
    };
    const toEnd = async (onAction?: (a: CvAction) => void, onScore?: (r: RoleResult) => void) => {
      await toPrepared(onAction, onScore);
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
    };

    it("shows one ring: finished roles counted and a failed one not placed, while another still works", async () => {
      let release = () => {};
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => roleId === "r2"
        ? Promise.reject(new Error("down"))
        : new Promise((resolve) => {
          release = () => resolve({ result: { ...result(r1, 85), fingerprint: "after-r1" }, kept: changes.map((c) => c.id), held: [], asks: [] });
        }));
      render(<Harness initial={scores()} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
      expect(await screen.findByRole("img", { name: "1 of 2 roles ready" })).toBeInTheDocument();
      expect(screen.getByText("Role r2 · Beta: not placed")).toBeInTheDocument();
      expect(screen.getByText(/^Placing \d+ answers? in Role r1 · Acme$/)).toBeInTheDocument();
      expect(screen.queryByText("All roles at once.")).toBeNull();
      release();
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
    });

    it("places what the answers still lack, replacing the role's own change for the same line, and puts the prediction", async () => {
      api.placeAnswersOnCv.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { changes: [{ id: "answer1", kind: "bullet", bulletId: "r1b1", text: "Better r1b1, for 3 teams." }, { id: "answer2", kind: "new", text: "Reported to the CFO." }] }
        : { changes: [] }));
      const actions: CvAction[] = [];
      const onScore = vi.fn();
      await toEnd((a) => actions.push(a), onScore);
      expect(appliedTo(actions, "r1")).toEqual([
        { id: "bullet:r1b1", kind: "bullet", bulletId: "r1b1", text: "Better r1b1, for 3 teams." },
        { id: "bullet:r1b2", kind: "bullet", bulletId: "r1b2", text: "Better r1b2." },
        { id: "answer2", kind: "new", text: "Reported to the CFO." },
      ]);
      expect(onScore).toHaveBeenCalledWith(expect.objectContaining({ roleId: "r1", fingerprint: "after-r1" }));
      expect(onScore).toHaveBeenCalledWith(expect.objectContaining({ roleId: "r2", fingerprint: "after-r2" }));
    });

    it("a held line's retry after a failure replaces its note instead of adding a second one (score/12)", async () => {
      const held = { id: "answer1", kind: "new", text: "Helped the team." };
      const ask = { changeId: "answer1", text: "What did you do for the team?", options: ["Ran the weekly rota", "Trained new clerks"] };
      api.placeAnswersOnCv.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => Promise.resolve(
        roleId !== "r1" || changes.some((c) => c.id === "answer1") ? { changes: [] } : { changes: [held] }));
      let failOnce = true;
      api.checkChanges.mockImplementation(({ roleId, changes, hold }: { roleId: string; changes: { id: string; kind: string }[]; hold: boolean }) => {
        if (!hold && failOnce) { failOnce = false; return Promise.reject(new Error("down")); }
        return Promise.resolve({
          result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
          kept: changes.filter((c) => !hold || c.kind !== "new").map((c) => c.id), held: hold ? changes.filter((c) => c.kind === "new") : [],
          asks: hold && roleId === "r1" ? [ask] : [], better: [],
        });
      });
      const actions: CvAction[] = [];
      await toPrepared((a) => actions.push(a));
      await approve();
      // Answered before the scores, but placing it fails: the line waits at the end, one fact away.
      await userEvent.click(await screen.findByRole("button", { name: "Ran the weekly rota" }));
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(await screen.findByText("Role r1: one fact away")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Ran the weekly rota" }));
      await userEvent.click(screen.getByRole("button", { name: "Add with this fact" }));
      await waitFor(() => expect(screen.queryByText("Helped the team.")).toBeNull());
      const notes = actions.filter((a): a is Extract<CvAction, { type: "setNote" }> => a.type === "setNote" && a.note.question === ask.text);
      expect(notes).toHaveLength(2);
      expect(notes[1]!.note.id).toBe(notes[0]!.note.id);
    });

    it("a held line with a question is asked before the scores: the answer is saved, placed, checked without holding, and applied", async () => {
      const held = { id: "answer1", kind: "new", text: "Helped the team." };
      const ask = { changeId: "answer1", text: "What did you do for the team?", options: ["Ran the weekly rota", "Trained new clerks"] };
      api.placeAnswersOnCv.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => Promise.resolve(
        roleId !== "r1" ? { changes: [] }
          : changes.some((c) => c.id === "answer1") ? { changes: [{ id: "answer9", kind: "bullet", bulletId: "answer1", text: "Ran the team's weekly rota." }] }
            : { changes: [held] }));
      api.checkChanges.mockImplementation(({ roleId, changes, hold }: { roleId: string; changes: { id: string; kind: string }[]; hold: boolean }) => Promise.resolve({
        result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
        kept: changes.filter((c) => !hold || c.kind !== "new").map((c) => c.id), held: hold ? changes.filter((c) => c.kind === "new") : [],
        asks: hold && roleId === "r1" ? [ask] : [], better: [],
      }));
      const actions: CvAction[] = [];
      const onScore = vi.fn();
      await toPrepared((a) => actions.push(a), onScore);
      await approve();
      expect(await screen.findByRole("heading", { name: ask.text })).toBeInTheDocument();
      expect(screen.getByText("“Helped the team.”")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Ran the weekly rota" }));
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      await screen.findByRole("button", { name: "Keep editing" });
      expect(screen.queryByText("Helped the team.")).toBeNull();
      expect(actions).toContainEqual(expect.objectContaining({ type: "setNote", roleId: "r1", note: expect.objectContaining({ question: ask.text, answer: "Ran the weekly rota" }) }));
      expect(api.placeAnswersOnCv).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: "r1", changes: [held], questions: [ask.text] }));
      expect(api.checkChanges).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: "r1", hold: false, changes: [{ ...held, text: "Ran the team's weekly rota." }] }));
      expect(actions.at(-1)).toEqual({ type: "applyRoleChanges", roleId: "r1", changes: [{ ...held, text: "Ran the team's weekly rota." }] });
      expect(onScore).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: "r1", fingerprint: "after-r1" }));
    });

    it("a held line with no better version is shown before the scores, never after; Add anyway puts it on", async () => {
      api.placeAnswersOnCv.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { changes: [{ id: "answer1", kind: "new", text: "Helped the team." }] } : { changes: [] }));
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string; kind: string }[] }) => Promise.resolve({
        result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
        kept: changes.filter((c) => c.kind !== "new").map((c) => c.id), held: changes.filter((c) => c.kind === "new"), asks: [], better: [],
      }));
      const actions: CvAction[] = [];
      await toPrepared((a) => actions.push(a));
      await approve();
      expect(await screen.findByText("Helped the team.")).toBeInTheDocument();
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Add anyway" }));
      await screen.findByRole("button", { name: "Keep editing" });
      expect(actions.at(-1)).toEqual({ type: "applyRoleChanges", roleId: "r1", changes: [{ id: "answer1", kind: "new", text: "Helped the team." }] });
      expect(screen.queryByText(/Not added/)).toBeNull();
    });

    it("a skipped held line stays off the CV and doesn't come back after the scores", async () => {
      api.placeAnswersOnCv.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { changes: [{ id: "answer1", kind: "new", text: "Helped the team." }] } : { changes: [] }));
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string; kind: string }[] }) => Promise.resolve({
        result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
        kept: changes.filter((c) => c.kind !== "new").map((c) => c.id), held: changes.filter((c) => c.kind === "new"), asks: [], better: [],
      }));
      const actions: CvAction[] = [];
      await toPrepared((a) => actions.push(a));
      await approve();
      await userEvent.click(await screen.findByRole("button", { name: "Skip" }));
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(screen.queryByText("Helped the team.")).toBeNull();
    });

    it("a held line with a better version shows it before the scores; Use this version puts it on the CV", async () => {
      api.placeAnswersOnCv.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { changes: [{ id: "answer1", kind: "new", text: "Helped the team." }] } : { changes: [] }));
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string; kind: string }[] }) => Promise.resolve({
        result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
        kept: changes.filter((c) => c.kind !== "new").map((c) => c.id), held: changes.filter((c) => c.kind === "new"), asks: [],
        better: roleId === "r1" ? [{ changeId: "answer1", text: "Trained the team on the new rota." }] : [],
      }));
      const actions: CvAction[] = [];
      await toPrepared((a) => actions.push(a));
      await approve();
      expect(await screen.findByText("Trained the team on the new rota.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Use this version" }));
      await screen.findByRole("button", { name: "Keep editing" });
      expect(actions.at(-1)).toEqual({ type: "applyRoleChanges", roleId: "r1", changes: [{ id: "answer1", kind: "new", text: "Trained the team on the new rota." }] });
      expect(screen.queryByText(/Not added/)).toBeNull();
    });

    it("when one role's check fails, the other role's changes are on the CV and the notice shows", async () => {
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => (roleId === "r1"
        ? Promise.reject(new ApiClientError(503, "ai_unavailable", "down"))
        : Promise.resolve({ result: { ...result(r2, 85), fingerprint: "after-r2" }, kept: changes.map((c) => c.id), held: [] })));
      const actions: CvAction[] = [];
      await toEnd((a) => actions.push(a));
      expect(appliedTo(actions, "r2").map((c) => c.id)).toEqual(["bullet:r2b1"]);
      expect(appliedTo(actions, "r1")).toEqual([]);
      expect(screen.getByRole("alert")).toHaveTextContent("The changes for Role r1 could not be prepared this time.");
      expect(api.reportFailure).toHaveBeenCalledWith("check-changes", "r1", expect.anything());
    });

    it("a step the busy AI service could not answer yet is asked again: the screen shows the work going on, nothing fails", async () => {
      api.improveBullet.mockRejectedValueOnce(new ApiClientError(503, "ai_busy", "busy"));
      const actions: CvAction[] = [];
      await toPrepared((a) => actions.push(a));
      expect(await screen.findByText("Rewriting your roles and checking each line…")).toBeInTheDocument();
      // It looks like work going on: nothing says the AI is busy.
      expect(screen.queryByText(/busy/i)).toBeNull();
      // Asked again after the 2 s pause.
      await screen.findByRole("button", { name: "Looks good" }, { timeout: 5000 });
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(api.reportFailure).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
    }, 10_000);

    it("Try again on the end prepares only the failed role again, shows its changes for approval, then puts them on the CV", async () => {
      let r1Checks = 0;
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => {
        if (roleId === "r1" && r1Checks++ === 0) return Promise.reject(new ApiClientError(503, "ai_unavailable", "down"));
        return Promise.resolve({ result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` }, kept: changes.map((c) => c.id), held: [] });
      });
      const actions: CvAction[] = [];
      await toEnd((a) => actions.push(a));
      expect(appliedTo(actions, "r1")).toEqual([]);
      const r2Checks = api.checkChanges.mock.calls.filter((call) => (call[0] as { roleId: string }).roleId === "r2").length;
      await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("group", { name: "Role r1" })).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Role r2" })).toBeNull();
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(api.checkChanges.mock.calls.filter((call) => (call[0] as { roleId: string }).roleId === "r2")).toHaveLength(r2Checks);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("when the CV moved on (409), that role's changes go on the CV anyway, with no prediction", async () => {
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string }[] }) => (roleId === "r1"
        ? Promise.reject(new ApiClientError(409, "not_saved", "not saved"))
        : Promise.resolve({ result: { ...result(r2, 85), fingerprint: "after-r2" }, kept: changes.map((c) => c.id), held: [] })));
      const actions: CvAction[] = [];
      const onScore = vi.fn();
      await toEnd((a) => actions.push(a), onScore);
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(onScore.mock.calls.map(([r]) => r.roleId)).toEqual(["r2"]);
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("preparing while the questions are answered", () => {
    const toBudget = async (initial: Map<string, RoleScoreState>) => {
      render(<Harness initial={initial} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByText("Tools step");
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await screen.findByText(/^Budget:/);
    };
    const checksFor = (roleId: string) => api.checkChanges.mock.calls.filter(([input]) => (input as { roleId: string }).roleId === roleId);

    it("a role with no question is prepared as soon as the questions start, once", async () => {
      // r2 has nothing to ask, only its weak line.
      await toBudget(scores());
      await waitFor(() => expect(checksFor("r2")).toHaveLength(1));
      expect(checksFor("r1")).toHaveLength(0);
      expect(screen.getByText(/^Budget:/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Answer all" }));
      await approve();
      await userEvent.click(await screen.findByRole("button", { name: "Rescore" }));
      await screen.findByRole("heading", { name: /Your CV: 64 →/ });
      expect(checksFor("r2")).toHaveLength(1);
      expect(checksFor("r1")).toHaveLength(1);
    });

    it("a role is prepared when the person leaves its questions, with its answers, and not again at the end", async () => {
      const actions: CvAction[] = [];
      render(<Harness initial={new Map([["r1", ready(r1, 60)], ["r2", ready(r2, 70)]])} onAction={(a) => actions.push(a)} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByText("Tools step");
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await screen.findByText(/^Budget:/);
      expect(api.checkChanges).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Leave the first role" }));
      await waitFor(() => expect(checksFor("r1")).toHaveLength(1));
      // It is prepared while the next role's questions are still on screen, and stays off the CV until it is approved.
      expect(screen.getByText(/^Budget:/)).toBeInTheDocument();
      expect(appliedTo(actions, "r1")).toEqual([]);
      expect(api.placeAnswersOnCv).toHaveBeenCalledWith(expect.objectContaining({ roleId: "r1", questions: expect.arrayContaining(["What changed in r1?"]) }));
      expect(checksFor("r2")).toHaveLength(0);
      await userEvent.click(screen.getByRole("button", { name: "Talk and finish" }));
      await waitFor(() => expect(checksFor("r2")).toHaveLength(1));
      expect(checksFor("r1")).toHaveLength(1);
      await approve();
      await waitFor(() => expect(appliedTo(actions, "r1").length).toBeGreaterThan(0));
    });
  });

  it("the start lists each role as one row: title, company and period, and its score, with no checklist", () => {
    render(<Harness initial={scores()} />);
    expect(screen.getByText("About 5 minutes: your tools, then the 8 questions that will help most. At the end you see each role put in order, before anything goes into your CV.")).toBeInTheDocument();
    const first = screen.getByRole("group", { name: /^Role r1/ });
    expect(within(first).getByText(/^Acme · /)).toBeInTheDocument();
    expect(within(first).getByText("60")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: /^Role r2/ })).getByText("70")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Shape" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Worth adding" })).toBeNull();
    expect(screen.queryByText("Shape and Worth adding don't change your score. They show what a recruiter notices.")).toBeNull();
  });

  it("a role with eight lines still goes straight from Start to the tools, with nothing to merge first", async () => {
    const long = role("r1", { bullets: Array.from({ length: 8 }, (_, i) => ({ id: `r1b${i + 1}`, text: `Did task ${i + 1} for 5 clients.` })) });
    render(<Harness initial={new Map([["r1", ready(long, 60)], ["r2", ready(r2, 70, { questions: [], roleQuestions: [] })]])} start={{ ...emptyCv("en"), experience: [long, r2] }} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByText("Tools step")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Merge all and continue" })).toBeNull();
  });

  describe("every changed role is approved once", () => {
    const MERGED = "Cut costs by 10% in a year with weekly reports.";
    const WHY = "Merged the two lines: the reports were how the costs were cut.";
    const wholeChanges = [{ id: "w1", kind: "bullet", bulletId: "r1b2", text: MERGED }, { id: "w2", kind: "remove", bulletId: "r1b1" }];
    const checksFor = (roleId: string) => api.checkChanges.mock.calls.filter(([input]) => (input as { roleId: string }).roleId === roleId);
    /** Start, the tools, every question answered, and the approval screen. */
    const toReview = async (onAction?: (a: CvAction) => void, onScore?: (r: RoleResult) => void, extra?: string) => {
      render(<Harness initial={scores()} onAction={onAction} onScore={onScore} extra={extra} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
      await screen.findByRole("heading", { name: "Your roles, put in order" });
    };
    // r1's answers give a new line that the check holds back; every reworded line is kept.
    const holdNewLine = () => {
      api.placeAnswersOnCv.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { changes: [{ id: "answer1", kind: "new", text: "Helped the team." }] } : { changes: [] }));
      api.checkChanges.mockImplementation(({ roleId, changes }: { roleId: string; changes: { id: string; kind: string }[] }) => Promise.resolve({
        result: { ...result(roleId === "r1" ? r1 : r2, 85), fingerprint: `after-${roleId}` },
        kept: changes.filter((c) => c.kind !== "new").map((c) => c.id), held: changes.filter((c) => c.kind === "new"), asks: [], better: [],
      }));
    };

    it("nothing is on the CV until Looks good; then each approved role's lines and predicted score are in place", async () => {
      // r1 comes back as a whole role; r2 has nothing to put in order, so its reworded line is what is shown.
      api.orderRole.mockImplementation(({ roleId }: { roleId: string }) => Promise.resolve(roleId === "r1"
        ? { ok: true, changes: wholeChanges, why: WHY, leftOut: [], before: 60, result: { ...result(r1, 82), fingerprint: "whole-r1" } }
        : { ok: false, reason: "nothing" }));
      const actions: CvAction[] = [];
      const onScore = vi.fn();
      await toReview((a) => actions.push(a), onScore);
      expect(actions.some((a) => a.type === "applyRoleChanges")).toBe(false);
      expect(onScore).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
      // The step got the role with this round's prepared changes and the questions answered in it.
      expect(api.orderRole).toHaveBeenCalledWith({
        roleId: "r1", fingerprint: fingerprint(r1, "en"),
        changes: [{ id: "bullet:r1b1", kind: "bullet", bulletId: "r1b1", text: "Better r1b1." }, { id: "bullet:r1b2", kind: "bullet", bulletId: "r1b2", text: "Better r1b2." }],
        questions: expect.arrayContaining(["What changed in r1?", "Did anyone report to you in r1?"]),
      });
      // A role that came back whole is already checked and scored by the step.
      expect(checksFor("r1")).toHaveLength(0);
      const first = within(screen.getByRole("group", { name: "Role r1" }));
      expect(first.getByText(WHY)).toBeInTheDocument();
      expect(first.getByText("2 lines → 1 · no number lost")).toBeInTheDocument();
      expect(first.getByText("Score from 60 to 82")).toBeInTheDocument();
      const second = within(screen.getByRole("group", { name: "Role r2" }));
      expect(second.getByText("1 line reworded")).toBeInTheDocument();
      expect(second.getByText("Score from 70 to 85")).toBeInTheDocument();
      expect(screen.queryByText(LINE_BY_LINE)).toBeNull();
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1")).toEqual(wholeChanges);
      expect(appliedTo(actions, "r2")).toEqual([{ id: "bullet:r2b1", kind: "bullet", bulletId: "r2b1", text: "Better r2b1." }]);
      expect(onScore.mock.calls.map(([r]) => [r.roleId, r.fingerprint])).toEqual([["r1", "whole-r1"], ["r2", "after-r2"]]);
    });

    it("a role set aside keeps its lines and its score, and none of its held lines is asked about", async () => {
      holdNewLine();
      const actions: CvAction[] = [];
      const onScore = vi.fn();
      await toReview((a) => actions.push(a), onScore);
      await userEvent.click(within(screen.getByRole("group", { name: "Role r1" })).getByRole("button", { name: "Stay with the old one" }));
      await approve();
      // Straight to the end: the line held back for r1 is not asked about.
      await screen.findByRole("button", { name: "Keep editing" });
      expect(screen.queryByText("Helped the team.")).toBeNull();
      expect(appliedTo(actions, "r1")).toEqual([]);
      expect(onScore.mock.calls.map(([r]) => r.roleId)).toEqual(["r2"]);
      expect(appliedTo(actions, "r2").map((c) => c.id)).toEqual(["bullet:r2b1"]);
      // Its answers stay saved.
      expect(actions.some((a) => a.type === "setNote" && a.roleId === "r1")).toBe(true);
    });

    it("a role with five lines and nothing to ask is read as a whole and gets a card; a role with nothing to change gets none", async () => {
      const five = role("r1", { bullets: Array.from({ length: 5 }, (_, i) => ({ id: `r1b${i + 1}`, text: `Did task ${i + 1} for 5 clients.` })) });
      const strong = (r: Experience): RoleScoreState => ready(r, 80, { bullets: r.bullets.map((b) => grade(b.id, 90)), questions: [], roleQuestions: [] });
      const three = [
        { id: "w1", kind: "bullet", bulletId: "r1b1", text: "Did tasks 1, 2 and 3 for 5 clients." },
        { id: "w2", kind: "remove", bulletId: "r1b2" }, { id: "w3", kind: "remove", bulletId: "r1b3" },
      ];
      api.orderRole.mockResolvedValue({ ok: true, changes: three, why: "Merged three lines about the same clients.", leftOut: [], before: 80, result: { ...result(five, 80), fingerprint: "whole-r1" } });
      const actions: CvAction[] = [];
      render(<Harness initial={new Map([["r1", strong(five)], ["r2", strong(r2)]])} start={{ ...emptyCv("en"), experience: [five, r2] }} onAction={(a) => actions.push(a)} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await screen.findByRole("heading", { name: "Your roles, put in order" });
      const card = within(screen.getByRole("group", { name: "Role r1" }));
      expect(card.getByText("5 lines → 3 · no number lost")).toBeInTheDocument();
      expect(card.getByText("Score stays at 80")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Role r2" })).toBeNull();
      // No answer and no weak line: the step got the role as it is, once. r2 was not sent at all.
      expect(api.orderRole.mock.calls.map(([body]) => body)).toEqual([{ roleId: "r1", fingerprint: fingerprint(five, "en"), changes: [], questions: [] }]);
      expect(api.improveBullet).not.toHaveBeenCalled();
      expect(api.checkChanges).not.toHaveBeenCalled();
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1")).toEqual(three);
    });

    it("with nothing to change in any role, the path goes from the tools to the end with no approval screen", async () => {
      const strong = (r: Experience): RoleScoreState => ready(r, 80, { bullets: r.bullets.map((b) => grade(b.id, 90)), questions: [], roleQuestions: [] });
      render(<Harness initial={new Map([["r1", strong(r1)], ["r2", strong(r2)]])} />);
      await userEvent.click(screen.getByRole("button", { name: "Start" }));
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await screen.findByRole("button", { name: "Keep editing" });
      expect(api.orderRole).not.toHaveBeenCalled();
      expect(api.checkChanges).not.toHaveBeenCalled();
    });

    it("when the step fails for a role, its card says it is shown line by line, and its held line comes after the approval", async () => {
      holdNewLine();
      api.orderRole.mockImplementation(({ roleId }: { roleId: string }) => (roleId === "r1"
        ? Promise.reject(new ApiClientError(503, "ai_unavailable", "down")) : Promise.resolve({ ok: false, reason: "nothing" })));
      const actions: CvAction[] = [];
      await toReview((a) => actions.push(a));
      const card = within(screen.getByRole("group", { name: "Role r1" }));
      expect(card.getByText(LINE_BY_LINE)).toBeInTheDocument();
      expect(card.getByText("2 lines reworded")).toBeInTheDocument();
      expect(within(screen.getByRole("group", { name: "Role r2" })).queryByText(LINE_BY_LINE)).toBeNull();
      expect(api.reportFailure).toHaveBeenCalledWith("whole-role", "r1", expect.anything());
      expect(screen.queryByText("Helped the team.")).toBeNull();
      await approve();
      expect(await screen.findByText("Helped the team.")).toBeInTheDocument();
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(screen.queryByRole("button", { name: "Keep editing" })).toBeNull();
    });

    it("a role that moved on while the step ran (409) falls back to its line changes, and no failure is reported", async () => {
      api.orderRole.mockImplementation(({ roleId }: { roleId: string }) => (roleId === "r1"
        ? Promise.reject(new ApiClientError(409, "not_saved", "not saved")) : Promise.resolve({ ok: false, reason: "nothing" })));
      const actions: CvAction[] = [];
      await toReview((a) => actions.push(a));
      expect(within(screen.getByRole("group", { name: "Role r1" })).getByText("2 lines reworded")).toBeInTheDocument();
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(api.reportFailure).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("in a second round, a role approved before and not changed again has no card; a role set aside is prepared again", async () => {
      const actions: CvAction[] = [];
      await toReview((a) => actions.push(a), undefined, "Which teams did you work with in r1?");
      await userEvent.click(within(screen.getByRole("group", { name: "Role r2" })).getByRole("button", { name: "Stay with the old one" }));
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r1").map((c) => c.id)).toEqual(["bullet:r1b1", "bullet:r1b2"]);
      expect(appliedTo(actions, "r2")).toEqual([]);
      await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
      await userEvent.click(await screen.findByRole("button", { name: "1 more question" }));
      await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
      // r1's lines are already the better ones; r2 was set aside, so it is prepared again from the CV as it is.
      expect(await screen.findByRole("group", { name: "Role r2" })).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Role r1" })).toBeNull();
      expect(api.improveBullet.mock.calls.filter(([b]) => (b as { bulletId: string }).bulletId === "r2b1")).toHaveLength(2);
      await approve();
      await screen.findByRole("button", { name: "Keep editing" });
      expect(appliedTo(actions, "r2")).toEqual([{ id: "bullet:r2b1", kind: "bullet", bulletId: "r2b1", text: "Better r2b1." }]);
    });
  });

  describe("opened from an import", () => {
    it("shows the first step at once, with no start screen, when every role is scored", async () => {
      render(<Harness initial={scores()} autoStart />);
      expect(await screen.findByText("Tools step")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    });

    it("waits for the scores without a Start button or a number, then goes on by itself", async () => {
      render(<Harness initial={new Map([["r1", ready(r1, 60)], ["r2", { state: "scoring" }]])} autoStart />);
      expect(screen.getByRole("heading", { name: "Reading your CV…" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
      expect(screen.getByRole("button", { name: "Skip for now" })).toBeEnabled();
      await userEvent.click(screen.getByRole("button", { name: "Rescore" }));
      expect(await screen.findByText("Tools step")).toBeInTheDocument();
      expect(screen.queryByText(/Your CV:/)).toBeNull();
    });

    it("the end still shows the score before and after", async () => {
      render(<Harness initial={scores()} autoStart />);
      await screen.findByText("Tools step");
      await userEvent.click(await screen.findByRole("button", { name: "Tools done" }));
      await userEvent.click(await screen.findByRole("button", { name: "Answer all" }));
      await approve();
      await userEvent.click(await screen.findByRole("button", { name: "Rescore" }));
      // (60*3 + 70*2) / 5 = 64 before; (88*3 + 80*2) / 5 = 84.8 after.
      expect(await screen.findByRole("heading", { name: "Your CV: 64 → 85" })).toBeInTheDocument();
    });
  });

  it("Skip for now closes it", async () => {
    const onClose = vi.fn();
    render(<Harness initial={scores()} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("the CV's strength", () => {
  it("weights the latest role 3, the one before 2, the rest 1", () => {
    const weights = strengthWeights({ experience: [role("a"), role("b"), role("c")] });
    expect([...weights.values()]).toEqual([3, 2, 1]);
    expect(averageScore(new Map([["a", 90], ["b", 60], ["c", null]]), weights)).toBe(78);
    expect(averageScore(new Map([["a", null]]))).toBeNull();
  });
});
