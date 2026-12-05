import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { emptyCv, type CvContent, type Experience, type RoleResult } from "@resumora/shared";
import type { RoleScoreState } from "./enrich/useRoleScores.ts";

const account = vi.hoisted(() => ({
  getPreferences: vi.fn(),
  savePreferences: vi.fn(),
  preferencesKey: (id: string | undefined) => ["account", "preferences", id ?? "signed-out"] as const,
}));
vi.mock("../account/account-api.ts", () => account);
vi.mock("../auth/AuthProvider.tsx", () => ({ useAuth: () => ({ loading: false, session: { user: { id: "u1" } } }) }));

import { CvFacts, isBlankCv, useStartTemplate } from "./CvFacts.tsx";

const role = (id: string): Experience => ({
  id, company: "Acme", title: `Role ${id}`, location: "", startDate: "2020", endDate: "", current: true, description: "",
  bullets: [{ id: `${id}-b`, text: "Did things." }], notes: [],
});
const ready = (score: number): RoleScoreState => ({
  state: "ready",
  result: { roleId: "x", policy: "p", fingerprint: "x", score, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false } satisfies RoleResult,
});
const cv: CvContent = { ...emptyCv(), experience: [role("a"), role("b"), role("c")] };

function Host({ scores }: { scores: Map<string, RoleScoreState> }) {
  const start = useStartTemplate(true);
  return <CvFacts cv={cv} scores={scores} template={start.template} onTemplate={start.choose} templateFailed={start.failed} />;
}
const show = (scores: Map<string, RoleScoreState>) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Host scores={scores} /></QueryClientProvider>,
);

beforeEach(() => {
  vi.resetAllMocks();
  account.getPreferences.mockResolvedValue({ displayName: null, defaultTemplate: "modern", tailoringLanguage: "job" });
});

describe("the facts beside the base CV", () => {
  it("shows the CV's strength as the weighted average of its scored roles, and how many still have questions", async () => {
    show(new Map([["a", ready(90)], ["b", ready(60)], ["c", ready(72)]]));
    // The most recent role counts 3 times, the next twice, the rest once: (90×3 + 60×2 + 72) / 6.
    expect(screen.getByText("77")).toBeInTheDocument();
    expect(screen.getByText("2 roles still have questions waiting.")).toBeInTheDocument();
    expect(screen.getByText("English")).toBeInTheDocument();
  });

  it("under score/16 counts a role as waiting while its analysis has questions, whatever its number", () => {
    const analysed = (score: number, questions: number): RoleScoreState => {
      const base = ready(score).result!;
      const q = { id: "q1", lineId: "x", reason: "", topic: "t", text: "T?", gain: 10, parts: [] };
      return { state: "ready", result: { ...base, analysis: { lines: [], marks: base.analysis?.marks as never, questions: Array.from({ length: questions }, () => q) } } };
    };
    show(new Map([["a", analysed(90, 1)], ["b", analysed(60, 0)], ["c", analysed(72, 0)]]));
    expect(screen.getByText("1 role still has questions waiting.")).toBeInTheDocument();
  });

  it("says so when every role reads clearly, and when nothing is scored yet", () => {
    const view = show(new Map([["a", ready(90)], ["b", ready(80)], ["c", ready(85)]]));
    expect(screen.getByText("Every role reads clearly.")).toBeInTheDocument();
    view.unmount();
    show(new Map([["a", { state: "scoring" }]]));
    expect(screen.getByText("The score appears once your roles are saved.")).toBeInTheDocument();
  });

  it("shows the template the person's CVs start with, and saves another choice as their preference", async () => {
    account.savePreferences.mockResolvedValue({ displayName: null, defaultTemplate: "compact", tailoringLanguage: "job" });
    show(new Map());
    const select = screen.getByRole("combobox", { name: "Template" });
    await waitFor(() => expect(select).toHaveValue("modern"));
    await userEvent.selectOptions(select, "compact");
    expect(account.savePreferences).toHaveBeenCalledWith({ defaultTemplate: "compact" });
    await waitFor(() => expect(select).toHaveValue("compact"));
  });

  it("says when the template could not be saved, and keeps the saved one", async () => {
    account.savePreferences.mockRejectedValue(new Error("down"));
    show(new Map());
    const select = screen.getByRole("combobox", { name: "Template" });
    await waitFor(() => expect(select).toHaveValue("modern"));
    await userEvent.selectOptions(select, "compact");
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save the template. Choose it again.");
    expect(select).toHaveValue("modern");
  });
});

describe("projects leave the CV strength", () => {
  const project = (id: string) => ({ ...role(id), url: "" });
  const showCv = (content: CvContent, scores: Map<string, RoleScoreState>) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CvFacts cv={content} scores={scores} template="modern" onTemplate={() => {}} templateFailed={false} />
    </QueryClientProvider>,
  );

  it("counts only the role: a project with an old stored score changes neither the strength nor the waiting count", () => {
    showCv({ ...emptyCv(), experience: [role("a")], projects: [project("p")] }, new Map([["a", ready(70)], ["p", ready(20)]]));
    expect(screen.getByText("70")).toBeInTheDocument();
    expect(screen.getByText("1 role still has questions waiting.")).toBeInTheDocument();
  });

  it("shows no strength for a CV with only projects", () => {
    showCv({ ...emptyCv(), projects: [project("p")] }, new Map([["p", ready(60)]]));
    expect(screen.getByText("–")).toBeInTheDocument();
    expect(screen.getByText("The score appears once your roles are saved.")).toBeInTheDocument();
  });
});

describe("isBlankCv", () => {
  it("is true only for a CV with no name, summary or entries", () => {
    expect(isBlankCv(emptyCv())).toBe(true);
    expect(isBlankCv({ ...emptyCv(), basics: { ...emptyCv().basics, fullName: "Ana" } })).toBe(false);
    expect(isBlankCv(cv)).toBe(false);
    expect(isBlankCv({ ...emptyCv(), technicalSkills: [{ id: "s", name: "SQL" }] })).toBe(false);
    expect(isBlankCv({ ...emptyCv(), basics: { ...emptyCv().basics, email: "ana@example.com" } })).toBe(false);
    expect(isBlankCv({ ...emptyCv(), interests: [{ id: "i", name: "Chess" }] })).toBe(false);
  });

  // Owner review, point 5: the waiting roles are named, each with its own way into its questions.
  it("lists the roles that still have questions, with an Answer button each", async () => {
    const onAnswer = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CvFacts cv={cv} scores={new Map([["a", ready(90)], ["b", ready(60)], ["c", ready(72)]])} template="classic" onTemplate={() => {}} templateFailed={false} onAnswer={onAnswer} />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "Answer the questions for Role a" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Answer the questions for Role c" }));
    expect(onAnswer).toHaveBeenCalledWith("c");
  });
});
