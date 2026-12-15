import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { computeMatchScore, emptyCv, pointsGained, type JobExtraction, type JobScore, type MatchLabel, type MatchScore, type TailoredCv } from "@resumora/shared";

vi.mock("./tailored-api.ts", () => ({ getTailored: vi.fn(), reviewItem: vi.fn() }));
vi.mock("../jobs/jobs-api.ts", () => ({ recheckScore: vi.fn(), rejectSimilar: vi.fn() }));
vi.mock("../export/export-files.ts", async (original) => ({ ...(await original<typeof import("../export/export-files.ts")>()), exportFile: vi.fn() }));
import { exportFile } from "../export/export-files.ts";
import { recheckScore, rejectSimilar } from "../jobs/jobs-api.ts";
import { getTailored, reviewItem } from "./tailored-api.ts";
import { DoneScreen } from "./DoneScreen.tsx";

const label = (ref: string, status: MatchLabel["status"]): MatchLabel => ({ ref, kind: "requirement", status, evidence: null, inferred: false });
const score = (total: number, labels: MatchLabel[]): MatchScore => ({ policy: "match/1", total, band: "fair", capped: false, labels,
  parts: { requirements: null, keywords: null, seniority: null, langEdu: null } });
const job = { title: "Payroll Lead", company: "Beta", requirements: [
  { text: "Payroll accuracy", kind: "must", category: "skill" },
  { text: "Team lead", kind: "must", category: "experience" },
  { text: "German", kind: "nice", category: "language" },
] } as unknown as JobExtraction;
const base = score(62, [label("r0", "missing"), label("r1", "met"), label("r2", "partial")]);
const final = score(81, [label("r0", "met"), label("r1", "met"), label("r2", "met")]);
const own = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, fullName: "Ana Pop", titles: ["Payroll Specialist"] }, technicalSkills: [{ id: "s1", name: "Excel" }] };
const doc = (review: TailoredCv["review"], over: Partial<TailoredCv> = {}) =>
  ({ id: "cv1", version: 2, language: "en", template: "modern", coverLetter: null, content: own, baseSnapshot: own, review, ...over }) as TailoredCv;
const guess = (text: string, reviewed = false) => ({ kept: true, inferred: true, reviewed, text });

const keyword = (word: string, status: MatchLabel["status"]): MatchLabel => ({ ref: `k:${word}`, kind: "keyword", status, evidence: null, inferred: false });

function renderDone(over: { final?: MatchScore; base?: MatchScore; job?: JobExtraction | null; onAnswers?(): void; failed?: string[] } = {}) {
  const router = createMemoryRouter([
    { path: "/jobs/:id/tailor", element: <DoneScreen jobId="one" docId="cv1" base={over.base ?? base} final={over.final ?? final}
      job={over.job === undefined ? job : over.job} onAnswers={over.onAnswers} failed={over.failed} /> },
    { path: "/jobs/:id/cv", element: <p>CV page</p> },
    { path: "/jobs/:id/cv/export", element: <p>Download page</p> },
  ], { initialEntries: ["/jobs/one/tailor"] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getTailored).mockResolvedValue(doc({}));
  vi.mocked(recheckScore).mockReturnValue(new Promise(() => {}));
});

describe("the finish screen says what was left out to fit", () => {
  const role = (ids: string[]) => ({ id: "r1", company: "Emedi", title: "Analyst", location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [],
    bullets: ids.map((id) => ({ id, text: `Line ${id}` })) });

  it("lists the person's own lines this CV leaves out, closed until asked for", async () => {
    vi.mocked(getTailored).mockResolvedValue(doc({}, { baseSnapshot: { ...own, experience: [role(["b1", "b2", "b3", "b4", "b5"])] }, content: { ...own, experience: [role(["b1", "b2", "b4", "b5"])] } }));
    renderDone();
    const summary = await screen.findByText("Left out to keep this CV to two pages: lines: 1");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Line b3")).toBeInTheDocument();
    expect(screen.getByText("Analyst · Emedi")).toBeInTheDocument();
  });

  it("says nothing when the CV shows everything", async () => {
    renderDone();
    await waitFor(() => expect(getTailored).toHaveBeenCalled());
    expect(screen.queryByText(/Left out to keep this CV/)).toBeNull();
  });
});

