import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Experience, QuestionV2, WriteAnswer } from "@resumora/shared";
import { QuestionsStep } from "./QuestionsStep.tsx";
import { AnalysisWait } from "./AnalysisWait.tsx";

vi.mock("../useVoice.ts", () => ({
  useVoice: () => ({ state: "idle", supported: false, onFinal: () => undefined, start: vi.fn(), stop: vi.fn(), partial: "", error: null, seconds: 0 }),
}));

const role: Experience = {
  id: "r1", company: "Logis", title: "Coordonator", location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: [{ id: "b1", text: "Am coordonat livrările." }, { id: "b2", text: "Am gestionat stocurile." }],
};
const questions: QuestionV2[] = [
  { id: "q1", lineId: "b1", reason: "", topic: "livrări", text: "About the deliveries: what changed, and how many a day?", gain: 40, parts: [
    { criterion: "result", lineId: "b1", prompt: "What changed?", options: ["10% faster"] },
    { criterion: "size", lineId: "b1", prompt: "How many a day?", options: ["up to 50 a day"] },
  ] },
  { id: "q2", lineId: "b2", reason: "", topic: "stocuri", text: "About the stock: in which program?", gain: 15, parts: [
    { criterion: "tools", lineId: "b2", prompt: "In which program?", options: ["SAP"] },
  ] },
];

let onSend: ReturnType<typeof vi.fn<(answers: WriteAnswer[]) => void>>;
let onSkipAll: ReturnType<typeof vi.fn<() => void>>;
const show = (over: { failed?: boolean } = {}) =>
  render(<QuestionsStep role={role} questions={questions} locale="en" sending={false} failed={over.failed ?? false} onSend={onSend} onSkipAll={onSkipAll} />);

beforeEach(() => {
  onSend = vi.fn<(answers: WriteAnswer[]) => void>();
  onSkipAll = vi.fn<() => void>();
});

describe("QuestionsStep", () => {
  it("shows each question with what it can add, and keeps Send off until one part is answered", async () => {
    show();
    expect(screen.getByRole("heading", { name: "About the deliveries: what changed, and how many a day?" })).toBeInTheDocument();
    expect(screen.getByText("up to +40 points")).toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Write the role" });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "10% faster" }));
    expect(send).toBeEnabled();
    expect(screen.getByText("✓ Noted")).toBeInTheDocument();
  });

  it("shows a composed question one part at a time: the next part appears once the one before is answered or skipped", async () => {
    show();
    const first = screen.getByRole("region", { name: "About the deliveries: what changed, and how many a day?" });
    expect(within(first).getByText("What changed?")).toBeInTheDocument();
    expect(within(first).queryByText("How many a day?")).not.toBeInTheDocument();
    await userEvent.click(within(first).getByRole("button", { name: "10% faster" }));
    expect(within(first).getByText("How many a day?")).toBeInTheDocument();
    // Taking the first answer back keeps the second part on screen.
    await userEvent.click(within(first).getByRole("button", { name: "10% faster" }));
    expect(within(first).getByText("How many a day?")).toBeInTheDocument();
  });

  it("shows the next part also after Skip on the one before", async () => {
    show();
    const first = screen.getByRole("region", { name: "About the deliveries: what changed, and how many a day?" });
    await userEvent.click(within(first).getByRole("button", { name: "Skip" }));
    expect(within(first).getByText("How many a day?")).toBeInTheDocument();
  });

  it("offers Doesn't apply only on tools and size parts", async () => {
    show();
    const first = screen.getByRole("region", { name: "About the deliveries: what changed, and how many a day?" });
    expect(within(first).queryByRole("button", { name: "Doesn't apply" })).not.toBeInTheDocument();
    await userEvent.click(within(first).getByRole("button", { name: "Skip" }));
    expect(within(first).getAllByRole("button", { name: "Doesn't apply" })).toHaveLength(1);
    const second = screen.getByRole("region", { name: "About the stock: in which program?" });
    expect(within(second).getByRole("button", { name: "Doesn't apply" })).toBeInTheDocument();
  });

  it("sends a picked option, a skipped part as skip, an untouched part as skip, and Doesn't apply as na", async () => {
    show();
    const first = screen.getByRole("region", { name: "About the deliveries: what changed, and how many a day?" });
    await userEvent.click(within(first).getByRole("button", { name: "10% faster" }));
    await userEvent.click(within(first).getAllByRole("button", { name: "Skip" })[1]!);
    const second = screen.getByRole("region", { name: "About the stock: in which program?" });
    await userEvent.click(within(second).getByRole("button", { name: "Doesn't apply" }));
    await userEvent.click(screen.getByRole("button", { name: "Write the role" }));
    expect(onSend).toHaveBeenCalledWith([
      { questionId: "q1", criterion: "result", lineId: "b1", text: "10% faster", kind: "option" },
      { questionId: "q1", criterion: "size", lineId: "b1", text: "", kind: "skip" },
      { questionId: "q2", criterion: "tools", lineId: "b2", text: "", kind: "na" },
    ]);
  });

  it("sends typed words as free text, and Skip all leaves the role as it is", async () => {
    show();
    await userEvent.type(screen.getByRole("textbox", { name: "In which program?" }), "Excel and SAP");
    await userEvent.click(screen.getByRole("button", { name: "Write the role" }));
    expect(onSend.mock.calls[0]![0].at(-1)).toEqual({ questionId: "q2", criterion: "tools", lineId: "b2", text: "Excel and SAP", kind: "free" });
    await userEvent.click(screen.getByRole("button", { name: "Skip all" }));
    expect(onSkipAll).toHaveBeenCalled();
  });

  it("says when writing failed", () => {
    show({ failed: true });
    expect(screen.getByRole("alert")).toHaveTextContent("We couldn't write the role. Try again.");
  });
});

describe("AnalysisWait", () => {
  it("ticks each role as its analysis lands", () => {
    render(<AnalysisWait roles={[role, { ...role, id: "r2", title: "Profesor" }]} busy={false}
      analyses={{ r1: { state: "ready", result: {} as never }, r2: { state: "loading" } }} />);
    expect(screen.getByText(/Coordonator · Logis/).closest("li")).toHaveClass("is-ready");
    expect(screen.getByText(/Profesor · Logis/).closest("li")).toHaveClass("is-loading");
  });
});
