import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { emptyCv, type Answer, type MatchLabel, type MatchScore, type TailoredCv, type TailorQuestion, type TailorRun, type TailorSection } from "@resumora/shared";

vi.mock("./tailor-api.ts", () => ({
  startTailoring: vi.fn(), getRun: vi.fn(), getScores: vi.fn(), askGaps: vi.fn(), sendAnswers: vi.fn(), prepareRun: vi.fn(), writeStep: vi.fn(), finishRun: vi.fn(),
  getSteering: vi.fn(), changeSteering: vi.fn(), getToneExamples: vi.fn(), preparedQuestions: vi.fn(),
}));
vi.mock("../jobs/jobs-api.ts", () => ({ getJob: vi.fn(), scoreJob: vi.fn() }));
vi.mock("../cv/enrich/useVoice.ts", () => ({ useVoice: vi.fn() }));
vi.mock("../cv/cv-api.ts", () => ({ getCv: vi.fn() }));
vi.mock("./tailored-api.ts", () => ({ getTailored: vi.fn(), reviewItem: vi.fn() }));
vi.mock("./fit-run.ts", () => ({ fitRun: vi.fn(async () => {}) }));
import { getCv } from "../cv/cv-api.ts";
import { useVoice } from "../cv/enrich/useVoice.ts";
import { getJob, scoreJob } from "../jobs/jobs-api.ts";
import { askGaps, changeSteering, finishRun, getScores, getSteering, getToneExamples, prepareRun, sendAnswers, startTailoring, writeStep } from "./tailor-api.ts";
import { getTailored } from "./tailored-api.ts";
import { TailorFlow } from "./TailorFlow.tsx";

const at = "2026-12-02T10:00:00Z";
const role = (id: string, title: string, company: string) => ({
  id, company, title, location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [], bullets: [{ id: `${id}-b1`, text: "Made weekly reports" }],
});
const cv = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, fullName: "Ana Pop", summary: "Analyst." },
  experience: [role("r1", "Business Analyst", "Emedi"), role("r2", "Intern", "Acme")] };
const sections: TailorSection[] = ["experience", "summary"];
const makeRun = (over: Partial<TailorRun> = {}): TailorRun => ({
  id: "run1", userId: "u1", jobId: "one", tailoredCvId: "cv1", kind: "tailor", sections, status: "running", currentSection: "experience",
  questions: null, answers: null, proposals: null, errorCode: null, roleOrder: ["r1", "r2"], currentRoleId: "r1", createdAt: at, updatedAt: at, ...over,
});
const done = (over: Partial<TailorRun> = {}) => makeRun({ status: "done", currentSection: null, currentRoleId: null, ...over });
const zendeskLabel = (status: MatchLabel["status"]): MatchLabel => ({ ref: "k:Zendesk", kind: "keyword", status, evidence: status === "missing" ? null : "Zendesk", inferred: false });
const score = (total: number, labels: MatchLabel[] = []): MatchScore => ({ policy: "match/2", total, band: "fair", capped: false, labels,
  parts: { requirements: null, keywords: null, seniority: null, langEdu: null } });
const gap = (id: string, skill: string, over: Partial<TailorQuestion> = {}): TailorQuestion => ({
  id, section: "experience", roleId: null, text: `Did you use ${skill}?`, kind: "skill", options: [], reason: `The ad asks for ${skill}.`, gap: `k:${skill}`, skill, scope: "all", ...over,
});
const kissflow = gap("q1", "KissFlow");
const zendesk = gap("q2", "Zendesk", { supplement: true });
const fell = [{ ref: "k:Zendesk", kind: "keyword" as const, text: "Zendesk" }];
const tailored = { id: "cv1", version: 2, language: "en", template: "modern", coverLetter: null, content: cv, baseSnapshot: cv, review: {} } as unknown as TailoredCv;

