import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Answer, TailorQuestion } from "@resumora/shared";
import { tailorEn } from "../i18n/en-tailor.ts";
import { setLanguage } from "../i18n/language.ts";
import { tailorRo } from "../i18n/ro-tailor.ts";
import { GapQuestions } from "./GapQuestions.tsx";

afterEach(() => setLanguage("en"));

const role = (id: string, title: string, company = "Emedi") => ({
  id, company, title, location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [],
  bullets: [{ id: `${id}-b1`, text: "Made weekly reports" }],
});
const roles = [role("r1", "Business Analyst"), role("r2", "Data Analyst"), role("r3", "Intern"), role("r4", "Cashier"), role("r5", "Courier")];
const question = (id: string, skill: string, over: Partial<TailorQuestion> = {}): TailorQuestion => ({
  id, section: "experience", roleId: null, text: `Did you use ${skill}?`, kind: "skill", options: [], reason: `The ad asks for ${skill}.`,
  gap: `k:${skill}`, skill, scope: "all", ...over,
});
const kissflow = question("q1", "KissFlow");
const queues = question("q2", "queue health", { text: "Did you monitor ticket queues?", suggestedRoleIds: ["r4"], hint: "Made weekly reports" });
/** A row about a language the job asks for: answered with a level. */
const levelRow = (id: string, language: string, over: Partial<TailorQuestion> = {}): TailorQuestion =>
  question(id, language, { kind: "level", text: language, language, options: ["A1", "A2", "B1", "B2", "C1", "C2"], gap: "r0", ...over });
/** A row about a certificate the job asks for: answered with yes or no. */
const holdsRow = (id: string, name: string, over: Partial<TailorQuestion> = {}): TailorQuestion =>
  question(id, name, { kind: "holds", text: name, gap: "r1", ...over });
/** A row whose answer is already known: kept from an earlier job, or read from the CV's enrichment. */
const known = (row: TailorQuestion, value: string, roleIds?: string[], from: "bank" | "enrich" = "bank"): TailorQuestion =>
  ({ ...row, known: true, from, prefill: { value, ...(roleIds ? { roleIds } : {}) } });

function show(questions: TailorQuestion[], over: Partial<Parameters<typeof GapQuestions>[0]> = {}) {
  const onSubmit = vi.fn<(answers: Answer[]) => void>();
  render(<GapQuestions questions={questions} roles={roles} locale="en" busy={false} onSubmit={onSubmit} {...over} />);
  return { onSubmit, row: (name: string) => screen.getByRole("group", { name }) };
}

