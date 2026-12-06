import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ANALYSIS_POLICY, type Experience, type QuestionV2, type RoleResult, type WriteAnswer, type WriteRoleAnswer } from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { ApprovalStep } from "./ApprovalStep.tsx";
import { changedWords } from "./approval.ts";
import { cvReducer } from "../../edit/cvReducer.ts";
import { emptyCv } from "@resumora/shared";

const role: Experience = {
  id: "r1", company: "Logis", title: "Coordonator", location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: [
    { id: "b1", text: "Am gestionat stocurile în SAP." },
    { id: "b2", text: "Am coordonat livrările." },
    { id: "b3", text: "Am instruit colegii noi." },
  ],
};
const questions: QuestionV2[] = [{ id: "q1", lineId: "b2", reason: "", topic: "livrări", text: "Despre livrări: ce s-a schimbat?", gain: 25,
  parts: [{ criterion: "result", lineId: "b2", prompt: "Ce s-a schimbat?", options: ["cu 15% mai multe la timp"] }] }];
const sent: WriteAnswer[] = [
  { questionId: "q1", criterion: "result", lineId: "b2", text: "cu 15% mai multe la timp", kind: "option" },
  { questionId: "q1", criterion: "size", lineId: "b2", text: "", kind: "na" },
];
const B2 = "Am coordonat livrările; livrările la timp au crescut cu 15%.";
const draft = (over: Partial<WriteRoleAnswer> = {}): WriteRoleAnswer => ({
  lines: [
    { id: "b1", text: "Am gestionat stocurile în SAP.", usedAnswers: [] },
    { id: "b2", text: B2, before: "Am coordonat livrările.", usedAnswers: ["a1"] },
    { id: "b3", text: "Am instruit colegii noi.", usedAnswers: [] },
  ],
  flaggedUnclear: [], flaggedSupport: [], explanation: "Am adăugat rezultatul în rândul 2.", skipped: ["size"],
  scoreBefore: 60, scoreAfter: 85, drop: false, result: { roleId: "r1", policy: ANALYSIS_POLICY, fingerprint: "x", score: 85, bullets: [], questions: [], roleQuestions: [] } as unknown as RoleResult,
  ...over,
});

let onApprove: ReturnType<typeof vi.fn<(actions: CvAction[]) => void>>;
const show = (d: WriteRoleAnswer = draft()) =>
  render(<ApprovalStep role={role} draft={d} sent={sent} questions={questions} saving={false} onApprove={onApprove} />);
const approve = () => userEvent.click(screen.getByRole("button", { name: "Approve the whole role" }));
const changesOf = (actions: CvAction[]) => actions.find((a) => a.type === "applyRoleChanges") as Extract<CvAction, { type: "applyRoleChanges" }> | undefined;

beforeEach(() => {
  onApprove = vi.fn<(actions: CvAction[]) => void>();
});

