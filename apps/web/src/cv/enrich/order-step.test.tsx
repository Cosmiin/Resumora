import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, fingerprint, type CvContent, type Experience, type RoleResult } from "@resumora/shared";
import { setLanguage } from "../../i18n/language.ts";
import { OrderStep, type ReviewItem } from "./OrderStep.tsx";

const role = (id: string, title: string, company: string, lines: string[]): Experience => ({
  id, company, title, location: "", startDate: "2020-01", endDate: "", current: false, description: "",
  bullets: lines.map((text, i) => ({ id: `${id}b${i + 1}`, text })), notes: [],
});
const r1 = role("r1", "Budget Analyst", "Acme", ["Built the budget for 12 regions.", "Prepared the yearly budget for the regions.", "Cut reporting time by 30%."]);
const r2 = role("r2", "Clerk", "Beta", ["Did reports.", "Kept the files."]);
const cv: CvContent = { ...emptyCv("en"), experience: [r1, r2] };
const predicted = (r: Experience, score: number): RoleResult => ({
  roleId: r.id, policy: "score/14", fingerprint: fingerprint(r, "en"), score, nextStep: null, thin: false, bullets: [], questions: [], roleQuestions: [],
});
const MERGED = "Built the yearly budget for 12 regions.";
const WHY = "Merged the two budget lines: they described the same work.";
const whole: ReviewItem = {
  roleId: "r1", whole: true, linesOnly: false, why: WHY, leftOut: ["the word prepared"], before: 68, result: predicted(r1, 85),
  changes: [{ id: "w1", kind: "bullet", bulletId: "r1b1", text: MERGED }, { id: "w2", kind: "remove", bulletId: "r1b2" }, { id: "w3", kind: "order", ids: ["r1b3", "r1b1"] }],
};
const lines: ReviewItem = {
  roleId: "r2", whole: false, linesOnly: false, why: "", leftOut: [], before: 60, result: predicted(r2, 72),
  changes: [
    { id: "c1", kind: "bullet", bulletId: "r2b1", text: "Wrote the weekly sales reports." },
    { id: "c2", kind: "bullet", bulletId: "r2b2", text: "Kept the client files in order." },
    { id: "c3", kind: "new", text: "Answered client calls." },
  ],
};
const SENTENCE = "Your answers are in the lines below. I couldn't put the whole role in order this time, so it is shown line by line.";

afterEach(() => setLanguage("en"));