function renderFlow() {
  const router = createMemoryRouter([
    { path: "/jobs/:id/tailor", element: <TailorFlow /> },
    { path: "/jobs/:id/cv", element: <p>Tailored CV page</p> },
    { path: "/jobs/:id", element: <p>Job page</p> },
  ], { initialEntries: ["/jobs/one/tailor"] });
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(useVoice).mockReturnValue({ state: "unavailable", count: null, connecting: false, partial: "", partialWords: [], seconds: 0,
    interrupted: false, start: vi.fn(), stop: vi.fn(), onFinal: vi.fn() });
  vi.mocked(getScores).mockResolvedValue({ base: score(62, [zendeskLabel("met")]), tailored: null });
  vi.mocked(startTailoring).mockResolvedValue({ run: makeRun(), language: "en" });
  vi.mocked(getJob).mockRejectedValue(new Error("offline"));
  vi.mocked(scoreJob).mockResolvedValue({ base: null, tailored: null, tailoredCvId: null, stale: false, hasTailoredCv: false });
  vi.mocked(getCv).mockResolvedValue({ content: cv, version: 1, updatedAt: at } as Awaited<ReturnType<typeof getCv>>);
  vi.mocked(getTailored).mockResolvedValue(tailored);
  vi.mocked(getToneExamples).mockRejectedValue(new Error("offline"));
  // The first screen has nothing to ask; after the wait, what fell is asked about.
  vi.mocked(askGaps).mockImplementation(async (_id, supplement) => (supplement ? [zendesk] : []));
  vi.mocked(sendAnswers).mockResolvedValue(undefined);
  vi.mocked(prepareRun).mockResolvedValue({ translated: false, flagged: 0 });
  vi.mocked(writeStep).mockResolvedValue({ changed: 1, removed: 0 });
  vi.mocked(getSteering).mockResolvedValue({});
  // The tailored CV lost the words that showed Zendesk: the match ends 7 points lower.
  vi.mocked(finishRun).mockImplementation(async (id) => ({ run: done({ id }), score: score(55, [zendeskLabel("missing")]), fell }));
});