describe("the one questions screen", () => {
  it("lists every gap as a row, with the roles to tick, and nothing ticked for the person", () => {
    const { row } = show([kissflow, queues]);
    expect(screen.getByRole("heading", { level: 1, name: "The job asks for 2 things your CV doesn't show" })).toBeInTheDocument();
    const first = within(row("Did you use KissFlow?"));
    expect(first.getAllByRole("button").map((b) => b.textContent)).toEqual([
      expect.stringContaining("Business Analyst"), expect.stringContaining("Data Analyst"), expect.stringContaining("Intern"),
      "2 more roles", "No",
    ]);
    // One way to say no: "something similar" asked nothing more and did the same as "No" (27 Nov, the owner: "How is
    // 'No, but I used something similar' here?", on "Have you led team leads for 2+ years?").
    expect(screen.queryByRole("button", { name: /something similar/ })).toBeNull();
    expect(first.queryByRole("button", { pressed: true })).toBeNull();

    // A role the CV hints at comes first and says so, with the CV's own words; it is not ticked.
    const second = within(row("Did you monitor ticket queues?"));
    expect(second.getByText("Your CV says: “Made weekly reports”")).toBeInTheDocument();
    const chips = second.getAllByRole("button");
    expect(chips[0]).toHaveTextContent("Cashier");
    expect(chips[0]).toHaveTextContent("your CV hints at this");
    expect(chips[0]).toHaveAttribute("aria-pressed", "false");
  });

  it("sends what was ticked, a one-tap no, and a skip for a row left untouched", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([kissflow, queues, question("q3", "Zendesk")]);
    const first = within(row("Did you use KissFlow?"));
    await user.click(first.getByRole("button", { name: /Business Analyst/ }));
    await user.click(first.getByRole("button", { name: /Intern/ }));
    await user.click(within(row("Did you monitor ticket queues?")).getByRole("button", { name: "No" }));
    await user.click(screen.getByRole("button", { name: "Tailor my CV" }));
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r3"] },
      { questionId: "q2", value: "No", via: "option", use: "none" },
      { questionId: "q3", value: null, via: "skip" },
    ]);
  });

  it("a no clears the ticks, and a tick clears the no", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([kissflow]);
    const first = within(row("Did you use KissFlow?"));
    await user.click(first.getByRole("button", { name: /Business Analyst/ }));
    await user.click(first.getByRole("button", { name: "No" }));
    expect(first.getByRole("button", { name: /Business Analyst/ })).toHaveAttribute("aria-pressed", "false");
    await user.click(first.getByRole("button", { name: /Data Analyst/ }));
    expect(first.getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "false");
    // Unticking the only role leaves the row untouched again.
    await user.click(first.getByRole("button", { name: /Data Analyst/ }));
    await user.click(screen.getByRole("button", { name: "Tailor my CV" }));
    expect(onSubmit).toHaveBeenCalledWith([{ questionId: "q1", value: null, via: "skip" }]);
  });

  it("shows every new row at once, in the order received, and keeps a row's other roles one click away", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 8 }, (_, i) => question(`q${i}`, `Tool ${i}`));
    const { row } = show(many);
    expect(screen.getAllByRole("group").map((group) => within(group).getByRole("heading").textContent)).toEqual(many.map((one) => one.text));
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();

    const first = within(row("Did you use Tool 0?"));
    expect(first.queryByRole("button", { name: /Courier/ })).toBeNull();
    await user.click(first.getByRole("button", { name: "2 more roles" }));
    expect(first.getByRole("button", { name: /Courier/ })).toBeInTheDocument();
    expect(first.queryByRole("button", { name: "2 more roles" })).toBeNull();
  });

  it("opens with the answers already given, and waits while they are sent", () => {
    const { row } = show([kissflow, queues], { busy: true, answers: [
      { questionId: "q1", value: "Yes", via: "option", use: "used", roleIds: ["r5"] },
      { questionId: "q2", value: "No", via: "option", use: "none" },
    ] });
    // A ticked role is shown even when it is one of the "more roles".
    expect(within(row("Did you use KissFlow?")).getByRole("button", { name: /Courier/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(row("Did you monitor ticket queues?")).getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tailor my CV" })).toBeDisabled();
  });

  it("reads an earlier tick by its roles, whatever its value says, and a choice without a tick as no answer", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([kissflow, queues, question("q3", "Zendesk")], { answers: [
      { questionId: "q1", value: "Daily, for approvals", via: "typed", use: "used", roleIds: ["r2"] },
      // Not an answer to a row with roles to tick: a level, and a yes that names no role.
      { questionId: "q2", value: "B2", via: "option" },
      { questionId: "q3", value: "Yes", via: "option", use: "used" },
    ] });
    expect(within(row("Did you use KissFlow?")).getByRole("button", { name: /Data Analyst/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(row("Did you monitor ticket queues?")).queryByRole("button", { pressed: true })).toBeNull();
    expect(within(row("Did you use Zendesk?")).queryByRole("button", { pressed: true })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Tailor my CV" }));
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q1", value: "Yes", via: "option", use: "used", roleIds: ["r2"] },
      { questionId: "q2", value: null, via: "skip" },
      { questionId: "q3", value: null, via: "skip" },
    ]);
  });

  it("opened to change earlier answers, it can be left without sending anything", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const { onSubmit } = show([kissflow], { onCancel });
    expect(screen.getByRole("note")).toHaveTextContent("Sending your answers tailors your CV again from your own wording.");
    await user.click(screen.getByRole("button", { name: "Back to the result" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("has no way back on a first visit", () => {
    show([kissflow]);
    expect(screen.queryByRole("button", { name: "Back to the result" })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("an earlier 'something similar' opens as No, and a no is read by what it says it is, whatever words it holds", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([kissflow, queues, question("q3", "Zendesk")], { answers: [
      { questionId: "q1", value: "No", via: "option", use: "similar" },
      // The older shape of "something similar": the other tool's name, with the roles it was used in.
      { questionId: "q2", value: "Nomad", via: "typed", use: "similar", roleIds: ["r1"] },
      { questionId: "q3", value: "Never", via: "typed", use: "none" },
    ] });
    for (const name of ["Did you use KissFlow?", "Did you monitor ticket queues?", "Did you use Zendesk?"]) {
      expect(within(row(name)).getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "true");
      expect(within(row(name)).getByRole("button", { name: /Business Analyst/ })).toHaveAttribute("aria-pressed", "false");
    }
    await user.click(screen.getByRole("button", { name: "Tailor my CV" }));
    expect(onSubmit).toHaveBeenCalledWith(["q1", "q2", "q3"].map((questionId) => ({ questionId, value: "No", via: "option", use: "none" })));
  });

  it("says why each question is asked: what the ad needs it for, in the ad's own words", () => {
    const { row } = show([
      { ...kissflow, need: "keyword", adLine: "…across the tool stack, including Zendesk, Kissflow, Docusign…" },
      { ...queues, need: "must", adLine: "Configure and maintain operational reporting dashboards, including queue health." },
      question("q3", "Startups", { need: "nice" }),
      question("q4", "Zendesk"),
    ]);
    expect(row("Did you use KissFlow?")).toHaveTextContent("The ad says: …across the tool stack, including Zendesk, Kissflow, Docusign…");
    expect(row("Did you monitor ticket queues?")).toHaveTextContent("A must-have in the ad: Configure and maintain operational reporting dashboards, including queue health.");
    // No sentence found in the ad: what it is named, without a quote. A question from before this: nothing.
    expect(row("Did you use Startups?")).toHaveTextContent("A nice-to-have in the ad: Startups");
    expect(row("Did you use Zendesk?")).not.toHaveTextContent("in the ad");
  });

  it("says one thing for one gap", () => {
    show([kissflow]);
    expect(screen.getByRole("heading", { level: 1, name: "The job asks for 1 thing your CV doesn't show" })).toBeInTheDocument();
  });
});

describe("a language's level and a certificate", () => {
  const german = levelRow("q5", "German");
  const pmp = holdsRow("q6", "PMP");
  const go = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Tailor my CV" }));

  it("asks a language's level with one button per level, one choice at a time, and sends the level picked", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([german]);
    const levels = within(row("German: what is your level?"));
    expect(levels.getAllByRole("button").map((b) => b.textContent)).toEqual(["A1", "A2", "B1", "B2", "C1", "C2 / native", "I don't speak it"]);
    await user.click(levels.getByRole("button", { name: "B2" }));
    await user.click(levels.getByRole("button", { name: "C1" }));
    expect(levels.getByRole("button", { name: "B2" })).toHaveAttribute("aria-pressed", "false");
    expect(levels.getByRole("button", { name: "C1" })).toHaveAttribute("aria-pressed", "true");
    await go(user);
    expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: "q5", value: "C1", via: "option" }]);
    // A level is no tick: it says nothing about roles.
    expect(onSubmit.mock.lastCall![0][0]).not.toHaveProperty("use");
    expect(onSubmit.mock.lastCall![0][0]).not.toHaveProperty("roleIds");

    // The top level is sent as the level itself.
    await user.click(levels.getByRole("button", { name: "C2 / native" }));
    await go(user);
    expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: "q5", value: "C2", via: "option" }]);
    // "I don't speak it" is a no, and takes the level back.
    await user.click(levels.getByRole("button", { name: "I don't speak it" }));
    expect(levels.getByRole("button", { name: "C2 / native" })).toHaveAttribute("aria-pressed", "false");
    await go(user);
    expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: "q5", value: "No", via: "option", use: "none" }]);
    // The same choice again leaves the row untouched.
    await user.click(levels.getByRole("button", { name: "I don't speak it" }));
    await go(user);
    expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: "q5", value: null, via: "skip" }]);
    await user.click(levels.getByRole("button", { name: "B1" }));
    await user.click(levels.getByRole("button", { name: "B1" }));
    expect(levels.queryByRole("button", { pressed: true })).toBeNull();
    await go(user);
    expect(onSubmit).toHaveBeenLastCalledWith([{ questionId: "q5", value: null, via: "skip" }]);
  });

  it("asks whether a certificate is held, says why, and sends a yes without roles", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([pmp, holdsRow("q7", "CFA", { need: "nice", adLine: "A CFA charter is a plus." })]);
    const held = within(row("Do you hold PMP?"));
    expect(held.getAllByRole("button").map((b) => b.textContent)).toEqual(["Yes", "No"]);
    expect(row("Do you hold CFA?")).toHaveTextContent("A nice-to-have in the ad: A CFA charter is a plus.");
    await user.click(held.getByRole("button", { name: "No" }));
    await user.click(held.getByRole("button", { name: "Yes" }));
    expect(held.getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(row("Do you hold CFA?")).getByRole("button", { name: "No" }));
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([{ questionId: "q6", value: "Yes", via: "option" }, { questionId: "q7", value: "No", via: "option", use: "none" }]);
    expect(onSubmit.mock.lastCall![0][0]).not.toHaveProperty("use");
    expect(onSubmit.mock.lastCall![0][0]).not.toHaveProperty("roleIds");
  });

  it("opens with the run's own answer, and reads nothing from an answer of another kind", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([german, pmp, levelRow("q8", "French"), holdsRow("q9", "ITIL"), levelRow("q10", "Spanish"), holdsRow("q11", "CFA")], { answers: [
      { questionId: "q5", value: "B2", via: "option" },
      { questionId: "q6", value: "Yes", via: "option" },
      // Sent by a screen from before these rows had a kind of their own: a tick with roles.
      { questionId: "q8", value: "Yes", via: "option", use: "used", roleIds: ["r1"] },
      { questionId: "q9", value: "Yes", via: "option", use: "used", roleIds: ["r1"] },
      // A yes is no level, and a level says nothing of a certificate.
      { questionId: "q10", value: "Yes", via: "option" },
      { questionId: "q11", value: "B2", via: "option" },
    ] });
    expect(within(row("German: what is your level?")).getByRole("button", { name: "B2" })).toHaveAttribute("aria-pressed", "true");
    expect(within(row("Do you hold PMP?")).getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["French: what is your level?", "Do you hold ITIL?", "Spanish: what is your level?", "Do you hold CFA?"]) {
      expect(within(row(name)).queryByRole("button", { pressed: true })).toBeNull();
    }
    // Sent again, each such row is a row left untouched: nothing of the other kind's answer travels on.
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q5", value: "B2", via: "option" }, { questionId: "q6", value: "Yes", via: "option" },
      ...["q8", "q9", "q10", "q11"].map((questionId) => ({ questionId, value: null, via: "skip" })),
    ]);
  });
});

