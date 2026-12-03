import { useReducer } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { applyChanges, emptyCv, fingerprint, type Change as PathChange, type CvContent, type Experience, type RoleResult } from "@resumora/shared";
import { ApiClientError } from "../../lib/api-error.ts";
import { cvReducer, type CvAction } from "../edit/cvReducer.ts";

const api = vi.hoisted(() => ({ reportFailure: vi.fn(), improveBullet: vi.fn(), brainDump: vi.fn(), roleFacts: vi.fn(), scoreRole: vi.fn(), createVoiceSession: vi.fn(), placeAnswersOnCv: vi.fn(), orderRole: vi.fn() }));
vi.mock("./enrich-api.ts", () => api);

import { RoleRun } from "./RoleRun.tsx";
import type { RoleScoreState } from "./useRoleScores.ts";

const role: Experience = {
  id: "r1", company: "Nordlane Logistics", title: "Operations Analyst", location: "", startDate: "2022-01", endDate: "", current: true, description: "",
  bullets: [
    { id: "b1", text: "Trained six colleagues to read and update the planning sheets." },
    { id: "b2", text: "Built the weekly delivery report." },
    { id: "b3", text: "Cut late deliveries from 9% to 4% in a year." },
  ],
  notes: [],
};
const cv: CvContent = { ...emptyCv(), experience: [role] };
const grade = (id: string, score: number) => ({
  id, score, contribution: "specific" as const, clarity: "specific" as const, specificity: "specific" as const,
  impact: score >= 80 ? ("specific" as const) : ("missing" as const), concise: "specific" as const,
  issue: score >= 80 ? ("none" as const) : ("impact" as const), tip: null, question: null,
});
const marks = { actions: "shown", tools: "applies", results: "shown", scale: "shown", leadership: "unknown", seniority: "na", people: "na", domain: "na" } as const;
const result: RoleResult = {
  roleId: "r1", policy: "score/7", fingerprint: fingerprint(role, "en"), score: 69, lines: 77,
  coverage: { score: 58, marks, shape: { amount: true, repeats: true, order: false } },
  bullets: [grade("b1", 70), grade("b2", 60), grade("b3", 100)], nextStep: null, thin: false,
  roleQuestions: [
    { id: "rq1", text: "Which tools did you use at Nordlane Logistics?", options: [], kind: "role", topic: "tools" },
    { id: "rq2", text: "Did anyone report to you in this role?", options: ["No", "1–5 people", "6–20", "20+"], kind: "role", topic: "leadership" },
  ],
  questions: [{ bulletId: "b1", text: "What changed after you trained them?", options: ["Fewer planning mistakes", "I no longer did it alone"], kind: "result" }],
};
const improved = (bulletId: string, text: string) => ({ proposal: { bulletId, text }, bulletBefore: 70, bulletAfter: 100, roleBefore: 69, roleAfter: 80, cached: false });
const NEW_B1 = "Trained six colleagues to run the planning sheets, halving weekly planning mistakes.";
const NEW_B2 = "Built the weekly delivery report 14 depot managers use to plan routes.";

type HarnessProps = {
  onAction?(a: CvAction): void; onClose?(): void; next?: { label: string; onNext(): void }; context?: string;
  initialRole?: Experience; roleResult?: RoleResult;
  /** The scores the editor would hold for the role as it is now. */
  scoresFor?(now: Experience): RoleScoreState | undefined;
  onScore?(r: RoleResult): void;
};
function Harness({ onAction, onClose = () => {}, next, context, initialRole = role, roleResult = result, scoresFor, onScore }: HarnessProps) {
  const [state, apply] = useReducer(cvReducer, { ...cv, experience: [initialRole] });
  const dispatch = (a: CvAction) => {
    onAction?.(a);
    apply(a);
  };
  const now = state.experience[0]!;
  const entry = scoresFor?.(now) ?? { state: "ready" as const, result: { ...roleResult, fingerprint: fingerprint(initialRole, "en") } };
  return (
    <>
      <p data-testid="page">{[now.description, ...now.bullets.map((b) => b.text)].join(" | ")}</p>
      <RoleRun target={{ roleId: "r1", mode: "improve" }} cv={state} dispatch={dispatch} scores={new Map([["r1", entry]])}
        waitForSave={() => Promise.resolve()} onClose={onClose} next={next} context={context} onScore={onScore} />
    </>
  );
}
const page = () => screen.getByTestId("page").textContent;
const answer = async (option: string) => {
  await userEvent.click(screen.getByRole("button", { name: option }));
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
};

