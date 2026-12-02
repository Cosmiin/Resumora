import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, type CvContent } from "@resumora/shared";
import { EditablePage } from "./EditablePage.tsx";

const role = (ids: string[]) => ({
  id: "r1", company: "Emedi", title: "Business Analyst", location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [],
  bullets: ids.map((id) => ({ id, text: `Line ${id}` })),
});
const original: CvContent = { ...emptyCv("en"), experience: [role(["b1", "b2", "b3", "b4", "b5", "b6"])] };
const withLines = (ids: string[]): CvContent => ({ ...emptyCv("en"), experience: [role(ids)] });
const owner = { list: "experience", itemId: "r1" };

function page(cv: CvContent, over: Partial<React.ComponentProps<typeof EditablePage>> = {}) {
  const dispatch = vi.fn();
  render(<EditablePage cv={cv} dispatch={dispatch} opened={new Set()} onOpen={vi.fn()} tailored original={original} {...over} />);
  return dispatch;
}

describe("a role of a tailored CV shows at most four lines", () => {
  it("at four lines: no way to add a fifth, by the button or by Enter, and it says why", async () => {
    const dispatch = page(withLines(["b1", "b2", "b4", "b6"]));
    expect(screen.queryByRole("button", { name: "+ Add bullet" })).toBeNull();
    expect(screen.getByText("A role shows at most 4 lines. To add one, remove or merge a line first.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Bullet 2 of Business Analyst" }), "{Enter}");
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "splitBullet" }));
    // The person's own lines that are not shown are listed, and wait for room.
    expect(screen.getByText("Lines of yours left out here: 2")).toBeInTheDocument();
    expect(screen.getByText("Line b3")).toBeInTheDocument();
    for (const button of screen.getAllByRole("button", { name: "Use this line" })) expect(button).toBeDisabled();
  });

  it("below four lines: a line can be added, and one of the person's own put back as it was", async () => {
    const dispatch = page(withLines(["b1", "b2", "b4"]));
    expect(screen.getByRole("button", { name: "+ Add bullet" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Bullet 2 of Business Analyst" }), "{Enter}");
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "splitBullet" }));
    dispatch.mockClear();
    await userEvent.click(screen.getAllByRole("button", { name: "Use this line" })[0]!);
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([
      { type: "addBullet", owner, newId: "b3" },
      { type: "setBullet", owner, bulletId: "b3", text: "Line b3" },
    ]);
  });

  it("the Base CV has no such limit, and lists nothing as left out", () => {
    page(withLines(["b1", "b2", "b3", "b4", "b5"]), { tailored: false, original: undefined });
    expect(screen.getByRole("button", { name: "+ Add bullet" })).toBeInTheDocument();
    expect(screen.queryByText(/left out here/)).toBeNull();
  });
});