describe("the finish screen", () => {
  it("shows the match before and after and what moved it, says every must-have is covered, and offers the next steps", () => {
    renderDone();
    expect(screen.getByRole("heading", { name: "Your CV covers every must-have" })).toBeInTheDocument();
    const musts = within(screen.getByRole("list", { name: "Must-haves" })).getAllByRole("listitem");
    expect(musts.map((item) => item.textContent)).toEqual(["Payroll accuracy (covered)", "Team lead (covered)"]);
    const big = document.querySelector(".tailor-bigscore")!;
    expect(big.querySelector("s")).toHaveTextContent("62");
    expect(big.querySelector("b")).toHaveTextContent("81");
    expect(screen.getByText("19 points better than your base CV.")).toBeInTheDocument();
    expect(screen.getByText("Must-haves shown: 1 of 2 → 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download Word" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as ready" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change my answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Change my answers" })).toBeNull();
  });

  it("names a must-have the CV does not show and offers to change the answer", async () => {
    const user = userEvent.setup();
    const onAnswers = vi.fn();
    renderDone({ final: score(70, [label("r0", "missing"), label("r1", "met"), label("r2", "met")]), onAnswers });
    expect(screen.getByRole("heading", { name: "One must-have isn't covered yet" })).toBeInTheDocument();
    const open = within(screen.getByRole("list", { name: "Must-haves" })).getAllByRole("listitem")[0]!;
    expect(open).toHaveTextContent("Payroll accuracy");
    expect(within(open).getByText("Not covered")).toBeInTheDocument();
    await user.click(within(open).getByRole("button", { name: "Change my answer" }));
    expect(onAnswers).toHaveBeenCalled();
  });

  it("counts several open must-haves, and has no Change my answer without somewhere to go back to", () => {
    renderDone({ final: score(60, [label("r0", "missing"), label("r1", "missing")]) });
    expect(screen.getByRole("heading", { name: "2 must-haves aren't covered yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change my answer" })).toBeNull();
  });

  it("counts in the title only the must-haves not covered at all", () => {
    renderDone({ final: score(60, [label("r0", "missing"), label("r1", "partial")]) });
    expect(screen.getByRole("heading", { name: "One must-have isn't covered yet" })).toBeInTheDocument();
  });

  it("says when every must-have shows but one only in part, and offers to change that answer", async () => {
    const user = userEvent.setup();
    const onAnswers = vi.fn();
    renderDone({ final: score(75, [label("r0", "partial"), label("r1", "met"), label("r2", "met")]), onAnswers });
    expect(screen.getByRole("heading", { name: "Your CV shows every must-have, one of them only in part" })).toBeInTheDocument();
    expect(screen.getByText("A clearer line or a changed answer can show the rest in full.")).toBeInTheDocument();
    const partly = within(screen.getByRole("list", { name: "Must-haves" })).getAllByRole("listitem")[0]!;
    expect(partly).toHaveTextContent("Payroll accuracy");
    expect(within(partly).getByText("Partly covered")).toBeInTheDocument();
    expect(partly.querySelector(".tailor-dot")).toHaveClass("is-partly");
    await user.click(within(partly).getByRole("button", { name: "Change my answer" }));
    expect(onAnswers).toHaveBeenCalled();
  });

  it("shows a similar must-have and a guessed one as partly covered, and does not count them as shown", () => {
    renderDone({ final: score(70, [label("r0", "similar"), { ...label("r1", "met"), inferred: true }]) });
    expect(screen.getByRole("heading", { name: "Your CV shows every must-have, 2 of them only in part" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Must-haves" })).getAllByText("Partly covered")).toHaveLength(2);
    expect(screen.getByText("Must-haves shown: 1 of 2 → 0 of 2")).toBeInTheDocument();
  });

  it("shows how the CV stands on each keyword of the ad, which ones tailoring added, and what would raise the match", async () => {
    renderDone({
      base: score(62, [keyword("SQL", "met"), keyword("dbt", "missing"), keyword("Excel", "missing"), keyword("Tableau", "missing")]),
      final: score(80, [label("r0", "met"), label("r1", "met"), keyword("SQL", "met"), keyword("dbt", "met"), { ...keyword("Excel", "partial"), evidence: "Excel" }, keyword("Tableau", "missing")]),
    });
    expect(screen.getByText("Keywords from the ad: 1 of 4 → 2 of 4, plus 1 similar")).toBeInTheDocument();
    const rows = within(await screen.findByRole("list", { name: "Where your CV shows each keyword" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(rows).toEqual(["SQL on your CV", "dbt on your CV added by tailoring", "Excel partly: in your skills", "Tableau not on your CV"]);
    const steps = within(screen.getByRole("region", { name: "Keywords" })).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain("Tableau");
    expect(steps[0]).toContain("Not on your CV.");
    expect(steps[1]).toContain("Excel");
    expect(steps[1]).toContain("Shown only in part.");
    // What the ad asks for, in a few lines.
    expect(within(screen.getByRole("region", { name: "What this job really asks for" })).getByText("Must-haves: Payroll accuracy; Team lead.")).toBeInTheDocument();
  });

  it("says which of the ad's keywords a reworded text gained", async () => {
    const reworded = { ...own, basics: { ...own.basics, summary: "Payroll specialist who runs payroll in SAP for 400 employees." } };
    const mine = { ...own, basics: { ...own.basics, summary: "Payroll specialist who runs salaries for 400 employees." } };
    vi.mocked(getTailored).mockResolvedValue(doc({ summary: { summary: { kept: true, inferred: false, reviewed: false, text: reworded.basics.summary } } },
      { content: reworded, baseSnapshot: mine }));
    renderDone({ final: score(80, [label("r0", "met"), label("r1", "met"), keyword("SAP", "met"), keyword("payroll", "met")]) });
    const summary = within(await screen.findByRole("group", { name: "Summary" }));
    expect(summary.getByText("Now in the ad's words: SAP")).toBeInTheDocument();
  });

  it("offers to change the answers when there were questions", async () => {
    const user = userEvent.setup();
    const onAnswers = vi.fn();
    renderDone({ onAnswers });
    await user.click(screen.getByRole("button", { name: "Change my answers" }));
    expect(onAnswers).toHaveBeenCalled();
  });

  it("a job with no must-haves just says tailoring is done", () => {
    renderDone({ job: null });
    expect(screen.getByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Must-haves" })).toBeNull();
  });

  it("Still to check counts each unreviewed guess and Review them opens the guided review", async () => {
    const user = userEvent.setup();
    vi.mocked(getTailored).mockResolvedValue(doc({ summary: { "summary#0": guess("works abroad"), "summary#1": guess("coaches", true) },
      skills: { "new-skill:BPMN": guess("BPMN") } }));
    const router = renderDone();
    expect(await screen.findByText(/Still to check: 2 AI guesses/)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Review them (about 1 minute)" }));
    expect(router.state.location.pathname + router.state.location.search).toBe("/jobs/one/cv?cv=cv1&review=1");
  });

  it("with 0 guesses the note is hidden", async () => {
    vi.mocked(getTailored).mockResolvedValue(doc({ summary: { "summary#0": guess("works abroad", true) } }));
    renderDone();
    await waitFor(() => expect(getTailored).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText(/Still to check/)).toBeNull();
  });

  it.each([
    ["Change the template", "/jobs/one/cv/export?cv=cv1"],
    ["Keep editing", "/jobs/one/cv?cv=cv1"],
    ["Write a cover letter", "/jobs/one/cv?cv=cv1&tab=letter"],
  ])("%s goes to %s", async (name, to) => {
    const user = userEvent.setup();
    const router = renderDone();
    await user.click(screen.getByRole("link", { name }));
    expect(router.state.location.pathname + router.state.location.search).toBe(to);
  });

  it("lists what the tailoring changed, and an undo is on the CV that is downloaded", async () => {
    const user = userEvent.setup();
    const tailored = doc({ skills: { "new-skill:Zendesk": { kept: true, inferred: false, reviewed: false, text: "Zendesk" } } },
      { content: { ...own, technicalSkills: [...own.technicalSkills, { id: "n1", name: "Zendesk" }] }, template: "classic" });
    const undone = doc({ skills: { "new-skill:Zendesk": { kept: false, inferred: false, reviewed: true, text: "Zendesk" } } }, { version: 3, template: "classic" });
    vi.mocked(getTailored).mockResolvedValue(tailored);
    vi.mocked(reviewItem).mockResolvedValue(undone);
    vi.mocked(exportFile).mockResolvedValue({ name: "Ana Pop - Beta - Payroll Lead.pdf" });
    renderDone();
    const skills = within(await screen.findByRole("group", { name: "Skills" }));
    expect(skills.getByText("Added skill: Zendesk")).toBeInTheDocument();
    await user.click(skills.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Removed: Zendesk")).toBeInTheDocument();
    // The match was worked out before the undo, and the page says so.
    expect(screen.getByText(/The match above is from before your changes here/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check it again on the job's page" })).toHaveAttribute("href", "/jobs/one");

    // The download is the CV as it stands after the undo, in the template saved for it.
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(exportFile).toHaveBeenCalledWith("cv", "pdf", { cv: undone, job, template: "classic" });
    expect(await screen.findByText("Downloaded: Ana Pop - Beta - Payroll Lead.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download Word" }));
    expect(exportFile).toHaveBeenLastCalledWith("cv", "docx", { cv: undone, job, template: "classic" });
  });

  it("says so when the file can't be made, and waits for the CV before offering it", async () => {
    const user = userEvent.setup();
    let arrive!: (cv: TailoredCv) => void;
    vi.mocked(getTailored).mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    vi.mocked(exportFile).mockRejectedValue(new Error("no memory"));
    renderDone();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeDisabled();
    arrive(doc({}));
    await waitFor(() => expect(screen.getByRole("button", { name: "Download PDF" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The file couldn't be created.");
  });

  it("names the parts that couldn't be tailored", () => {
    renderDone({ failed: ["Summary"] });
    expect(screen.getByText("One part couldn't be tailored and stays as you wrote it: Summary.")).toBeInTheDocument();
  });
});

describe("a match that ended lower is explained", () => {
  const texts = ["Payroll accuracy", "Team lead", "German"];
  const before = { ...score(70, [label("r0", "met"), label("r1", "met"), label("r2", "partial"), keyword("SAP", "met")]), requirementTexts: texts };
  const lower = { ...score(64, [label("r0", "met"), label("r1", "partial"), label("r2", "partial"), keyword("SAP", "missing")]), requirementTexts: texts };

  it("names what this CV shows less of than the Base CV did, in the ad's words, and offers the answers", async () => {
    const user = userEvent.setup();
    const onAnswers = vi.fn();
    renderDone({ base: before, final: lower, onAnswers });
    expect(screen.getByText("6 points lower than your base CV.")).toBeInTheDocument();
    const why = screen.getByText(/Why the match is lower/).closest("div")!;
    expect(why).toHaveTextContent("Team lead, SAP");
    expect(why).not.toHaveTextContent("German");
    expect(why).toHaveTextContent("say so in your answers");
    await user.click(within(why).getByRole("button", { name: "Change my answers" }));
    expect(onAnswers).toHaveBeenCalledTimes(1);
  });

  it("without questions to answer, points to the CV itself", () => {
    renderDone({ base: before, final: lower });
    const why = screen.getByText(/Why the match is lower/).closest("div")!;
    expect(why).toHaveTextContent("open the CV and put the words back");
    expect(within(why).queryByRole("button")).toBeNull();
  });

  it("says nothing when the match held or rose, even with one weaker label inside it", () => {
    renderDone({ base: before, final: { ...lower, total: 75 } });
    expect(screen.queryByText(/Why the match is lower/)).toBeNull();
  });
});

describe("what brought the points, the similar pairs, and a match checked again (design 6.12)", () => {
  const ad = { title: "Ops Analyst", company: "Beta", seniority: "unknown", keywords: ["Power BI", "SQL", "Asana", "Excel", "Jira"], requirements: [
    { text: "Payroll accuracy", kind: "must", category: "skill" },
    { text: "English at C1 level", kind: "must", category: "language" },
    { text: "Bachelor's degree in economics", kind: "nice", category: "education" },
    { text: "ACCA certificate", kind: "nice", category: "certification" },
  ] } as unknown as JobExtraction;
  const tag = (ref: string, status: MatchLabel["status"], evidence: string | null = "x", over: Partial<MatchLabel> = {}): MatchLabel =>
    ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence, inferred: false, by: "ai", ...over });
  const on = (labels: MatchLabel[]) => computeMatchScore({ job: ad, labels, cvSeniority: null, keptInferred: new Set() });
  const asks = [tag("r0", "met", "Checked payroll for 400 people"), tag("r1", "met", "English (C1)"), tag("r2", "met"), tag("r3", "met")];
  const words = (status: Partial<Record<string, MatchLabel>>) => ["Power BI", "SQL", "Asana", "Excel", "Jira"].map((word) => status[word] ?? tag(`k:${word}`, "met"));

  /** The final page as TailorFlow holds it: the scores the page passes up come back down as its props. */
  function Live({ base, final, onAnswers }: { base: MatchScore; final: MatchScore; onAnswers?(): void }) {
    const [scores, setScores] = useState({ base, final });
    return <DoneScreen jobId="one" docId="cv1" base={scores.base} final={scores.final} job={ad} onAnswers={onAnswers}
      onScore={(next) => setScores((now) => ({ ...now, final: next }))}
      onScores={(next) => setScores((now) => ({ base: next.base ?? now.base, final: next.tailored ?? now.final }))} />;
  }
  function renderLive(props: { base: MatchScore; final: MatchScore; onAnswers?(): void }) {
    const router = createMemoryRouter([
      { path: "/jobs/:id/tailor", element: <Live {...props} /> },
      { path: "/jobs/:id/cv", element: <p>CV page</p> },
    ], { initialEntries: ["/jobs/one/tailor"] });
    render(<RouterProvider router={router} />);
  }
  const big = () => document.querySelector(".tailor-bigscore")!;

  it("shows each point gained with the line that brings it, three at first and the rest under Show all", async () => {
    const user = userEvent.setup();
    const missing = (word: string) => tag(`k:${word}`, "missing", null);
    const base = on([...asks, ...words({ "Power BI": missing("Power BI"), SQL: missing("SQL"), Asana: missing("Asana"), Excel: missing("Excel") })]);
    const final = on([...asks, ...words({ "Power BI": tag("k:Power BI", "met", "Led the Power BI rollout"), SQL: tag("k:SQL", "met", "SQL reports for payroll"),
      Asana: tag("k:Asana", "met", "Planned sprints in Asana"), Excel: tag("k:Excel", "met", "Excel models") })]);
    renderLive({ base, final });
    const gains = pointsGained(base, final, ad);
    expect(gains).toHaveLength(4);
    const list = screen.getByRole("list", { name: "What brought the points" });
    const rows = () => within(list).getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain(`+${gains[0]!.points}`);
    expect(rows()[0]).toContain("Power BI");
    expect(rows()[0]).toContain("Led the Power BI rollout");
    await user.click(screen.getByRole("button", { name: "Show all (4)" }));
    expect(rows()).toHaveLength(4);
    expect(rows()[3]).toContain("Excel models");
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("lists each similar pair once with Not similar: a press keeps the person's word and shows the match as it counts now", async () => {
    const user = userEvent.setup();
    const asana = tag("k:Asana", "similar", "Planned sprints in Trello", { cvTerm: "Trello", jobTerm: "Asana" });
    const sql = tag("k:SQL", "met", "MySQL reports", { cvTerm: "MySQL", jobTerm: "SQL" });
    const base = on([...asks, ...words({ Asana: asana, "Power BI": tag("k:Power BI", "missing", null) })]);
    // Asana is named by a requirement's label too; Jira's pair was turned down before, so it counts for nothing.
    const final = on([...asks.slice(0, 3), { ...asana, ref: "r3", kind: "requirement" },
      ...words({ Asana: asana, SQL: sql, Jira: tag("k:Jira", "missing", null, { cvTerm: "Trello", jobTerm: "Jira" }) })]);
    const unrelated = (score: MatchScore) => on(score.labels.map((item) => (item.jobTerm === "Asana" ? { ...item, status: "missing" as const } : item)));
    const answer: JobScore = { base: unrelated(base), tailored: unrelated(final), tailoredCvId: "cv1", stale: false, hasTailoredCv: true };
    expect(answer.tailored!.total).toBeLessThan(final.total!);
    vi.mocked(rejectSimilar).mockResolvedValue(answer);
    renderLive({ base, final });
    const pairs = () => within(screen.getByRole("list", { name: "Similar things" }));
    expect(pairs().getAllByRole("listitem")).toHaveLength(2);
    expect(pairs().getByText("SQL ↔ MySQL")).toBeInTheDocument();
    const row = pairs().getByText("Asana ↔ Trello").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Not similar" }));
    expect(rejectSimilar).toHaveBeenCalledWith("one", { cvTerm: "Trello", jobTerm: "Asana" }, "cv1");
    await waitFor(() => expect(big().querySelector("b")).toHaveTextContent(String(answer.tailored!.total)));
    expect(pairs().queryByText("Asana ↔ Trello")).toBeNull();
  });

  it("says so when Not similar can't be saved, and leaves the match as it was", async () => {
    const user = userEvent.setup();
    const final = on([...asks, ...words({ Asana: tag("k:Asana", "similar", "Trello boards", { cvTerm: "Trello", jobTerm: "Asana" }) })]);
    vi.mocked(rejectSimilar).mockRejectedValue(new Error("offline"));
    renderLive({ base: final, final });
    await user.click(screen.getByRole("button", { name: "Not similar" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't save. Try again.");
    expect(big()).toHaveTextContent(String(final.total));
    expect(screen.getByRole("button", { name: "Not similar" })).toBeEnabled();
  });

  it("groups what is still missing by where it is fixed: languages, studies and certificates link to that part of the CV", async () => {
    const user = userEvent.setup();
    const onAnswers = vi.fn();
    const final = on([tag("r0", "partial", "Checked payroll"), tag("r1", "missing", null), tag("r2", "missing", null), tag("r3", "missing", null),
      ...words({ Jira: tag("k:Jira", "missing", null) })]);
    renderLive({ base: final, final, onAnswers });
    const group = async (name: string) => within(await screen.findByRole("region", { name }));
    const languages = await group("Languages");
    expect(languages.getByText("English at C1 level")).toBeInTheDocument();
    expect(languages.getByRole("link", { name: "Open Languages in your CV" })).toHaveAttribute("href", "/jobs/one/cv?cv=cv1&section=languages");
    const studies = await group("Studies and certificates");
    expect(studies.getByRole("link", { name: "Open Education in your CV" })).toHaveAttribute("href", "/jobs/one/cv?cv=cv1&section=education");
    expect(studies.getByRole("link", { name: "Open Certifications in your CV" })).toHaveAttribute("href", "/jobs/one/cv?cv=cv1&section=certifications");
    const skills = await group("Skills and experience");
    expect(skills.getByText("Payroll accuracy")).toBeInTheDocument();
    expect(skills.queryByRole("link")).toBeNull();
    await user.click(skills.getByRole("button", { name: "Change my answers" }));
    expect(onAnswers).toHaveBeenCalledTimes(1);
    expect((await group("Keywords")).getByText("Jira")).toBeInTheDocument();
  });

  it("a decision on the page that comes back with a fresh score shows it, and no longer calls the match old", async () => {
    const user = userEvent.setup();
    const final = on([...asks, ...words({ Excel: tag("k:Excel", "missing", null) })]);
    const fresher = on([...asks, ...words({ Excel: tag("k:Excel", "missing", null), Asana: tag("k:Asana", "missing", null) })]);
    const added = { "new-skill:Asana": { kept: true, inferred: false, reviewed: false, text: "Asana" } };
    vi.mocked(getTailored).mockResolvedValue(doc({ skills: added }, { content: { ...own, technicalSkills: [...own.technicalSkills, { id: "n1", name: "Asana" }] } }));
    vi.mocked(reviewItem).mockResolvedValue({ ...doc({ skills: { "new-skill:Asana": { ...added["new-skill:Asana"], kept: false, reviewed: true } } }, { version: 3 }),
      score: fresher, scoreStale: false });
    renderLive({ base: final, final });
    const skills = within(await screen.findByRole("group", { name: "Skills" }));
    await user.click(skills.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(big().querySelector("b")).toHaveTextContent(String(fresher.total)));
    expect(big().querySelector("s")).toHaveTextContent(String(final.total));
    expect(screen.queryByText(/The match above is from before your changes here/)).toBeNull();
  });

  it("shows only the new number, and says it was recalculated, when the base match was read under the old rule", () => {
    const final = on([...asks, ...words({})]);
    renderLive({ base: score(62, []), final });
    expect(big().querySelector("s")).toBeNull();
    expect(big()).toHaveTextContent(String(final.total));
    expect(screen.getByText("Recalculated with the new rule")).toBeInTheDocument();
    expect(screen.queryByText(/points? (better|lower) than your base CV/)).toBeNull();
    expect(screen.queryByText("What moved it")).toBeNull();
  });

  it("checks a tailored match read under the old rule again, once, then compares the two and says it was recalculated", async () => {
    const base = on([...asks, ...words({ "Power BI": tag("k:Power BI", "missing", null) })]);
    const checked = on([...asks, ...words({ "Power BI": tag("k:Power BI", "met", "Led the Power BI rollout") })]);
    vi.mocked(recheckScore).mockResolvedValue({ base, tailored: checked, tailoredCvId: "cv1", stale: false, hasTailoredCv: true });
    renderLive({ base, final: score(70, []) });
    expect(big().querySelector("s")).toBeNull();
    expect(big()).toHaveTextContent("70");
    await waitFor(() => expect(big().querySelector("b")).toHaveTextContent(String(checked.total)));
    expect(big().querySelector("s")).toHaveTextContent(String(base.total));
    expect(screen.getByText("Recalculated with the new rule")).toBeInTheDocument();
    expect(recheckScore).toHaveBeenCalledTimes(1);
  });
});
