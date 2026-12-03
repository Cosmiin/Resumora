import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Change, Experience } from "@resumora/shared";
import { setLanguage } from "../../i18n/language.ts";
import { OrderApprove, OrderSummary, orderLines } from "./RoleOrder.tsx";

const role: Experience = {
  id: "r1", company: "Nordlane Logistics", title: "Operations Analyst", location: "", startDate: "2022-01", endDate: "", current: true, description: "",
  bullets: [
    { id: "b1", text: "Trained 6 colleagues on the planning sheets." },
    { id: "b2", text: "Showed 6 colleagues how to update the planning sheets." },
    { id: "b3", text: "  " },
    { id: "b4", text: "Cut late deliveries from 9% to 4% in a year." },
  ],
  notes: [],
};
const MERGED = "Trained 6 colleagues to read and update the planning sheets.";
const changes: Change[] = [
  { id: "w1", kind: "bullet", bulletId: "b1", text: MERGED },
  { id: "w2", kind: "remove", bulletId: "b2" },
  { id: "w3", kind: "order", ids: ["b4", "b1"] },
];
const lines = orderLines(role, changes);
const WHY = "Merged the two lines about the planning sheets: they said the same thing twice.";

afterEach(() => setLanguage("en"));

describe("orderLines", () => {
  it("gives the role's lines as they are and as the change set leaves them, without the empty ones", () => {
    expect(lines.old).toEqual([
      "Trained 6 colleagues on the planning sheets.", "Showed 6 colleagues how to update the planning sheets.", "Cut late deliveries from 9% to 4% in a year.",
    ]);
    expect(lines.next).toEqual(["Cut late deliveries from 9% to 4% in a year.", MERGED]);
  });
});

describe("OrderSummary", () => {
  it("gives the explanation, the lines counted in code and what was left out", () => {
    render(<OrderSummary why={WHY} old={lines.old} next={lines.next} leftOut={["that they also read the sheets", "the room"]} />);
    expect(screen.getByText(WHY)).toBeInTheDocument();
    expect(screen.getByText("3 lines → 2 · no number lost")).toBeInTheDocument();
    expect(screen.getByText("Left out: that they also read the sheets; the room")).toBeInTheDocument();
  });

  it("does not say every number is kept when one is gone, and says nothing about details left out when there are none", () => {
    render(<OrderSummary why={WHY} old={["Cut late deliveries from 9% to 4%."]} next={["Cut late deliveries to 4%."]} leftOut={[]} />);
    expect(screen.getByText("1 line → 1")).toBeInTheDocument();
    expect(screen.queryByText(/no number lost/)).toBeNull();
    expect(screen.queryByText(/Left out/)).toBeNull();
  });

  it("says nothing about numbers for a role that has none", () => {
    render(<OrderSummary why={WHY} old={["Trained colleagues.", "Showed colleagues the sheets."]} next={["Trained colleagues on the sheets."]} leftOut={[]} />);
    expect(screen.getByText("2 lines → 1")).toBeInTheDocument();
  });

  it("with only line changes to show, is one sentence that says so", () => {
    const { container } = render(<OrderSummary why="" old={lines.old} next={lines.old} leftOut={[]} linesOnly />);
    expect(container.textContent).toBe("Your answers are in the lines below. I couldn't put the whole role in order this time, so it is shown line by line.");
  });

  it("counts in Romanian: 1 rând, 5 rânduri, 20 de rânduri", () => {
    setLanguage("ro");
    const many = (n: number) => Array.from({ length: n }, (_, i) => `Rândul ${"abcdefghijklmnopqrst"[i]} are 7 pași.`);
    const { rerender } = render(<OrderSummary why="x" old={many(1)} next={many(3)} leftOut={[]} />);
    expect(screen.getByText("1 rând → 3 · nicio cifră pierdută")).toBeInTheDocument();
    rerender(<OrderSummary why="x" old={many(5)} next={many(3)} leftOut={["anul"]} />);
    expect(screen.getByText("5 rânduri → 3 · nicio cifră pierdută")).toBeInTheDocument();
    expect(screen.getByText("Am lăsat deoparte: anul")).toBeInTheDocument();
    rerender(<OrderSummary why="x" old={many(20)} next={many(4)} leftOut={[]} />);
    expect(screen.getByText("20 de rânduri → 4 · nicio cifră pierdută")).toBeInTheDocument();
    rerender(<OrderSummary why="" old={many(2)} next={many(2)} leftOut={[]} linesOnly />);
    expect(screen.getByText("Răspunsurile tale sunt în rândurile de mai jos. De data aceasta nu am reușit să pun rolul întreg în ordine, așa că îl vezi rând cu rând.")).toBeInTheDocument();
  });
});