describe("the answers already known", () => {
  const kanban = known(question("k1", "Kanban"), "Yes", ["r1", "r3"]);
  // Known by its keyword alone: such a row was never worded, and comes under its own term.
  const jira = known(question("k2", "Jira", { text: "Jira" }), "No");
  const english = known(levelRow("k3", "English"), "C2");
  const french = known(levelRow("k4", "French"), "No");
  const itil = known(holdsRow("k5", "ITIL"), "Yes");
  const scrum = known(question("k6", "Scrum"), "Yes", ["r2"], "enrich");
  const all = [kissflow, kanban, jira, english, french, itil, scrum];
  const openList = (user: ReturnType<typeof userEvent.setup>, n: number) => user.click(screen.getByRole("button", { name: `We already know (${n})` }));
  const go = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Tailor my CV" }));

  it("keeps them folded under the new rows, and counts only the new rows in the title", async () => {
    const user = userEvent.setup();
    show(all);
    expect(screen.getByRole("heading", { level: 1, name: "The job asks for 1 thing your CV doesn't show" })).toBeInTheDocument();
    expect(screen.getAllByRole("group")).toHaveLength(1);
    const fold = screen.getByRole("button", { name: "We already know (6)" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    // What the folded list holds is said before it is opened: these answers are sent with the new ones.
    expect(screen.getByText("Your earlier answers, filled in for this job. Change any that is no longer true.")).toBeInTheDocument();
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("group")).toHaveLength(7);
    // The new row stays first, the known ones follow in the order received.
    expect(screen.getAllByRole("group").map((group) => within(group).getByRole("heading").textContent))
      .toEqual(["Did you use KissFlow?", "Kanban", "Jira", "English", "French", "ITIL", "Scrum"]);
    await user.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByRole("group")).toHaveLength(1);
  });

  it("shows each answer in words, with the names of the roles, and says which come from the CV's enrichment", async () => {
    const user = userEvent.setup();
    const { row } = show(all);
    await openList(user, 6);
    expect(within(row("Kanban")).getByText("Yes, in: Business Analyst · Emedi; Intern · Emedi")).toBeInTheDocument();
    expect(within(row("Jira")).getByText("No")).toBeInTheDocument();
    expect(within(row("English")).getByText("C2 / native")).toBeInTheDocument();
    expect(within(row("French")).getByText("I don't speak it")).toBeInTheDocument();
    expect(within(row("ITIL")).getByText("Yes")).toBeInTheDocument();
    expect(within(row("Scrum")).getByText("Yes, in: Data Analyst · Emedi")).toBeInTheDocument();
    expect(within(row("Scrum")).getByText("from your CV's enrichment")).toBeInTheDocument();
    expect(row("Kanban")).not.toHaveTextContent("enrichment");
    // Each can be changed, and none is open: a known row shows its answer, not the buttons.
    for (const name of ["Kanban", "Jira", "English", "French", "ITIL", "Scrum"]) {
      expect(within(row(name)).getAllByRole("button").map((b) => b.textContent)).toEqual(["Change"]);
    }
  });

  it("sends a known row left as it is with its answer and its roles, the list never opened", async () => {
    const user = userEvent.setup();
    const { onSubmit } = show(all);
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q1", value: null, via: "skip" },
      { questionId: "k1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r3"] },
      { questionId: "k2", value: "No", via: "option", use: "none" },
      { questionId: "k3", value: "C2", via: "option" },
      { questionId: "k4", value: "No", via: "option", use: "none" },
      { questionId: "k5", value: "Yes", via: "option" },
      { questionId: "k6", value: "Yes", via: "option", use: "used", roleIds: ["r2"] },
    ]);
  });

  it("Change opens a known row in place, as a row of its kind with the answer filled in, and the changed answer is sent", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show(all);
    await openList(user, 6);
    await user.click(within(row("Kanban")).getByRole("button", { name: "Change" }));
    const open = row("Did you use Kanban?");
    // The row that opened is where the keyboard is.
    expect(open).toHaveFocus();
    expect(within(open).getByRole("button", { name: /Business Analyst/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(open).getByRole("button", { name: /Intern/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(open).getByRole("button", { name: /Data Analyst/ })).toHaveAttribute("aria-pressed", "false");
    await user.click(within(open).getByRole("button", { name: /Intern/ }));
    await user.click(within(open).getByRole("button", { name: /Data Analyst/ }));
    // The other known rows stay as they were.
    expect(within(row("Jira")).getByText("No")).toBeInTheDocument();

    await user.click(within(row("English")).getByRole("button", { name: "Change" }));
    expect(row("English: what is your level?")).toHaveFocus();
    const level = within(row("English: what is your level?"));
    expect(level.getByRole("button", { name: "C2 / native" })).toHaveAttribute("aria-pressed", "true");
    await user.click(level.getByRole("button", { name: "B2" }));
    await user.click(within(row("French")).getByRole("button", { name: "Change" }));
    expect(within(row("French: what is your level?")).getByRole("button", { name: "I don't speak it" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(row("ITIL")).getByRole("button", { name: "Change" }));
    expect(within(row("Do you hold ITIL?")).getByRole("button", { name: "Yes" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(row("Do you hold ITIL?")).getByRole("button", { name: "No" }));
    // Folding the list and opening it again keeps what was changed, and the rows that were opened stay open.
    await openList(user, 6);
    await openList(user, 6);
    expect(within(row("English: what is your level?")).getByRole("button", { name: "B2" })).toHaveAttribute("aria-pressed", "true");

    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q1", value: null, via: "skip" },
      { questionId: "k1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r2"] },
      { questionId: "k2", value: "No", via: "option", use: "none" },
      { questionId: "k3", value: "B2", via: "option" },
      { questionId: "k4", value: "No", via: "option", use: "none" },
      { questionId: "k5", value: "No", via: "option", use: "none" },
      { questionId: "k6", value: "Yes", via: "option", use: "used", roleIds: ["r2"] },
    ]);
  });

  it("shows the run's own answer where it gave one: a kept yes the run answered no shows No", async () => {
    const user = userEvent.setup();
    const notion = known(question("k8", "Notion"), "Yes", ["r2", "r3"], "enrich");
    const { onSubmit, row } = show([kanban, scrum, notion], { answers: [
      { questionId: "k1", value: "No", via: "option", use: "none" },
      { questionId: "k6", value: "Yes", via: "option", use: "used", roleIds: ["r1"] },
      { questionId: "k8", value: "Yes", via: "option", use: "used", roleIds: ["r2", "r3"] },
    ] });
    await openList(user, 3);
    expect(within(row("Kanban")).getByText("No")).toBeInTheDocument();
    // An answer the person changed is their own, whatever the enrichment said: it no longer carries the enrichment's mark.
    expect(within(row("Scrum")).getByText("Yes, in: Business Analyst · Emedi")).toBeInTheDocument();
    expect(row("Scrum")).not.toHaveTextContent("enrichment");
    // One sent as the enrichment had it still says where it comes from.
    expect(within(row("Notion")).getByText("Yes, in: Data Analyst · Emedi; Intern · Emedi")).toBeInTheDocument();
    expect(within(row("Notion")).getByText("from your CV's enrichment")).toBeInTheDocument();
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "k1", value: "No", via: "option", use: "none" },
      { questionId: "k6", value: "Yes", via: "option", use: "used", roleIds: ["r1"] },
      { questionId: "k8", value: "Yes", via: "option", use: "used", roleIds: ["r2", "r3"] },
    ]);
  });

  it("opens a known row empty when the run left it unanswered, and never sends a yes for roles the CV no longer has", async () => {
    const user = userEvent.setup();
    const gone = known(question("k7", "Looker"), "Yes", ["r9"]);
    const { onSubmit, row } = show([kanban, gone], { answers: [{ questionId: "k1", value: null, via: "skip" }] });
    await openList(user, 2);
    // Nothing to show as an answer: both are open, as rows of their kind, with nothing picked.
    expect(within(row("Did you use Kanban?")).queryByRole("button", { pressed: true })).toBeNull();
    expect(within(row("Did you use Looker?")).queryByRole("button", { pressed: true })).toBeNull();
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([{ questionId: "k1", value: null, via: "skip" }, { questionId: "k7", value: null, via: "skip" }]);
  });

  it("keeps such a row open while it is answered: a second role can be ticked, and the keyboard stays where it is", async () => {
    const user = userEvent.setup();
    const { onSubmit, row } = show([kanban, english, itil], { answers: ["k1", "k3", "k5"].map((questionId) => ({ questionId, value: null, via: "skip" as const })) });
    await openList(user, 3);
    // Opening the list moves nothing: only "Change" takes the keyboard to a row.
    expect(screen.getByRole("button", { name: "We already know (3)" })).toHaveFocus();
    const use = () => within(row("Did you use Kanban?"));
    await user.click(use().getByRole("button", { name: /Business Analyst/ }));
    // Still a row to answer, with the keyboard on the button just pressed: no line took its place.
    expect(use().getByRole("button", { name: /Business Analyst/ })).toHaveFocus();
    await user.click(use().getByRole("button", { name: /Data Analyst/ }));
    expect(use().getByRole("button", { name: /Business Analyst/ })).toHaveAttribute("aria-pressed", "true");
    expect(use().getByRole("button", { name: /Data Analyst/ })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(row("English: what is your level?")).getByRole("button", { name: "B2" }));
    expect(within(row("English: what is your level?")).getByRole("button", { name: "B2" })).toHaveFocus();
    await user.click(within(row("Do you hold ITIL?")).getByRole("button", { name: "No" }));
    expect(within(row("Do you hold ITIL?")).getByRole("button", { name: "No" })).toHaveAttribute("aria-pressed", "true");
    // None of them became a line with "Change" on it.
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "k1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r2"] },
      { questionId: "k3", value: "B2", via: "option" },
      { questionId: "k5", value: "No", via: "option", use: "none" },
    ]);
  });

  it("with every answer known, it says so and can be sent at once", async () => {
    const user = userEvent.setup();
    const { onSubmit } = show([kanban, jira]);
    expect(screen.getByRole("heading", { level: 1, name: "We already know your answers for this job" })).toBeInTheDocument();
    expect(screen.getByText("Check them below, then tailor your CV.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "We already know (2)" })).toHaveAttribute("aria-expanded", "false");
    await go(user);
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "k1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r3"] },
      { questionId: "k2", value: "No", via: "option", use: "none" },
    ]);
  });

  it("sends the role ids it received, whatever language the roles are shown in (review focus 5)", async () => {
    const user = userEvent.setup();
    const translated = [role("r1", "Analist de business"), role("r2", "Analist de date"), role("r3", "Stagiar")];
    const { onSubmit, row } = show([kissflow, kanban], { roles: translated, locale: "ro" });
    await user.click(within(row("Did you use KissFlow?")).getByRole("button", { name: /Stagiar/ }));
    await user.click(within(row("Did you use KissFlow?")).getByRole("button", { name: /Analist de date/ }));
    await openList(user, 1);
    expect(within(row("Kanban")).getByText("Yes, in: Analist de business · Emedi; Stagiar · Emedi")).toBeInTheDocument();
    await go(user);
    // In the CV's order, whatever order they were ticked in.
    expect(onSubmit).toHaveBeenCalledWith([
      { questionId: "q1", value: "Yes", via: "option", use: "used", roleIds: ["r2", "r3"] },
      { questionId: "k1", value: "Yes", via: "option", use: "used", roleIds: ["r1", "r3"] },
    ]);
  });

  it("after a lower match the screen keeps its own title, lead and buttons", () => {
    show([levelRow("q5", "German", { supplement: true })], { lower: { from: 62, to: 55 }, onCancel: vi.fn() });
    expect(screen.getByRole("heading", { level: 1, name: "Your match came out lower: 62 → 55" })).toBeInTheDocument();
    expect(screen.getByText(/The tailored CV shows less of what is below than your base CV did/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tailor it again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip, show the result" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /We already know/ })).toBeNull();
  });
});