beforeEach(() => {
  vi.resetAllMocks();
  api.roleFacts.mockResolvedValue({ facts: [], fromNotes: "x" });
  api.scoreRole.mockImplementation(() => Promise.reject(new Error("unavailable")));
  api.brainDump.mockResolvedValue({ proposals: [], roleBefore: null, roleAfterAll: null });
  api.placeAnswersOnCv.mockResolvedValue({ changes: [] });
  // The whole-role step finds nothing to do unless a test says otherwise: the screens before it stay as they were.
  api.orderRole.mockResolvedValue({ ok: false, reason: "nothing" });
  api.improveBullet.mockImplementation(({ bulletId }: { bulletId: string }) => Promise.resolve(bulletId === "b1" ? improved("b1", NEW_B1) : improved("b2", NEW_B2)));
});

describe("the start of a role", () => {
  it("says how much is coming, shows the score as one number, and offers to skip the role in the path", async () => {
    const onNext = vi.fn();
    render(<Harness context="Role 1 of 2" next={{ label: "Next role", onNext }} />);
    const dialog = screen.getByRole("dialog", { name: "Improve your Operations Analyst role" });
    expect(within(dialog).getByText("Role 1 of 2")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Operations Analyst" })).toBeInTheDocument();
    expect(within(dialog).getByText(/^Nordlane Logistics · /)).toBeInTheDocument();
    expect(within(dialog).getByText("3 short questions, about 2 minutes. Then I show you what they changed.")).toBeInTheDocument();
    expect(within(dialog).getByText("69")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Skip this role" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("does not ask the tools again when the path already has that answer, and never asks about the company", async () => {
    const told: Experience = { ...role, notes: [
      { id: "n1", question: "What does Nordlane Logistics do?", answer: "Parcel delivery for online shops.", via: ["pick"], askedAt: "2026-11-27T00:00:00Z", topic: "company" },
      { id: "n2", question: "Which tools did you use?", answer: "Excel, SAP", via: ["pick"], askedAt: "2026-11-27T00:00:00Z", topic: "tools" },
    ] };
    const asking: RoleResult = { ...result, fingerprint: fingerprint(told, "en"), roleQuestions: [
      { id: "rq1", text: "What is Nordlane Logistics's business?", options: [], kind: "role", topic: "company" },
      { id: "rq3", text: "What tools, software, or methods did you use?", options: ["Excel", "SAP"], kind: "role", topic: "tools" },
      { id: "rq2", text: "Did anyone report to you in this role?", options: ["No", "1–5 people", "6–20", "20+"], kind: "role", topic: "leadership" },
    ] };
    render(<Harness initialRole={told} roleResult={asking} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Did anyone report to you in this role?" })).toBeInTheDocument();
    await answer("1–5 people");
    expect(screen.getByRole("heading", { name: "What changed after you trained them?" })).toBeInTheDocument();
  });

  it("what the answers say that no line took is placed once, on the line it belongs to, and shown to approve", async () => {
    // The step that sees the whole role puts the tool on the report line, which no rewrite had changed.
    api.improveBullet.mockImplementation(({ bulletId }: { bulletId: string }) => Promise.resolve(bulletId === "b1" ? improved("b1", NEW_B1) : { needsDetail: true, nextQuestion: null }));
    api.placeAnswersOnCv.mockResolvedValue({ changes: [{ id: "answer1", kind: "bullet", bulletId: "b2", text: "Built the weekly delivery report in Excel." }] });
    render(<Harness roleResult={{ ...result, roleQuestions: [{ id: "rq3", text: "Which tools did you use here?", options: ["Excel", "SAP"], kind: "role", topic: "tools" }] }} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await answer("Excel");
    await answer("Fewer planning mistakes");
    expect(await screen.findByText("Built the weekly delivery report in Excel.")).toBeInTheDocument();
    expect(api.placeAnswersOnCv).toHaveBeenCalledTimes(1);
    const sent = api.placeAnswersOnCv.mock.calls[0]![0] as { roleId: string; questions: string[]; changes: { kind: string; bulletId?: string; text: string }[] };
    expect(sent.roleId).toBe("r1");
    expect(sent.questions).toEqual(["Which tools did you use here?", "What changed after you trained them?"]);
    // The rewrites already made go with the request, so a fact is not placed twice.
    expect(sent.changes).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "bullet", bulletId: "b1", text: NEW_B1 })]));
  });

  it("never asks what the company does or what the role was for, even when an older score kept those questions", async () => {
    render(<Harness roleResult={{ ...result, roleQuestions: [
      { id: "rq1", text: "What does Freelancing do?", options: [], kind: "role", topic: "company" },
      { id: "rq4", text: "What was this role for?", options: [], kind: "role", topic: "purpose" },
      result.roleQuestions[1]!,
    ] }} />);
    expect(screen.getByText("2 short questions, about a minute. Then I show you what they changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Did anyone report to you in this role?" })).toBeInTheDocument();
    expect(screen.queryByText("What does Freelancing do?")).toBeNull();
    await answer("No");
    expect(screen.getByRole("heading", { name: "What changed after you trained them?" })).toBeInTheDocument();
  });

  it("the placing step gets this run's answers only, not the ones the role already held", async () => {
    const told: Experience = { ...role, notes: [
      { id: "old1", question: "What does Nordlane Logistics do?", answer: "Parcel delivery for online shops.", via: ["pick"], askedAt: "2026-11-20T00:00:00Z", topic: "company" },
    ] };
    render(<Harness initialRole={told} roleResult={{ ...result, fingerprint: fingerprint(told, "en"), roleQuestions: [result.roleQuestions[1]!] }} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await answer("1–5 people");
    await answer("Fewer planning mistakes");
    await screen.findByRole("heading", { name: "Here is the role as it will read" });
    const sent = api.placeAnswersOnCv.mock.calls[0]![0] as { questions: string[] };
    expect(sent.questions).toEqual(["Did anyone report to you in this role?", "What changed after you trained them?"]);
  });

  it("an answer is saved with what it is about: the role topic, or the line", async () => {
    const actions: CvAction[] = [];
    render(<Harness onAction={(a) => actions.push(a)} roleResult={{ ...result, roleQuestions: [result.roleQuestions[1]!] }} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await answer("1–5 people");
    await answer("Fewer planning mistakes");
    const notes = actions.flatMap((a) => (a.type === "setNote" ? [a.note] : []));
    expect(notes[0]).toMatchObject({ question: "Did anyone report to you in this role?", topic: "leadership" });
    expect(notes[0]).not.toHaveProperty("bulletId");
    expect(notes[1]).toMatchObject({ question: "What changed after you trained them?", bulletId: "b1" });
    expect(notes[1]).not.toHaveProperty("topic");
  });

  it("names the company next to the role in the top bar while it asks", async () => {
    const { container } = render(<Harness context="Role 1 of 2" />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Which tools did you use at Nordlane Logistics?" })).toBeInTheDocument();
    expect(container.ownerDocument.querySelector(".fm-bar .fm-ctx")?.textContent).toBe("Role 1 of 2: Operations Analyst · Nordlane Logistics");
  });

  it("shows the role alone in the top bar when it has no company", async () => {
    const noCompany = { ...role, company: "  " };
    render(<Harness initialRole={noCompany} roleResult={{ ...result, fingerprint: fingerprint(noCompany, "en") }} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(document.querySelector(".fm-bar .fm-ctx")?.textContent).toBe("Operations Analyst");
  });

  it("asks for the questions when the stored score is not for this text, and waits for them", async () => {
    let give!: (r: RoleResult) => void;
    api.scoreRole.mockReturnValue(new Promise<RoleResult>((done) => { give = done; }));
    render(<Harness scoresFor={() => ({ state: "scoring" })} />);
    expect(screen.getByText("Loading your questions…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    await act(async () => give(result));
    expect(await screen.findByText("3 short questions, about 2 minutes. Then I show you what they changed.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
  });

  it("Understand the score opens the explanation; Esc closes it and leaves the run open", async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Understand the score" }));
    expect(screen.getByRole("heading", { name: "Operations Analyst: the score" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("heading", { name: "Operations Analyst: the score" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// Owner review: a role below 80 must never be a dead end ("No questions about this role right now").
describe("a role below 80 with no question left", () => {
  const answeredNotes = [
    { id: "n1", question: "Which tools did you use at Nordlane Logistics?", answer: "Parcel delivery", via: ["type" as const], askedAt: "2026-11-11T10:00:00.000Z" },
    { id: "n2", question: "Did anyone report to you in this role?", answer: "No", via: ["type" as const], askedAt: "2026-11-11T10:00:00.000Z" },
    { id: "n3", question: "What changed after you trained them?", answer: "Fewer planning mistakes", via: ["type" as const], askedAt: "2026-11-11T10:00:00.000Z" },
  ];
  const spentRole: Experience = { ...role, notes: answeredNotes };

  it("asks for new questions, and offers them", async () => {
    const fresh: RoleResult = { ...result, fingerprint: fingerprint(spentRole, "en"), roleQuestions: [],
      questions: [{ bulletId: "b2", text: "Who uses the weekly report?", options: ["Depot managers", "The planning team"], kind: "detail" }] };
    api.scoreRole.mockResolvedValue(fresh);
    render(<Harness initialRole={spentRole} />);
    expect(await screen.findByText("1 short question, about a minute. Then I show you what it changed.")).toBeInTheDocument();
    // Asked for more on purpose: the stored result had nothing left to ask.
    expect(api.scoreRole).toHaveBeenCalledWith("r1", fingerprint(spentRole, "en"), true, true);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Who uses the weekly report?" })).toBeInTheDocument();
  });

  it("with no new question either, asks about what the page lacks and the line's question again with the earlier answer, then rewrites the weak lines", async () => {
    render(<Harness initialRole={spentRole} />);
    // The page names no tool (the marks say so): the app asks for one itself, of the best line. Then the line's own question again.
    expect(await screen.findByText("2 short questions, about a minute. Then I show you what they changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Which tool or software did you use for this?" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByText(/Cut late deliveries from 9% to 4% in a year\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.getByRole("heading", { name: "What changed after you trained them?" })).toBeInTheDocument();
    const box = screen.getByRole("textbox");
    expect(box).toHaveValue("Fewer planning mistakes");
    await userEvent.type(box, ", from about ten a week to five");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(NEW_B1)).toBeInTheDocument();
    expect(screen.getByText(NEW_B2)).toBeInTheDocument();
    expect(api.improveBullet).toHaveBeenCalledTimes(2);
  });
});

describe("the run of questions", () => {
  it("asks one question per screen, saves each answer as a note, and changes nothing on the page", async () => {
    const actions: CvAction[] = [];
    render(<Harness onAction={(a) => actions.push(a)} />);
    const before = page();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByText("Question 1 of 3 · about the role")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Which tools did you use at Nordlane Logistics?" })).toBeInTheDocument();
    expect(screen.getByText("Why I ask: recruiters, and the software they use, search for tools by name.")).toBeInTheDocument();
    // No score while answering.
    expect(screen.queryByText("69")).toBeNull();
    await userEvent.type(screen.getByLabelText("Your answer"), "Excel and SAP");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(actions[0]).toMatchObject({ type: "setNote", roleId: "r1", note: { question: "Which tools did you use at Nordlane Logistics?", answer: "Excel and SAP" } });

    // A quick check: "No" is the first answer offered.
    expect(screen.getByText("Question 2 of 3 · about the role")).toBeInTheDocument();
    const options = within(screen.getByRole("group", { name: "Likely answers" })).getAllByRole("button");
    expect(options[0]).toHaveTextContent("No");
    await answer("No");
    expect(actions[1]).toMatchObject({ type: "setNote", note: { question: "Did anyone report to you in this role?", answer: "No", via: ["pick"] } });

    // A question about a line shows the line.
    expect(screen.getByText("Question 3 of 3 · about a line")).toBeInTheDocument();
    expect(screen.getByText(/“Trained six colleagues to read and update the planning sheets\.”/)).toBeInTheDocument();
    expect(api.improveBullet).not.toHaveBeenCalled();
    await answer("Fewer planning mistakes");
    expect(actions.every((a) => a.type === "setNote")).toBe(true);
    expect(page()).toBe(before);
    expect(await screen.findByRole("heading", { name: "Here is the role as it will read" })).toBeInTheDocument();
    expect(page()).toBe(before);
  });

  it("Back shows the earlier answer; sending it again updates the same note", async () => {
    const actions: CvAction[] = [];
    render(<Harness onAction={(a) => actions.push(a)} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.type(screen.getByLabelText("Your answer"), "Parcels");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Your answer")).toHaveValue("Parcels");
    await userEvent.type(screen.getByLabelText("Your answer"), " for shops");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    const notes = actions.filter((a) => a.type === "setNote");
    expect(notes).toHaveLength(2);
    expect(notes[1]!.note.id).toBe(notes[0]!.note.id);
    expect(notes[1]!.note.answer).toBe("Parcels for shops");
    expect(screen.getByText("Question 2 of 3 · about the role")).toBeInTheDocument();
  });

  it("with one role answer and one line answer, the line asked about and the weak line each get one rewrite", async () => {
    const lineFirst: RoleResult = { ...result, roleQuestions: [result.roleQuestions[0]!] };
    render(<Harness roleResult={lineFirst} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.type(screen.getByLabelText("Your answer"), "Parcels");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await answer("Fewer planning mistakes");
    await screen.findByRole("heading", { name: "Here is the role as it will read" });
    const calls = api.improveBullet.mock.calls.length;
    expect(calls).toBe(2);
  });

  it("leaving before the score comes back still hands it to the editor", async () => {
    let give!: (r: RoleResult) => void;
    const onScore = vi.fn();
    api.improveBullet.mockResolvedValue({ needsDetail: true, nextQuestion: null });
    render(<Harness onScore={onScore} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    api.scoreRole.mockReturnValue(new Promise<RoleResult>((done) => { give = done; }));
    await answer("No");
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    await userEvent.click(await screen.findByRole("button", { name: "Back to my CV" }));
    await act(async () => give({ ...result, score: 74 }));
    expect(onScore).toHaveBeenCalledWith(expect.objectContaining({ score: 74 }));
  });

  it("an answer too thin to use brings one follow-up straight after the question on screen", async () => {
    let give!: (a: unknown) => void;
    api.improveBullet.mockImplementation(({ bulletId }: { bulletId: string }) => (bulletId === "b1"
      ? new Promise((done) => { give = done; }) : Promise.resolve({ needsDetail: true, nextQuestion: null })));
    const extra: RoleResult = { ...result, questions: [...result.questions, { bulletId: "b2", text: "Who uses the report?", options: [], kind: "detail" }], roleQuestions: [] };
    render(<Harness roleResult={extra} />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await answer("Fewer planning mistakes");
    expect(screen.getByText("Question 2 of 2 · about a line")).toBeInTheDocument();
    await act(async () => give({ needsDetail: true, nextQuestion: { text: "How many mistakes a week before and after?", options: [] } }));
    expect(screen.getByText("Question 2 of 3 · about a line")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(screen.getByRole("heading", { name: "How many mistakes a week before and after?" })).toBeInTheDocument();
    expect(screen.getByText("We need a bit more detail to improve this one.")).toBeInTheDocument();
    expect(screen.getByText(/“Trained six colleagues/)).toBeInTheDocument();
  });

  it("a thin role opens with its box, then asks again for questions with that answer in view", async () => {
    const thin: Experience = { ...role, bullets: [role.bullets[0]!] };
    const thinResult: RoleResult = { ...result, thin: true, bullets: [grade("b1", 70)], roleQuestions: [], questions: [] };
    const print = fingerprint(thin, "en");
    api.scoreRole.mockResolvedValue({ ...thinResult, fingerprint: print, roleQuestions: [result.roleQuestions[0]!] });
    api.brainDump.mockResolvedValue({ proposals: [{ id: "new1", text: "Planned routes for 14 depots.", score: 80 }], roleBefore: 69, roleAfterAll: 75 });
    api.improveBullet.mockResolvedValue({ needsDetail: true, nextQuestion: null });
    render(<Harness initialRole={thin} roleResult={thinResult} />);
    expect(screen.getByText("1 short question, about a minute. Then I show you what it changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("heading", { name: "Tell us about your time as Operations Analyst at Nordlane Logistics" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox"), "I planned routes for 14 depots");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Which tools did you use at Nordlane Logistics?" })).toBeInTheDocument();
    expect(api.scoreRole).toHaveBeenCalledWith("r1", print, true);
    expect(screen.getByText("Question 2 of 2 · about the role")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    // The answers become a new bullet, held like every other change.
    expect(await screen.findByText("Planned routes for 14 depots.")).toBeInTheDocument();
    expect(api.brainDump).toHaveBeenCalledWith({ roleId: "r1", fingerprint: print, source: "answers" });
    expect(screen.getByRole("button", { name: "Leave it out" })).toBeInTheDocument();
  });
});

async function toApproval(props: HarnessProps = {}) {
  render(<Harness {...props} />);
  await userEvent.click(screen.getByRole("button", { name: "Start" }));
  await userEvent.type(screen.getByLabelText("Your answer"), "Excel and SAP");
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  await answer("No");
  await answer("Fewer planning mistakes");
  await screen.findByRole("heading", { name: "Here is the role as it will read" });
}

describe("approve once", () => {
  it("shows the role as it will read: the line asked about and the weak line not asked about, and no description", async () => {
    await toApproval();
    expect(screen.getByText("What your answers changed")).toBeInTheDocument();
    expect(screen.getByText(NEW_B1)).toHaveClass("rr-new");
    // b2 scores below 80 and had no question: it is rewritten with the answers in view. b3 reads clearly and is left alone.
    expect(screen.getByText(NEW_B2)).toHaveClass("rr-new");
    expect(api.improveBullet).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole("dialog")).getByText("Cut late deliveries from 9% to 4% in a year.")).not.toHaveClass("rr-new");
    expect(screen.getAllByRole("button", { name: "Keep mine" })).toHaveLength(2);
  });

  it("Looks good applies everything in yellow, then the score before and after", async () => {
    const actions: CvAction[] = [];
    const after: RoleResult = { ...result, score: 88, coverage: { ...result.coverage!, marks: { ...marks, tools: "shown" } } };
    await toApproval({
      onAction: (a) => actions.push(a),
      scoresFor: (now) => (now.bullets[0]!.text === role.bullets[0]!.text ? { state: "ready", result } : { state: "ready", result: { ...after, fingerprint: fingerprint(now, "en") } }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect(actions.filter((a) => a.type !== "setNote")).toEqual([
      { type: "replaceBullet", roleId: "r1", bulletId: "b1", text: NEW_B1 },
      { type: "replaceBullet", roleId: "r1", bulletId: "b2", text: NEW_B2 },
    ]);
    expect(page()).toBe(["", NEW_B1, NEW_B2, "Cut late deliveries from 9% to 4% in a year."].join(" | "));
    expect(await screen.findByRole("heading", { name: "Score from 69 to 88" })).toBeInTheDocument();
    expect(screen.getByText("This role now says what you did and what changed.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to my CV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Understand the score" })).toBeInTheDocument();
  });

  it("Keep mine leaves one piece as it was; Edit changes its wording; See what it was before shows the old text", async () => {
    const actions: CvAction[] = [];
    await toApproval({ onAction: (a) => actions.push(a) });
    await userEvent.click(screen.getByRole("button", { name: "See what it was before" }));
    expect(screen.getByText("Built the weekly delivery report.")).toBeInTheDocument();
    const items = within(screen.getByRole("dialog")).getAllByRole("listitem");
    await userEvent.click(within(items[0]!).getByRole("button", { name: "Keep mine" }));
    expect(within(items[0]!).getByText("Trained six colleagues to read and update the planning sheets.")).not.toHaveClass("rr-new");
    expect(within(items[0]!).getByRole("button", { name: "Use the new text" })).toBeInTheDocument();
    await userEvent.click(within(items[1]!).getByRole("button", { name: "Edit" }));
    const box = within(items[1]!).getByLabelText("Edit the new text");
    await userEvent.clear(box);
    await userEvent.type(box, "Built the weekly report 14 depot managers plan routes with.");
    await userEvent.click(within(items[1]!).getByRole("button", { name: "Save" }));
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect(actions.filter((a) => a.type !== "setNote")).toEqual([
      { type: "replaceBullet", roleId: "r1", bulletId: "b2", text: "Built the weekly report 14 depot managers plan routes with." },
    ]);
  });

  it("with every piece kept, nothing on the page changes and the answers still count: the score is asked for again", async () => {
    const actions: CvAction[] = [];
    const onScore = vi.fn();
    await toApproval({ onAction: (a) => actions.push(a), onScore });
    const before = page();
    api.scoreRole.mockResolvedValue({ ...result, score: 74 });
    for (const keep of screen.getAllByRole("button", { name: "Keep mine" })) await userEvent.click(keep);
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect(actions.every((a) => a.type === "setNote")).toBe(true);
    expect(page()).toBe(before);
    expect(await screen.findByRole("heading", { name: "Score from 69 to 74" })).toBeInTheDocument();
    expect(api.scoreRole).toHaveBeenLastCalledWith("r1", result.fingerprint, true);
    expect(onScore).toHaveBeenCalledWith(expect.objectContaining({ score: 74 }));
    expect(screen.getByText("Your answers are saved. They changed nothing on the page this time.")).toBeInTheDocument();
  });

  it("a role that has a description and got no answers is not given a reworded one", async () => {
    render(<Harness initialRole={{ ...role, description: "Nordlane delivers parcels." }} roleResult={{ ...result, roleQuestions: [], questions: [] }} />);
    // New questions are asked for first (none come back here). The page names no tool, so the app asks for one itself; it is skipped.
    expect(await screen.findByText("1 short question, about a minute. Then I show you what it changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("Nothing changed for this role. “Understand the score” shows what is still missing.")).toBeInTheDocument();
    expect(api.improveBullet).not.toHaveBeenCalled();
  });

  it("when nothing could be prepared, says so and offers to try again", async () => {
    api.improveBullet.mockImplementation(() => Promise.reject(new Error("down")));
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    await answer("Fewer planning mistakes");
    expect(await screen.findByRole("alert")).toHaveTextContent("I couldn't prepare the changes right now. Your answers are saved.");
    api.improveBullet.mockImplementation(({ bulletId }: { bulletId: string }) => Promise.resolve(improved(bulletId, bulletId === "b1" ? NEW_B1 : NEW_B2)));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(NEW_B1)).toBeInTheDocument();
  });
});

// Owner, 2 Dec 2026: after a role's questions one step reads the role as a whole, and the whole role is approved once.
const ORDERED = "Trained six colleagues to run the planning sheets and built the delivery report 14 depot managers plan routes with.";
const orderChanges: PathChange[] = [
  { id: "w1", kind: "bullet", bulletId: "b1", text: ORDERED },
  { id: "w2", kind: "remove", bulletId: "b2" },
  { id: "w3", kind: "order", ids: ["b3", "b1"] },
];
const WHY = "Merged the training and the report into one line: both are about the planning sheets.";
const predicted: RoleResult = {
  ...result, fingerprint: fingerprint(applyChanges(role, orderChanges), "en"), score: 88,
  bullets: [grade("b3", 100), grade("b1", 90)], roleQuestions: [], questions: [],
};
const orderAnswer = { ok: true as const, changes: orderChanges, why: WHY, leftOut: ["that the report came out weekly"], before: 69, result: predicted };
const SENTENCE = "Your answers are in the lines below. I couldn't put the whole role in order this time, so it is shown line by line.";

async function toOrder(props: HarnessProps = {}) {
  api.orderRole.mockResolvedValue(orderAnswer);
  await toApproval(props);
}

describe("the whole role, approved once", () => {
  it("after the last answer asks once for the whole role, with the prepared changes and this run's questions, and shows it with no button per line", async () => {
    await toOrder();
    expect(api.orderRole).toHaveBeenCalledTimes(1);
    expect(api.orderRole).toHaveBeenCalledWith({
      roleId: "r1", fingerprint: result.fingerprint,
      changes: [
        { id: "bullet:b1", kind: "bullet", bulletId: "b1", text: NEW_B1 },
        { id: "bullet:b2", kind: "bullet", bulletId: "b2", text: NEW_B2 },
      ],
      questions: ["Which tools did you use at Nordlane Logistics?", "Did anyone report to you in this role?", "What changed after you trained them?"],
    });
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("What your answers changed")).toBeInTheDocument();
    expect(dialog.getByText(WHY)).toBeInTheDocument();
    expect(dialog.getByText("3 lines → 2 · no number lost")).toBeInTheDocument();
    expect(dialog.getByText("Left out: that the report came out weekly")).toBeInTheDocument();
    expect(dialog.getByText("Score from 69 to 88")).toBeInTheDocument();
    expect(dialog.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cut late deliveries from 9% to 4% in a year.", ORDERED]);
    expect(dialog.getByText(ORDERED)).toHaveClass("rr-new");
    // The line changes prepared before the step are not shown: the step's lines replace them.
    expect(dialog.queryByText(NEW_B1)).toBeNull();
    expect(dialog.queryByRole("button", { name: "Keep mine" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Looks good" })).toBeNull();
  });

  it("Keep the new role puts exactly the step's lines on the CV, in order, and shows the predicted score at once with no score call", async () => {
    const actions: CvAction[] = [];
    const onScore = vi.fn();
    await toOrder({ onAction: (a) => actions.push(a), onScore });
    const before = page();
    expect(actions.every((a) => a.type === "setNote")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Keep the new role" }));
    expect(actions.filter((a) => a.type !== "setNote")).toEqual([{ type: "applyRoleChanges", roleId: "r1", changes: orderChanges }]);
    expect(page()).not.toBe(before);
    expect(page()).toBe(["", "Cut late deliveries from 9% to 4% in a year.", ORDERED].join(" | "));
    expect(screen.getByRole("heading", { name: "Score from 69 to 88" })).toBeInTheDocument();
    expect(screen.getByText("This role now says what you did and what changed.")).toBeInTheDocument();
    expect(onScore).toHaveBeenCalledTimes(1);
    expect(onScore).toHaveBeenCalledWith(predicted);
    expect(api.scoreRole).not.toHaveBeenCalled();
  });

  it("Stay with the old one changes no line, keeps the answers, never shows the new role's score, and more questions start from the role as it is", async () => {
    const actions: CvAction[] = [];
    const onScore = vi.fn();
    await toOrder({ onAction: (a) => actions.push(a), onScore });
    const before = page();
    // The score with the answers in view, for the unchanged text: it brings one more question about the report line.
    api.scoreRole.mockResolvedValue({ ...result, score: 71, roleQuestions: [], questions: [{ bulletId: "b2", text: "Who uses the weekly report?", options: [], kind: "detail" }] });
    await userEvent.click(screen.getByRole("button", { name: "Stay with the old one" }));
    expect(await screen.findByText("Your answers are saved. They changed nothing on the page this time.")).toBeInTheDocument();
    expect(actions).toHaveLength(3);
    expect(actions.every((a) => a.type === "setNote")).toBe(true);
    expect(page()).toBe(before);
    expect(screen.getByRole("heading", { name: "Score from 69 to 71" })).toBeInTheDocument();
    expect(screen.queryByText(/88/)).toBeNull();
    expect(onScore).not.toHaveBeenCalledWith(expect.objectContaining({ score: 88 }));
    await userEvent.click(screen.getByRole("button", { name: "A few more questions" }));
    expect(screen.getByRole("heading", { name: "Who uses the weekly report?" })).toBeInTheDocument();
    expect(screen.getByText(/“Built the weekly delivery report\.”/)).toBeInTheDocument();
  });

  it("See what it was before shows the role's old lines", async () => {
    await toOrder();
    await userEvent.click(screen.getByRole("button", { name: "See what it was before" }));
    const was = within(screen.getByRole("region", { name: "How it was" }));
    expect(was.getAllByRole("listitem").map((li) => li.textContent)).toEqual(role.bullets.map((b) => b.text));
  });

  it.each(["checks", "score"] as const)("when the step gives up (%s), the lines are approved one by one as before, with a sentence saying so", async (reason) => {
    api.orderRole.mockResolvedValue({ ok: false, reason });
    await toApproval();
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(screen.getByText(NEW_B1)).toHaveClass("rr-new");
    expect(screen.getAllByRole("button", { name: "Keep mine" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Keep the new role" })).toBeNull();
  });

  it("when the step fails, the same: the lines one by one, the sentence, and the failure recorded", async () => {
    const down = new Error("down");
    api.orderRole.mockRejectedValue(down);
    await toApproval();
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Keep mine" })).toHaveLength(2);
    expect(api.reportFailure).toHaveBeenCalledWith("whole-role", "r1", down);
  });

  it("when the step finds nothing to change, the lines are approved one by one with no sentence about it", async () => {
    await toApproval();
    expect(api.orderRole).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(SENTENCE)).toBeNull();
    expect(screen.getAllByRole("button", { name: "Keep mine" })).toHaveLength(2);
  });

  it("a role not saved yet when the step is asked (409) is tried once more after the save", async () => {
    api.orderRole.mockReset();
    api.orderRole.mockRejectedValueOnce(new ApiClientError(409, "not_saved", "Not saved yet.")).mockResolvedValueOnce(orderAnswer);
    await toApproval();
    expect(api.orderRole).toHaveBeenCalledTimes(2);
    expect(screen.getByText(ORDERED)).toBeInTheDocument();
    expect(api.reportFailure).not.toHaveBeenCalled();
  });

  // A role with more than four lines is put in order even when no answer changed a line.
  const long: Experience = { ...role, bullets: [...role.bullets, { id: "b4", text: "Kept the planning sheets up to date." }, { id: "b5", text: "Answered the depot managers' questions about the report." }] };
  const longResult: RoleResult = { ...result, bullets: ["b1", "b2", "b3", "b4", "b5"].map((id) => grade(id, 100)), roleQuestions: [], questions: [] };
  const longChanges: PathChange[] = [{ id: "w1", kind: "remove", bulletId: "b4" }, { id: "w2", kind: "remove", bulletId: "b5" }];
  async function skipTheOnlyQuestion(props: HarnessProps = {}) {
    render(<Harness initialRole={long} roleResult={longResult} {...props} />);
    // No stored question is left, so the app asks about what the page lacks (a tool); it is skipped.
    expect(await screen.findByText("1 short question, about a minute. Then I show you what it changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip" }));
  }

  it("a role with five lines and no answer is still read as a whole, and the screen does not speak of answers", async () => {
    const after: RoleResult = { ...longResult, fingerprint: fingerprint(applyChanges(long, longChanges), "en"), score: 72, bullets: ["b1", "b2", "b3"].map((id) => grade(id, 100)) };
    api.orderRole.mockResolvedValue({ ok: true, changes: longChanges, why: "Left out two lines that repeat the first.", leftOut: [], before: 69, result: after });
    await skipTheOnlyQuestion();
    expect(await screen.findByRole("heading", { name: "Here is the role as it will read" })).toBeInTheDocument();
    expect(api.orderRole).toHaveBeenCalledWith({ roleId: "r1", fingerprint: fingerprint(long, "en"), changes: [], questions: [] });
    expect(screen.getByText("Your role, put in order")).toBeInTheDocument();
    expect(screen.queryByText("What your answers changed")).toBeNull();
    expect(screen.getByText("5 lines → 3 · no number lost")).toBeInTheDocument();
    expect(api.improveBullet).not.toHaveBeenCalled();
  });

  it("with no prepared change and no new role from the step, the last screen comes as before", async () => {
    api.orderRole.mockResolvedValue({ ok: false, reason: "checks" });
    await skipTheOnlyQuestion();
    expect(await screen.findByText("Nothing changed for this role. “Understand the score” shows what is still missing.")).toBeInTheDocument();
    expect(api.orderRole).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(SENTENCE)).toBeNull();
  });

  it("a role with three lines, no repeat and no change is not sent to the step at all", async () => {
    api.improveBullet.mockResolvedValue({ needsDetail: true, nextQuestion: null });
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    for (let i = 0; i < 3; i++) await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("Nothing changed for this role. “Understand the score” shows what is still missing.")).toBeInTheDocument();
    expect(api.orderRole).not.toHaveBeenCalled();
  });
});

describe("role done", () => {
  it("in the path: Next role moves on, Finish for now closes, and the role's facts are refreshed from the answers", async () => {
    const onNext = vi.fn();
    const onClose = vi.fn();
    await toApproval({ next: { label: "Next role", onNext }, onClose });
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect(screen.getByRole("button", { name: "Finish for now" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next role" }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(api.roleFacts).toHaveBeenCalledWith("r1"));
  });

  it("offers A few more questions when some remain, and starts another run with them", async () => {
    const many: RoleResult = { ...result, roleQuestions: [], questions: ["b1", "b2", "b3"].flatMap((b, i) => [
      { bulletId: b, text: `Question ${i * 2 + 1}?`, options: [], kind: "detail" as const },
    ]).concat([4, 5, 6, 7].map((n) => ({ bulletId: "b3", text: `Extra ${n}?`, options: [], kind: "detail" as const }))) };
    api.improveBullet.mockResolvedValue({ needsDetail: true, nextQuestion: null });
    render(<Harness roleResult={many} />);
    expect(screen.getByText("6 short questions, about 3 minutes. Then I show you what they changed.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    for (let i = 0; i < 6; i++) await userEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(await screen.findByText("Nothing changed for this role. “Understand the score” shows what is still missing.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "A few more questions" }));
    expect(screen.getByText("Question 1 of 1 · about a line")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Extra 7?" })).toBeInTheDocument();
  });
});
