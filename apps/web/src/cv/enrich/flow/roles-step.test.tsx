import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, type CvContent, type Experience, type ShapeProposal } from "@resumora/shared";
import type { CvAction } from "../../edit/cvReducer.ts";
import { RolesStep } from "./RolesStep.tsx";
import { FlowCounter } from "./FlowCounter.tsx";

const role = (id: string, texts: string[], over: Partial<Experience> = {}): Experience => ({
  id, company: "Logis", title: `Coordonator ${id}`, location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: texts.map((text, i) => ({ id: `${id}b${i + 1}`, text })), ...over,
});
const cv: CvContent = {
  ...emptyCv("ro"),
  experience: [role("r1", ["Am coordonat livrările.", "Am coordonat livrările zilnice."]), role("r2", ["Am predat cursuri."], { endDate: "" })],
};
const merge: ShapeProposal = { id: "p1", kind: "merge", lines: ["r1b1", "r1b2"], newLines: ["Am coordonat livrările zilnice."], reason: "Aceeași muncă." };

let onContinue: ReturnType<typeof vi.fn<(accepted: Record<string, ShapeProposal[]>) => void>>;
let dispatch: ReturnType<typeof vi.fn<(action: CvAction) => void>>;
const show = (proposals: Record<string, ShapeProposal[] | null>, content: CvContent = cv) =>
  render(<RolesStep cv={content} roleIds={["r1", "r2"]} proposals={proposals} dispatch={dispatch} onContinue={onContinue} />);

beforeEach(() => {
  onContinue = vi.fn<(accepted: Record<string, ShapeProposal[]>) => void>();
  dispatch = vi.fn<(action: CvAction) => void>();
});

describe("RolesStep", () => {
  it("waits while proposals are on their way", () => {
    show({ r1: null, r2: [] });
    expect(screen.getByText("We're reading your roles…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("leaves every proposal as it is by default, and says what keeping lines apart means for the score", async () => {
    show({ r1: [merge], r2: [] });
    const card = screen.getByRole("group", { name: "Coordonator r1, Logis" });
    expect(within(card).getByText("Am coordonat livrările zilnice.", { selector: ".flow-new" })).toBeInTheDocument();
    expect(within(card).getByText("Aceeași muncă.")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Leave as is" })).toHaveAttribute("aria-pressed", "true");
    expect(within(card).getByText(/^Kept apart: the score doesn't drop/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledWith({});
  });

  it("sends an accepted merge on Continue", async () => {
    show({ r1: [merge], r2: [] });
    await userEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(screen.getByRole("button", { name: "Merge" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Leave as is" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/^Kept apart/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledWith({ r1: [merge] });
  });

  it("says there is nothing to fix when no role has a proposal", async () => {
    show({ r1: [], r2: [] }, { ...cv, experience: cv.experience.map((r) => ({ ...r, endDate: "2023-12" })) });
    expect(screen.getByRole("heading", { name: "We found 2 roles; nothing to fix" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledWith({});
  });

  it("asks whether the person still works in a role with no end date, and saves the answer", async () => {
    show({ r1: [], r2: [] });
    const card = screen.getByRole("group", { name: "Coordonator r2, Logis" });
    expect(within(card).getByText("Do you still work here?")).toBeInTheDocument();
    // no proposals at all: the screen says so, and still asks about the open role
    expect(screen.getByRole("heading", { name: "We found 2 roles; nothing to fix" })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Yes" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "setCurrent", list: "experience", itemId: "r2", current: true });
    await userEvent.click(within(card).getByRole("button", { name: "No" }));
    const month = within(card).getByLabelText("Until when?");
    fireEvent.change(month, { target: { value: "2024-05" } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: "setItemField", list: "experience", itemId: "r2", field: "endDate", value: "2024-05" });
  });
});

describe("FlowCounter", () => {
  it("marks the current step and shows the role line inside Improve", () => {
    render(<FlowCounter counter={{ step: "improve", index: 3, total: 3, phase: "questions" }} />);
    expect(screen.getByText("Improve")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Role 3 of 3 · questions")).toBeInTheDocument();
  });
});