type ScreenProps = { score?: { before: number | null; after: number | null }; busy?: boolean; onKeep?(): void; onOld?(): void };
function Screen({ score = { before: 68, after: 85 }, busy = false, onKeep = () => {}, onOld = () => {} }: ScreenProps) {
  return (
    <OrderApprove name="Operations Analyst" meta="Nordlane Logistics · 2022 – Present" old={lines.old} next={lines.next} locale="en"
      summary={<OrderSummary why={WHY} old={lines.old} next={lines.next} leftOut={["the room"]} />}
      score={score} busy={busy} onKeep={onKeep} onOld={onOld} />
  );
}

describe("OrderApprove", () => {
  it("shows the whole new role once: the summary, the score before and after, the lines in order, the changed one in yellow", () => {
    render(<Screen />);
    expect(screen.getByText("What your answers changed")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Here is the role as it will read" })).toBeInTheDocument();
    expect(screen.getByText(WHY)).toBeInTheDocument();
    expect(screen.getByText("Operations Analyst")).toBeInTheDocument();
    expect(screen.getByText("Nordlane Logistics · 2022 – Present")).toBeInTheDocument();
    expect(screen.getByText("Score from 68 to 85")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cut late deliveries from 9% to 4% in a year.", MERGED]);
    expect(screen.getByText(MERGED)).toHaveClass("rr-new");
    expect(screen.getByText("Cut late deliveries from 9% to 4% in a year.")).not.toHaveClass("rr-new");
  });

  it("has two answers for the whole role and no button per line", async () => {
    const onKeep = vi.fn();
    const onOld = vi.fn();
    render(<Screen onKeep={onKeep} onOld={onOld} />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Keep the new role", "Stay with the old one", "See what it was before"]);
    await userEvent.click(screen.getByRole("button", { name: "Keep the new role" }));
    expect(onKeep).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Stay with the old one" }));
    expect(onOld).toHaveBeenCalledTimes(1);
  });

  it("while busy, neither answer can be pressed", () => {
    render(<Screen busy />);
    expect(screen.getByRole("button", { name: "Keep the new role" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stay with the old one" })).toBeDisabled();
  });

  it("See what it was before shows the old lines under the new role, and hides them again", async () => {
    render(<Screen />);
    expect(screen.queryByText("Showed 6 colleagues how to update the planning sheets.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "See what it was before" }));
    const was = screen.getByRole("region", { name: "How it was" });
    expect(within(was).getAllByRole("listitem").map((li) => li.textContent)).toEqual(lines.old);
    await userEvent.click(screen.getByRole("button", { name: "Hide what it was before" }));
    expect(screen.queryByRole("region", { name: "How it was" })).toBeNull();
  });

  it("says the score stays when it did not move, one number when there was none before, and nothing without a new one", () => {
    const { rerender } = render(<Screen score={{ before: 85, after: 85 }} />);
    expect(screen.getByText("Score stays at 85")).toBeInTheDocument();
    rerender(<Screen score={{ before: null, after: 85 }} />);
    expect(screen.getByText("Score 85")).toBeInTheDocument();
    rerender(<Screen score={{ before: 68, after: null }} />);
    expect(screen.queryByText(/Score/)).toBeNull();
  });

  it("reads in Romanian with no English left", async () => {
    setLanguage("ro");
    const { container } = render(
      <OrderApprove name="Analist operațiuni" meta="Nordlane · 2022 – Prezent" old={["Am instruit 6 colegi.", "Am arătat colegilor planificarea."]} next={["Am instruit 6 colegi să folosească planificarea."]} locale="ro"
        summary={<OrderSummary why="Am unit cele două rânduri despre planificare." old={["Am instruit 6 colegi.", "Am arătat colegilor planificarea."]} next={["Am instruit 6 colegi să folosească planificarea."]} leftOut={["sala"]} />}
        score={{ before: 68, after: 85 }} busy={false} onKeep={() => {}} onOld={() => {}} />,
    );
    expect(screen.getByText("Ce au schimbat răspunsurile tale")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Așa se va citi rolul" })).toBeInTheDocument();
    expect(screen.getByText("2 rânduri → 1 · nicio cifră pierdută")).toBeInTheDocument();
    expect(screen.getByText("Am lăsat deoparte: sala")).toBeInTheDocument();
    expect(screen.getByText("Scor de la 68 la 85")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Păstrez rolul nou" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rămân la cel vechi" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Vezi cum era înainte" }));
    expect(screen.getByRole("region", { name: "Cum era" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ascunde cum era înainte" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\b(lines?|Keep|Stay|Left out|Score|See|Hide|How it was|number)\b/);
  });
});