describe("ApprovalStep", () => {
  it("shows the role as it will read on the CV: unchanged lines as they are, the changed line marked with what it was", async () => {
    show();
    expect(screen.getByText("This is how the role will read on your CV. The marked lines are the ones we changed.")).toBeInTheDocument();
    const same = screen.getByText("Am instruit colegii noi.").closest("li")!;
    expect(same).toHaveClass("is-same");
    expect(within(same).queryByRole("button")).not.toBeInTheDocument();
    const line = screen.getByRole("listitem", { name: "Line 2" });
    expect(within(line).getByText("Changed")).toBeInTheDocument();
    expect(within(line).getByText("Before: „Am coordonat livrările.”")).toBeInTheDocument();
    expect(within(line).getByRole("button", { name: "Keep the change" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(line).getByRole("button", { name: "Undo the change" }));
    expect(within(line).getByText("Change undone")).toBeInTheDocument();
    expect(within(line).getByRole("button", { name: "Undo the change" })).toHaveAttribute("aria-pressed", "true");
  });

  it("marks a line of a role that had none as new", () => {
    render(<ApprovalStep role={{ ...role, bullets: [] }} draft={draft({ lines: [{ id: "n1", text: "Am coordonat depozitul.", usedAnswers: ["a1"] }] })} sent={sent}
      questions={questions} saving={false} onApprove={onApprove} />);
    const line = screen.getByRole("listitem", { name: "Line 1" });
    expect(within(line).getByText("New line")).toBeInTheDocument();
    expect(within(line).queryByRole("button", { name: "Undo the change" })).not.toBeInTheDocument();
  });

  it("shows the old and new line with the change marked and the answer it came from, and saves the line, the answers and Doesn't apply", async () => {
    show();
    const line = screen.getByRole("listitem", { name: "Line 2" });
    expect(within(line).getByText("Before: „Am coordonat livrările.”")).toHaveClass("flow-old");
    expect(within(line).getByText(/livrările la timp au crescut cu 15%\./, { selector: "mark" })).toBeInTheDocument();
    expect(within(line).getByText("From your answer: „cu 15% mai multe la timp”")).toBeInTheDocument();
    await approve();
    const actions = onApprove.mock.calls[0]![0];
    expect(changesOf(actions)!.changes).toEqual([expect.objectContaining({ kind: "bullet", bulletId: "b2", text: B2 })]);
    expect(actions).toContainEqual(expect.objectContaining({ type: "setNote", roleId: "r1",
      note: expect.objectContaining({ question: "Despre livrări: ce s-a schimbat?", answer: "cu 15% mai multe la timp", bulletId: "b2", via: ["pick"] }) }));
    expect(actions).toContainEqual({ type: "setSkipped", roleId: "r1", skipped: ["size"] });
  });

  it("restores the old text with Revert, and saves an edited line", async () => {
    show();
    const line = screen.getByRole("listitem", { name: "Line 2" });
    await userEvent.click(within(line).getByRole("button", { name: "Undo the change" }));
    await approve();
    expect(changesOf(onApprove.mock.calls[0]![0])).toBeUndefined();
    await userEvent.click(within(line).getByRole("button", { name: "Edit" }));
    const box = within(line).getByRole("textbox", { name: "Edit line 2" });
    await userEvent.clear(box);
    await userEvent.type(box, "Am coordonat livrările zilnice.");
    await approve();
    expect(changesOf(onApprove.mock.calls[1]![0])!.changes).toEqual([expect.objectContaining({ bulletId: "b2", text: "Am coordonat livrările zilnice." })]);
  });

  it("waits for a pick on an unsupported line, and saves nothing before it", async () => {
    show(draft({ flaggedSupport: [{ id: "b2", old: "Am coordonat livrările.", new: B2, why: "„au crescut”" }] }));
    const button = screen.getByRole("button", { name: "Approve the whole role" });
    expect(button).toBeDisabled();
    const line = screen.getByRole("listitem", { name: "Line 2" });
    expect(within(line).getByText(/„au crescut”/)).toBeInTheDocument();
    await userEvent.click(within(line).getByRole("button", { name: "Keep the old line" }));
    expect(button).toBeEnabled();
    await approve();
    expect(changesOf(onApprove.mock.calls[0]![0])).toBeUndefined();
  });

  it("says why a line was kept and lets the person put the answer in by hand", async () => {
    show(draft({ lines: [...draft().lines.slice(0, 2), { id: "b3", text: "Am instruit colegii noi.", usedAnswers: [], kept: "l-am păstrat ca să nu pierd SAP" }] }));
    const line = screen.getByRole("listitem", { name: "Line 3" });
    expect(within(line).getByText("„l-am păstrat ca să nu pierd SAP”")).toBeInTheDocument();
    const box = within(line).getByRole("textbox", { name: "Edit line 3" });
    await userEvent.type(box, " în SAP");
    await approve();
    expect(changesOf(onApprove.mock.calls[0]![0])!.changes).toContainEqual(expect.objectContaining({ bulletId: "b3", text: "Am instruit colegii noi. în SAP" }));
  });

  it("shows the reason of an unclear line with It's fine, and asks for a pick when the score would drop", async () => {
    show(draft({ flaggedUnclear: [{ id: "b2", why: "Nu e clar ce a crescut." }], drop: true, scoreAfter: 55 }));
    expect(screen.getByText(/Nu e clar ce a crescut\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "It's fine" }));
    expect(screen.queryByText(/Nu e clar ce a crescut\./)).not.toBeInTheDocument();
    expect(screen.getByText("With these lines the score would go from 60 to 55.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve the whole role" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Keep the old role" }));
    await approve();
    expect(changesOf(onApprove.mock.calls[0]![0])).toBeUndefined();
  });

  it("adds new lines for a role that had none", async () => {
    const empty = { ...role, bullets: [] };
    render(<ApprovalStep role={empty} draft={draft({ lines: [{ id: "n1", text: "Am coordonat depozitul.", usedAnswers: ["a1"] }] })} sent={sent}
      questions={questions} saving={false} onApprove={onApprove} />);
    await approve();
    expect(changesOf(onApprove.mock.calls[0]![0])!.changes).toEqual([{ id: "n1", kind: "new", text: "Am coordonat depozitul." }]);
  });
});

describe("changedWords", () => {
  it("marks only the words that are new", () => {
    expect(changedWords("Am coordonat livrările.", "Am coordonat livrările zilnice.").filter((s) => s.added).map((s) => s.text)).toEqual(["livrările zilnice."]);
  });
});

describe("setSkipped", () => {
  it("keeps Doesn't apply on the role, and an empty list removes it", () => {
    const cv = { ...emptyCv("ro"), experience: [role] };
    const on = cvReducer(cv, { type: "setSkipped", roleId: "r1", skipped: ["size", "size"] });
    expect(on.experience[0]!.skipped).toEqual(["size"]);
    expect("skipped" in cvReducer(on, { type: "setSkipped", roleId: "r1", skipped: [] }).experience[0]!).toBe(false);
  });
});
