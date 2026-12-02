import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, type CvContent, type Grade, type RoleResult } from "@resumora/shared";
import { setLanguage } from "../../i18n/language.ts";
import { Learned } from "./Learned.tsx";

type Grades = [Grade, Grade, Grade, Grade, Grade];
const line = (id: string, score: number, [contribution, clarity, specificity, impact, concise]: Grades) =>
  ({ id, score, contribution, clarity, specificity, impact, concise, issue: "none" as const, tip: null, question: null });
const result = (roleId: string, score: number, bullets: ReturnType<typeof line>[]): RoleResult =>
  ({ roleId, policy: "score/12", fingerprint: "f", score, bullets, nextStep: null, questions: [], roleQuestions: [], thin: false });
const role = (id: string, title: string, lines: [string, string][]) => ({ id, company: "Acme", title, location: "", startDate: "2022-01", endDate: "", current: true,
  description: "", notes: [], bullets: lines.map(([bulletId, text]) => ({ id: bulletId, text })) });
const cv: CvContent = { ...emptyCv("en"), experience: [
  role("r1", "Accountant", [["a", "Post about 180 supplier invoices a month in SAGA"], ["b", "Helped with the monthly close"], ["n", "Cut the monthly close from 6 days to 4 by checking documents weekly"]]),
  role("r2", "Assistant", [["c", "Checked invoices against orders"]]),
] };
const before = [
  result("r1", 55, [line("a", 60, ["specific", "specific", "partial", "missing", "specific"]), line("b", 30, ["partial", "partial", "missing", "missing", "specific"])]),
  result("r2", 70, [line("c", 70, ["specific", "specific", "partial", "partial", "specific"])]),
];
const after = [
  result("r1", 80, [line("a", 80, ["specific", "specific", "specific", "missing", "specific"]), line("b", 30, ["partial", "partial", "missing", "missing", "specific"]),
    line("n", 100, ["specific", "specific", "specific", "specific", "specific"])]),
  result("r2", 64, [line("c", 60, ["specific", "partial", "partial", "partial", "specific"])]),
];
const rolesBefore = new Map<string, number | null>([["r1", 55], ["r2", 70]]);
const rolesNow = new Map<string, number | null>([["r1", 80], ["r2", 64]]);
const show = (over: Partial<Parameters<typeof Learned>[0]> = {}) => render(<Learned cv={cv} before={before} after={after} rolesBefore={rolesBefore} rolesNow={rolesNow} {...over} />);

describe("what the person learns after an enrichment round", () => {
  it("says in two lines what the number is made of", () => {
    setLanguage("en");
    show();
    const made = within(screen.getByRole("region", { name: "What the number is made of" }));
    expect(made.getByText(/average of your roles' scores/)).toBeInTheDocument();
    expect(made.getByText(/60% its lines/)).toBeInTheDocument();
  });

  it("shows each of the five checks before and after, from the grades the lines got", () => {
    setLanguage("en");
    show();
    const rows = within(screen.getByRole("list", { name: "Your lines, check by check" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toEqual(["What you did 83% → 88%", "Clear 83% → 75%", "Specific 33% → 63%", "Result 17% → 38%", "Concise 100%"]);
  });

  it("names the lines that improved most, each with a recruiter's reason, what the CV does well, and one tip with its line", () => {
    setLanguage("en");
    show();
    const improved = within(screen.getByRole("list", { name: "What improved most" })).getAllByRole("listitem");
    expect(improved).toHaveLength(2);
    expect(improved[0]).toHaveTextContent("Cut the monthly close from 6 days to 4 by checking documents weekly");
    expect(improved[0]).toHaveTextContent("New line");
    expect(improved[0]).toHaveTextContent("Shows a result. Recruiters look for what changed because of you");
    expect(improved[1]).toHaveTextContent("60 → 80");
    expect(improved[1]).toHaveTextContent("Names specifics");
    const well = within(screen.getByRole("region", { name: "What your CV does well" }));
    expect(well.getByText("Your lines are short enough to read at a glance.")).toBeInTheDocument();
    expect(well.getByText("Your lines say what you did yourself.")).toBeInTheDocument();
    const tip = within(screen.getByRole("region", { name: "One tip" }));
    expect(tip.getByText(/Add what came of it to this line/)).toBeInTheDocument();
    expect(tip.getByText("“Post about 180 supplier invoices a month in SAGA”")).toBeInTheDocument();
  });

  it("names a role that ended lower and leads into the questions that raise it", async () => {
    setLanguage("en");
    const onMore = vi.fn();
    show({ onMore, more: 3 });
    const note = within(screen.getByRole("note"));
    expect(note.getByText("Assistant ended lower: 70 → 64.")).toBeInTheDocument();
    await userEvent.setup().click(note.getByRole("button", { name: "Raise it: 3 more questions" }));
    expect(onMore).toHaveBeenCalled();
  });

  it("without more questions it points to the tip, and says nothing when no role ended lower", () => {
    setLanguage("en");
    const { unmount } = show();
    expect(within(screen.getByRole("note")).getByText(/Open the role and add what its lines still miss/)).toBeInTheDocument();
    unmount();
    show({ rolesNow: new Map([["r1", 80], ["r2", 70]]) });
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows only where the CV stands when there are no grades from before the round", () => {
    setLanguage("en");
    show({ before: [] });
    const rows = within(screen.getByRole("list", { name: "Your lines, check by check" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows[0]).toBe("What you did 88%");
    expect(screen.queryByRole("list", { name: "What improved most" })).toBeNull();
  });

  it("is written in Romanian when the interface is", () => {
    setLanguage("ro");
    show({ onMore: vi.fn(), more: 1 });
    expect(screen.getByRole("region", { name: "Din ce e făcut scorul" })).toBeInTheDocument();
    const rows = within(screen.getByRole("list", { name: "Rândurile tale, verificare cu verificare" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows[3]).toBe("Rezultat 17% → 38%");
    expect(screen.getByText("Assistant a ieșit mai jos: 70 → 64.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Un sfat" })).toBeInTheDocument();
    setLanguage("en");
  });
});