describe("the screen's texts", () => {
  it("reads in Romanian as the design words it", async () => {
    setLanguage("ro");
    const user = userEvent.setup();
    const { row } = show([
      levelRow("q5", "Germană", { language: "German" }), holdsRow("q6", "PMP"),
      known(question("k1", "Kanban"), "Yes", ["r1", "r3"]), known(levelRow("k4", "Franceză", { language: "French" }), "No"),
      known(question("k6", "Scrum"), "Yes", ["r2"], "enrich"), known(holdsRow("k5", "ITIL"), "Yes"), known(question("k2", "Jira", { text: "Jira" }), "No"),
    ]);
    expect(within(row("Germană: ce nivel ai?")).getAllByRole("button").map((b) => b.textContent)).toEqual(["A1", "A2", "B1", "B2", "C1", "C2 / nativ", "Nu o vorbesc"]);
    expect(within(row("Ai certificarea PMP?")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Da", "Nu"]);
    await user.click(screen.getByRole("button", { name: "Deja știm (5)" }));
    expect(screen.getByText("Răspunsurile tale de până acum, completate pentru acest job. Schimbă-le pe cele care nu mai sunt adevărate.")).toBeInTheDocument();
    expect(within(row("Kanban")).getByText("Da, în: Business Analyst · Emedi; Intern · Emedi")).toBeInTheDocument();
    expect(within(row("Franceză")).getByText("Nu o vorbesc")).toBeInTheDocument();
    expect(within(row("ITIL")).getByText("Da")).toBeInTheDocument();
    expect(within(row("Jira")).getByText("Nu")).toBeInTheDocument();
    expect(within(row("Scrum")).getByText("din îmbogățirea CV-ului")).toBeInTheDocument();
    expect(within(row("Kanban")).getByRole("button", { name: "Schimbă" })).toBeInTheDocument();
  });

  it("says in Romanian that every answer is known", () => {
    setLanguage("ro");
    show([known(question("k1", "Kanban"), "No")]);
    expect(screen.getByRole("heading", { level: 1, name: "Știm deja răspunsurile tale pentru acest job" })).toBeInTheDocument();
    expect(screen.getByText("Verifică-le mai jos, apoi adaptează CV-ul.")).toBeInTheDocument();
  });

  it("exist in both languages, and 'show more' is gone from both", () => {
    const added = ["tailor.gaps.knownTitle", "tailor.gaps.knownLead", "tailor.gaps.level", "tailor.gaps.levelTop", "tailor.gaps.levelNone", "tailor.gaps.holds",
      "tailor.gaps.yes", "tailor.gaps.known", "tailor.gaps.knownNote", "tailor.gaps.yesIn", "tailor.gaps.change", "tailor.gaps.fromEnrich"];
    for (const texts of [tailorEn, tailorRo] as Array<Record<string, string>>) {
      expect(added.filter((key) => !texts[key]?.trim())).toEqual([]);
      expect(Object.keys(texts)).not.toContain("tailor.gaps.showMore");
    }
  });
});
