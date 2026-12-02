import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, type CvContent, type Experience, type Note } from "@resumora/shared";

const api = vi.hoisted(() => ({ suggestTools: vi.fn() }));
vi.mock("./enrich-api.ts", () => api);

import { ToolsStep } from "./ToolsStep.tsx";

const role = (id: string, over: Partial<Experience> = {}): Experience => ({
  id, company: "Acme", title: `Role ${id}`, location: "", startDate: "2020-01", endDate: "2021-01", current: false,
  description: "", bullets: [], notes: [], ...over,
});
type Saved = { roleId: string; note: Note }[];

describe("ToolsStep", () => {
  const cv: CvContent = { ...emptyCv("en"), experience: [
    role("a", { title: "Analyst", bullets: [{ id: "b1", text: "Built reports in Excel." }] }),
    role("b", { title: "Planner", bullets: [{ id: "b2", text: "Planned the weekly routes." }] }),
    role("c", { title: "Clerk", bullets: [{ id: "b3", text: "Filed the invoices." }] }),
    role("d", { title: "Volunteer" }),
  ] };

  beforeEach(() => {
    vi.resetAllMocks();
    api.suggestTools.mockResolvedValue({ roles: [
      { roleId: "a", tools: ["Excel", "SAP"] },
      { roleId: "b", tools: ["SAP"] },
      { roleId: "c", tools: [] },
      { roleId: "d", tools: ["Canva"] },
    ] });
  });

  /** A role's card on the one screen. */
  const card = (title: string) => within(screen.getByRole("group", { name: title }));
  const tool = (title: string, name: string) => card(title).queryByRole("button", { name });
  const ticked = (title: string, name: string) => expect(tool(title, name)).toHaveAttribute("aria-pressed", "true");
  const unticked = (title: string, name: string) => expect(tool(title, name)).toHaveAttribute("aria-pressed", "false");
  const press = (title: string, name: string) => userEvent.click(card(title).getByRole("button", { name }));
  const add = async (title: string, name: string) => {
    await press(title, "Add a tool");
    await userEvent.type(card(title).getByRole("textbox", { name: "Tool name" }), `${name}{Enter}`);
  };
  const done = () => userEvent.click(screen.getByRole("button", { name: "Continue" }));
  /** The screen, once the suggestions are in. */
  const open = async (content = cv, onDone = vi.fn()) => {
    render(<ToolsStep cv={content} onDone={onDone} />);
    await screen.findAllByRole("button", { name: "Excel" });
    return onDone;
  };

  it("shows every role with a line on one screen, ticks a tool the role already names, and saves only the roles that changed", async () => {
    const onDone = await open();
    expect(screen.getByText("Step 3 of 4")).toBeInTheDocument();
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-labelledby"))).toHaveLength(3);
    ticked("Analyst", "Excel");
    unticked("Analyst", "SAP");
    unticked("Planner", "SAP");
    await press("Planner", "SAP");
    await done();
    const saved: Saved = onDone.mock.calls[0]![0];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ roleId: "b", note: { question: "Which tools did you use?", answer: "SAP", via: ["pick"], topic: "tools" } });
  });

  it("a role with no written line is not shown and gets no note", async () => {
    const onDone = await open();
    expect(screen.queryByRole("group", { name: "Volunteer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Canva" })).toBeNull();
    await done();
    expect(onDone).toHaveBeenCalledWith([]);
  });

  it("unticking a tool the role names saves the rest", async () => {
    const onDone = await open();
    await press("Analyst", "SAP");
    await press("Analyst", "Excel");
    await done();
    const saved: Saved = onDone.mock.calls[0]![0];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ roleId: "a", note: { answer: "SAP" } });
  });

  it("a tool ticked on one role is offered on the roles just before and after it, not further", async () => {
    await open();
    // Excel is ticked on Analyst only: offered on Planner, the next card, and not on Clerk, two cards away.
    unticked("Planner", "Excel");
    expect(tool("Clerk", "Excel")).toBeNull();
    await add("Planner", "Jira");
    ticked("Planner", "Jira");
    unticked("Analyst", "Jira");
    unticked("Clerk", "Jira");
  });

  it("a tool the role names is offered past the first eight suggestions, and stays in the saved answer", async () => {
    const many = ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8"];
    api.suggestTools.mockResolvedValue({ roles: [
      { roleId: "a", tools: many }, { roleId: "b", tools: many }, { roleId: "c", tools: ["Excel"] },
    ] });
    const named: CvContent = { ...cv, experience: [cv.experience[0]!, cv.experience[1]!, role("c", { title: "Clerk", bullets: [{ id: "x", text: "Kept stock in Excel." }] })] };
    // Analyst's own line names Excel, though no suggestion for Analyst does.
    const onDone = await open(named);
    ticked("Analyst", "Excel");
    ticked("Clerk", "Excel");
    await press("Clerk", "Add a tool");
    await userEvent.type(card("Clerk").getByRole("textbox", { name: "Tool name" }), "SAP");
    await press("Clerk", "Add");
    ticked("Clerk", "SAP");
    await done();
    expect((onDone.mock.calls[0]![0] as Saved).find((s) => s.roleId === "c")!.note.answer).toBe("Excel, SAP");
  });

  it("a tool added on a role stays offered there when unticked, and the field is ready for another", async () => {
    await open();
    await add("Clerk", "Jira");
    expect(card("Clerk").getByRole("textbox", { name: "Tool name" })).toHaveValue("");
    await press("Clerk", "Jira");
    unticked("Clerk", "Jira");
  });

  it("Continue saves once, even when clicked twice", async () => {
    const onDone = await open();
    const button = screen.getByRole("button", { name: "Continue" });
    await userEvent.click(button);
    await userEvent.click(button);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
  });

  it("waits for the suggestions before the tools can be answered", async () => {
    api.suggestTools.mockReturnValue(new Promise(() => {}));
    render(<ToolsStep cv={cv} onDone={vi.fn()} />);
    expect(screen.getByText("Finding the usual tools for your roles…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("uses the tools prepared while the import was on screen, and asks again only if that failed", async () => {
    const prepared = Promise.resolve({ roles: [{ roleId: "a", tools: ["Tableau"] }, { roleId: "b", tools: [] }, { roleId: "c", tools: [] }] });
    const { unmount } = render(<ToolsStep cv={cv} prepared={prepared} onDone={vi.fn()} />);
    await screen.findByRole("button", { name: "Tableau" });
    expect(api.suggestTools).not.toHaveBeenCalled();
    unmount();
    const failed = Promise.reject(new Error("used in the meantime"));
    failed.catch(() => undefined);
    render(<ToolsStep cv={cv} prepared={failed} onDone={vi.fn()} />);
    await screen.findAllByRole("button", { name: "Excel" });
    expect(api.suggestTools).toHaveBeenCalledTimes(1);
  });

  it("still works when the AI is unavailable", async () => {
    api.suggestTools.mockRejectedValue(new Error("down"));
    const onDone = vi.fn();
    render(<ToolsStep cv={cv} onDone={onDone} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    await done();
    expect(onDone).toHaveBeenCalledWith([]);
  });
});