describe("a match that ends lower than with the Base CV", () => {
  it("asks about exactly what fell, tailors again with the answer, and does not ask a second time", async () => {
    const user = userEvent.setup();
    renderFlow();

    expect(await screen.findByRole("heading", { name: "Your match came out lower: 62 → 55" })).toBeInTheDocument();
    expect(askGaps).toHaveBeenLastCalledWith("run1", true);
    expect(screen.getByText(/The tailored CV shows less of what is below than your base CV did/)).toBeInTheDocument();
    // Nothing was edited yet, so the warning about starting over is not shown.
    expect(screen.queryByText(/Anything you undid or edited since starts over/)).toBeNull();

    // The answer restarts the tailoring from the person's own wording, in a run that carries the questions over.
    const second = makeRun({ id: "run2", questions: [kissflow, zendesk] });
    vi.mocked(changeSteering).mockResolvedValue({ run: second });
    vi.mocked(finishRun).mockImplementation(async (id) => ({ run: done({ id, questions: [kissflow, zendesk] }), score: score(60, [zendeskLabel("partial")]), fell }));
    await user.click(within(screen.getByRole("group", { name: "Did you use Zendesk?" })).getByRole("button", { name: /Intern/ }));
    await user.click(screen.getByRole("button", { name: "Tailor it again" }));

    expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(changeSteering).toHaveBeenCalledWith("run1", {});
    const answer: Answer = { questionId: "q2", value: "Yes", via: "option", use: "used", roleIds: ["r2"] };
    expect(sendAnswers).toHaveBeenCalledWith("run2", [answer]);
    expect(finishRun).toHaveBeenLastCalledWith("run2");
    // Still lower, but this run already asked: the final page says what fell instead.
    expect(vi.mocked(askGaps).mock.calls.filter(([, supplement]) => supplement)).toHaveLength(1);
    expect(screen.getByText(/Why the match is lower/).closest("div")).toHaveTextContent("Zendesk");
  });

  it("can be skipped: the final page then names what fell and offers the answers", async () => {
    const user = userEvent.setup();
    renderFlow();
    await user.click(await screen.findByRole("button", { name: "Skip, show the result" }));
    expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(changeSteering).not.toHaveBeenCalled();
    const why = screen.getByText(/Why the match is lower/).closest("div")!;
    expect(why).toHaveTextContent("Zendesk");
    // The questions asked after the wait can be answered later, from the final page.
    await user.click(within(why).getByRole("button", { name: "Change my answers" }));
    expect(await screen.findByRole("group", { name: "Did you use Zendesk?" })).toBeInTheDocument();
  });

  it("with nothing ticked, tailoring again would change nothing: it goes to the result", async () => {
    const user = userEvent.setup();
    renderFlow();
    const row = within(await screen.findByRole("group", { name: "Did you use Zendesk?" }));
    await user.click(row.getByRole("button", { name: "No" }));
    await user.click(screen.getByRole("button", { name: "Tailor it again" }));
    expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(changeSteering).not.toHaveBeenCalled();
    expect(finishRun).toHaveBeenCalledTimes(1);
  });

  describe("asked about a language or a certificate", () => {
    const german = gap("q3", "German", { supplement: true, kind: "level", text: "German", language: "German", options: ["A1", "A2", "B1", "B2", "C1", "C2"], gap: "r0" });
    const pmp = gap("q4", "PMP", { supplement: true, kind: "holds", text: "PMP", gap: "r1" });
    const no = (questionId: string): Answer => ({ questionId, value: "No", via: "option", use: "none" });
    /** The second run, which the answers start, ends with a match that did not fall. */
    const again = () => {
      vi.mocked(changeSteering).mockResolvedValue({ run: makeRun({ id: "run2", questions: [german, pmp] }) });
      vi.mocked(finishRun).mockImplementation(async (id) => ({ run: done({ id, questions: [german, pmp] }), score: score(64, [zendeskLabel("met")]), fell: [] }));
    };
    beforeEach(() => vi.mocked(askGaps).mockImplementation(async (_id, supplement) => (supplement ? [german, pmp] : [])));

    it("a language's level alone counts as something new: the CV is tailored again", async () => {
      const user = userEvent.setup();
      renderFlow();
      const level = within(await screen.findByRole("group", { name: "German: what is your level?" }));
      again();
      await user.click(level.getByRole("button", { name: "B2" }));
      await user.click(within(screen.getByRole("group", { name: "Do you hold PMP?" })).getByRole("button", { name: "No" }));
      await user.click(screen.getByRole("button", { name: "Tailor it again" }));
      expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
      expect(sendAnswers).toHaveBeenCalledWith("run2", [{ questionId: "q3", value: "B2", via: "option" }, no("q4")]);
      expect(finishRun).toHaveBeenLastCalledWith("run2");
    });

    it("a certificate held counts too", async () => {
      const user = userEvent.setup();
      renderFlow();
      const held = within(await screen.findByRole("group", { name: "Do you hold PMP?" }));
      again();
      await user.click(held.getByRole("button", { name: "Yes" }));
      await user.click(screen.getByRole("button", { name: "Tailor it again" }));
      expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
      expect(sendAnswers).toHaveBeenCalledWith("run2", [{ questionId: "q3", value: null, via: "skip" }, { questionId: "q4", value: "Yes", via: "option" }]);
    });

    it("a no and a row left untouched are nothing new: it goes to the result", async () => {
      const user = userEvent.setup();
      renderFlow();
      const level = within(await screen.findByRole("group", { name: "German: what is your level?" }));
      await user.click(level.getByRole("button", { name: "I don't speak it" }));
      await user.click(screen.getByRole("button", { name: "Tailor it again" }));
      expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
      expect(changeSteering).not.toHaveBeenCalled();
      expect(sendAnswers).not.toHaveBeenCalled();
      expect(finishRun).toHaveBeenCalledTimes(1);
    });
  });

  it("never blocks the result: no question to ask, or the ask failing, ends on the final page", async () => {
    vi.mocked(askGaps).mockImplementation(async (_id, supplement) => { if (supplement) throw new Error("offline"); return []; });
    renderFlow();
    expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(screen.getByText(/Why the match is lower/).closest("div")).toHaveTextContent("Zendesk");
  });

  it("a match that did not fall asks nothing more", async () => {
    vi.mocked(finishRun).mockImplementation(async (id) => ({ run: done({ id }), score: score(81, [zendeskLabel("met")]), fell: [] }));
    renderFlow();
    expect(await screen.findByRole("heading", { name: "Tailoring is done" })).toBeInTheDocument();
    expect(vi.mocked(askGaps).mock.calls.filter(([, supplement]) => supplement)).toHaveLength(0);
    expect(screen.queryByText(/Why the match is lower/)).toBeNull();
  });
});