describe("OrderStep", () => {
  it("shows one card per changed role, in the order given: what changed and why, the lines counted, the score before and after", () => {
    render(<OrderStep cv={cv} items={[whole, lines]} onDone={() => {}} />);
    expect(screen.getByText("Step 3 of 3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your roles, put in order" })).toBeInTheDocument();
    expect(screen.getByText("Here is what this round changed, role by role. Nothing goes into your CV until you press “Looks good”.")).toBeInTheDocument();
    expect(screen.getAllByRole("group").map((g) => within(g).getByRole("heading").textContent)).toEqual(["Budget Analyst", "Clerk"]);
    const first = within(screen.getByRole("group", { name: "Budget Analyst" }));
    expect(first.getByText(/^Acme · /)).toBeInTheDocument();
    expect(first.getByText(WHY)).toBeInTheDocument();
    expect(first.getByText("3 lines → 2 · no number lost")).toBeInTheDocument();
    expect(first.getByText("Left out: the word prepared")).toBeInTheDocument();
    expect(first.getByText("Score from 68 to 85")).toBeInTheDocument();
    // Lines changed one by one: counted, with no sentence about the whole role.
    const second = within(screen.getByRole("group", { name: "Clerk" }));
    expect(second.getByText("2 lines reworded · 1 line added")).toBeInTheDocument();
    expect(second.getByText("Score from 60 to 72")).toBeInTheDocument();
    expect(screen.queryByText(SENTENCE)).toBeNull();
    // The lines themselves show on request.
    expect(screen.queryByText(MERGED)).toBeNull();
  });

  it("a role the whole-role step gave up on says so, and one reworded line is counted as one", () => {
    render(<OrderStep cv={cv} items={[{ ...lines, linesOnly: true, changes: [lines.changes[0]!] }]} onDone={() => {}} />);
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(screen.getByText("1 line reworded")).toBeInTheDocument();
  });

  it("shows no score for a role whose new score is not known, and skips a role that is no longer on the CV", () => {
    const noScore: ReviewItem = { roleId: "r2", whole: false, linesOnly: false, why: "", leftOut: [], before: 60, changes: lines.changes };
    render(<OrderStep cv={cv} items={[noScore, { ...whole, roleId: "gone" }]} onDone={() => {}} />);
    expect(screen.getAllByRole("group")).toHaveLength(1);
    expect(screen.queryByText(/Score/)).toBeNull();
  });

  it("See the new role and how it was shows both, the changed line in yellow, and hides them again", async () => {
    render(<OrderStep cv={cv} items={[whole, lines]} onDone={() => {}} />);
    const card = within(screen.getByRole("group", { name: "Budget Analyst" }));
    await userEvent.click(card.getByRole("button", { name: "See the new role and how it was" }));
    const now = within(card.getByRole("region", { name: "The new role" }));
    expect(now.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Cut reporting time by 30%.", MERGED]);
    expect(now.getByText(MERGED)).toHaveClass("rr-new");
    expect(now.getByText("Cut reporting time by 30%.")).not.toHaveClass("rr-new");
    const was = within(card.getByRole("region", { name: "How it was" }));
    expect(was.getAllByRole("listitem").map((li) => li.textContent)).toEqual(r1.bullets.map((b) => b.text));
    // The other card stays closed.
    expect(screen.queryByText("Answered client calls.")).toBeNull();
    await userEvent.click(card.getByRole("button", { name: "Hide the lines" }));
    expect(card.queryByRole("region", { name: "How it was" })).toBeNull();
  });

  it("Stay with the old one sets one role aside and can be undone; Looks good answers once, with the roles set aside", async () => {
    const onDone = vi.fn();
    render(<OrderStep cv={cv} items={[whole, lines]} onDone={onDone} />);
    const card = within(screen.getByRole("group", { name: "Clerk" }));
    await userEvent.click(card.getByRole("button", { name: "Stay with the old one" }));
    expect(card.getByText("Staying with the old role: nothing changes here.")).toBeInTheDocument();
    expect(card.queryByText("2 lines reworded · 1 line added")).toBeNull();
    expect(card.queryByRole("button", { name: "See the new role and how it was" })).toBeNull();
    await userEvent.click(card.getByRole("button", { name: "Use the new role" }));
    expect(card.getByText("2 lines reworded · 1 line added")).toBeInTheDocument();
    await userEvent.click(card.getByRole("button", { name: "Stay with the old one" }));
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect([...onDone.mock.calls[0]![0] as Set<string>]).toEqual(["r2"]);
    expect(screen.getByRole("button", { name: "Looks good" })).toBeDisabled();
    expect(card.getByRole("button", { name: "Use the new role" })).toBeDisabled();
  });

  it("with nothing set aside, Looks good answers with an empty set", async () => {
    const onDone = vi.fn();
    render(<OrderStep cv={cv} items={[whole]} onDone={onDone} />);
    await userEvent.click(screen.getByRole("button", { name: "Looks good" }));
    expect((onDone.mock.calls[0]![0] as Set<string>).size).toBe(0);
  });

  it("reads in Romanian with no English left", async () => {
    setLanguage("ro");
    const ro1 = role("r1", "Analist buget", "Acme", ["Am construit bugetul pentru 12 regiuni.", "Am pregătit bugetul anual al regiunilor."]);
    const ro2 = role("r2", "Funcționar", "Beta", ["Am făcut rapoarte."]);
    const roCv: CvContent = { ...emptyCv("ro"), experience: [ro1, ro2] };
    const { container } = render(<OrderStep cv={roCv} onDone={() => {}} items={[
      { roleId: "r1", whole: true, linesOnly: false, why: "Am unit cele două rânduri despre buget.", leftOut: ["cuvântul pregătit"], before: 68, result: predicted(ro1, 85),
        changes: [{ id: "w1", kind: "bullet", bulletId: "r1b1", text: "Am construit bugetul anual pentru 12 regiuni." }, { id: "w2", kind: "remove", bulletId: "r1b2" }] },
      { roleId: "r2", whole: false, linesOnly: true, why: "", leftOut: [], before: 60, result: predicted(ro2, 60),
        changes: [{ id: "c1", kind: "bullet", bulletId: "r2b1", text: "Am scris rapoartele săptămânale." }, { id: "c2", kind: "new", text: "Am răspuns la apeluri." }, { id: "c3", kind: "new", text: "Am ținut dosarele." }] },
    ]} />);
    expect(screen.getByText("Pasul 3 din 3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rolurile tale, puse în ordine" })).toBeInTheDocument();
    expect(screen.getByText("Iată ce a schimbat runda aceasta, rol cu rol. Nimic nu intră în CV până nu apeși „Arată bine”.")).toBeInTheDocument();
    expect(screen.getByText("2 rânduri → 1 · nicio cifră pierdută")).toBeInTheDocument();
    expect(screen.getByText("Am lăsat deoparte: cuvântul pregătit")).toBeInTheDocument();
    expect(screen.getByText("Scor de la 68 la 85")).toBeInTheDocument();
    expect(screen.getByText("Scorul rămâne 60")).toBeInTheDocument();
    expect(screen.getByText("1 rând reformulat · 2 rânduri adăugate")).toBeInTheDocument();
    const card = within(screen.getByRole("group", { name: "Analist buget" }));
    await userEvent.click(card.getByRole("button", { name: "Vezi rolul nou și cum era" }));
    expect(card.getByRole("region", { name: "Rolul nou" })).toBeInTheDocument();
    expect(card.getByRole("region", { name: "Cum era" })).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Ascunde rândurile" })).toBeInTheDocument();
    await userEvent.click(card.getByRole("button", { name: "Rămân la cel vechi" }));
    expect(card.getByText("Rămâi la rolul vechi: aici nu se schimbă nimic.")).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Folosește rolul nou" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Arată bine" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\b(lines?|Looks|Stay|Left out|Score|See|Hide|How it was|number|role|reworded|added)\b/);
  });
});
