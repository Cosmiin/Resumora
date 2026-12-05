import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { emptyCv, fingerprint, type CvContent, type ImportResponse } from "@resumora/shared";
import { ApiClientError } from "../lib/api-error.ts";

const cvApi = vi.hoisted(() => ({ getCv: vi.fn(), saveCv: vi.fn(), listHistory: vi.fn(), getHistoryItem: vi.fn(), restoreHistory: vi.fn() }));
vi.mock("../cv/cv-api.ts", () => cvApi);
const importsApi = vi.hoisted(() => ({ startImport: vi.fn(), getImport: vi.fn(), applyImport: vi.fn() }));
vi.mock("./imports-api.ts", () => importsApi);

// Scores ask the API in the background; keep them quiet and off the network.
const enrichApi = vi.hoisted(() => ({
  getScores: vi.fn(async () => []),
  scoreRole: vi.fn(() => new Promise(() => {})),
  scoreAhead: vi.fn(() => new Promise(() => {})),
  suggestTools: vi.fn(() => new Promise(() => {})),
  createVoiceSession: vi.fn(),
  streamRewrite: vi.fn(),
  getSkillSuggestions: vi.fn(),
}));
vi.mock("../cv/enrich/enrich-api.ts", () => enrichApi);

import { CvPage } from "../cv/CvPage.tsx";

const named = (fullName: string): CvContent => ({ ...emptyCv(), basics: { ...emptyCv().basics, fullName } });
const imported: CvContent = {
  ...named("Ana Popescu"),
  basics: { ...named("Ana Popescu").basics, titles: ["Senior Product Manager"] },
  experience: [
    { id: "e1", company: "Acme SRL", title: "Product Manager", location: "", startDate: "2019", endDate: "2024-03", current: false, description: "Owned onboarding.", bullets: [{ id: "b1", text: "Led the redesign." }], notes: [] },
  ],
  technicalSkills: [{ id: "s1", name: "SQL" }],
  professionalSkills: [{ id: "s2", name: "Team leadership" }],
  unclearSkills: [{ id: "s3", name: "Management" }],
  custom: [{ id: "c1", title: "Volunteering", details: "Red Cross" }],
};
const imp = (status: ImportResponse["status"], extra: Partial<ImportResponse> = {}): ImportResponse => ({
  id: "imp-1", status, fileName: "cv.pdf", error: null, result: null, createdAt: "2026-11-04T10:00:00Z", ...extra,
});
const ready = imp("ready", { result: { content: imported, warnings: ["Check the dates of Acme SRL."], sourceHeadings: [], unsourcedLines: [], isScan: false } });
const pdf = () => new File(["%PDF-1.4 test"], "cv.pdf", { type: "application/pdf" });

const summaryOf = (dialog: HTMLElement) => within(within(dialog).getByRole("complementary", { name: "We organized your CV" }));
/** Uses the import and goes to the CV page (the other button goes on into the questions). */
const useThisCv = (dialog: HTMLElement) => within(dialog).findByRole("button", { name: "Skip for now" });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CvPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  user = userEvent.setup({ applyAccept: false, advanceTimers: vi.advanceTimersByTime });
  cvApi.getCv.mockResolvedValue({ content: named("Current"), version: 3, updatedAt: "2026-11-04T10:00:00Z" });
  cvApi.saveCv.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:01:00Z" });
  // Scoring ahead is a head start: by default it fails (silently), so the import screen does not wait for a score.
  enrichApi.scoreAhead.mockRejectedValue(new Error("offline"));
  importsApi.startImport.mockResolvedValue(imp("queued"));
});
afterEach(() => vi.useRealTimers());

async function chooseFile(file: File) {
  await user.upload(await screen.findByLabelText("Choose a CV file"), file);
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("CV import", () => {
  it("rejects a .png before uploading", async () => {
    renderPage();
    await chooseFile(new File(["x"], "photo.png", { type: "image/png" }));
    expect(await screen.findByText("Upload your CV as a PDF or Word (.docx) file.")).toBeInTheDocument();
    expect(importsApi.startImport).not.toHaveBeenCalled();
  });

  it("rejects a file over 5 MB before uploading", async () => {
    renderPage();
    await chooseFile(new File([new Uint8Array(5 * 1024 * 1024 + 1)], "cv.pdf"));
    expect(await screen.findByText("This file is too large. The limit is 5 MB.")).toBeInTheDocument();
    expect(importsApi.startImport).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the upload is refused", async () => {
    importsApi.startImport.mockRejectedValue(new ApiClientError(429, "import_limit", "You can import up to 1000 CVs per day."));
    renderPage();
    await chooseFile(pdf());
    expect(await screen.findByText("You can import up to 1000 CVs per day.")).toBeInTheDocument();
  });

  it("waits on a progress screen: the CV is read, then its roles are scored, then the result shows with the score", async () => {
    const print = fingerprint(imported.experience[0]!, imported.locale);
    let finish!: (r: unknown) => void;
    enrichApi.scoreAhead.mockImplementation(() => new Promise((res) => (finish = res)) as never);
    importsApi.getImport.mockResolvedValueOnce(imp("processing")).mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    const stepState = (name: string) => within(dialog).getByText(name).closest("li")!.className;
    expect(within(dialog).getByRole("progressbar", { name: "Progress" })).toBeInTheDocument();
    expect(stepState("CV uploaded")).toContain("is-done");
    expect(stepState("Reading it and sorting it into sections")).toContain("is-active");
    expect(stepState("Scoring each role")).toContain("is-todo");

    await advance(2000);
    await waitFor(() => expect(stepState("Scoring each role")).toContain("is-active"));
    expect(stepState("Reading it and sorting it into sections")).toContain("is-done");
    expect(within(dialog).queryByRole("heading", { name: "We found 1 role" })).toBeNull();

    await act(async () => finish({ roleId: "e1", policy: "score/8", fingerprint: print, score: 80, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false }));
    expect(await within(dialog).findByRole("heading", { name: "We found 1 role" })).toBeInTheDocument();
    expect(within(dialog).getByText("Your CV: 80")).toBeInTheDocument();
    expect(within(dialog).queryByRole("progressbar")).toBeNull();
  });

  it("explains the score: what holds it back, what each is worth and the step that works on it", async () => {
    const print = fingerprint(imported.experience[0]!, imported.locale);
    const coverage = {
      score: 50,
      marks: { actions: "shown", tools: "applies", results: "applies", scale: "shown", leadership: "na", seniority: "na", people: "na", domain: "na" },
      shape: { amount: false, repeats: true, order: false },
    };
    enrichApi.scoreAhead.mockResolvedValue({
      roleId: "e1", policy: "score/12", fingerprint: print, score: 58, lines: 80, coverage, nextStep: null, questions: [], roleQuestions: [], thin: true,
      bullets: [{ id: "b1", score: 80, contribution: "specific", clarity: "specific", specificity: "specific", impact: "missing", concise: "specific", issue: "impact", tip: null, question: null }],
    } as never);
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByText("Your CV: 58")).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "What will raise your score" })).toBeInTheDocument();
    const rows = within(dialog).getAllByRole("listitem").filter((li) => li.closest(".import-lifts"));
    // No result: 20 × 0.6 on the line, and 10 for Results not on the page. No tools named: 10.
    expect(rows.map((r) => r.textContent)).toEqual([
      "No line shows a result, like a number or what changed.+22 pointsStep: Questions",
      "No role names the tools you used.+10 pointsStep: Lines & tools",
    ]);
  });

  it("shows the result without a score when scoring the roles fails", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByRole("heading", { name: "We found 1 role" })).toBeInTheDocument();
    expect(within(dialog).queryByText(/Your CV:/)).toBeNull();
  });

  it("shows progress then the review", async () => {
    importsApi.getImport.mockResolvedValueOnce(imp("queued")).mockResolvedValueOnce(imp("processing")).mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(within(dialog).getByText("Reading your CV…")).toBeInTheDocument();

    await advance(2000);
    await advance(2000);
    expect(await within(dialog).findByRole("heading", { name: "We found 1 role" })).toBeInTheDocument();
    // No list of the roles found: the name shows only on the full page under "Something is wrong or missing".
    expect(within(dialog).getAllByText("Ana Popescu")).toHaveLength(1);
    expect(within(dialog).queryByText("2019 – Mar 2024, 1 bullet")).toBeNull();
    // The next steps no longer mention the companies.
    expect(within(dialog).getByText("First you check them: where it helps, we propose merging lines about the same work. Then, for your 2 most recent roles, we ask you a few questions (at most 4 per role), write the role and you approve it. You can pick the older roles at the end.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/companies/)).toBeNull();
    expect(within(dialog).getByText("Senior Product Manager")).toBeInTheDocument();
    expect(within(dialog).getByText("Check the dates of Acme SRL.")).toBeInTheDocument();
    expect(within(dialog).getByText("Led the redesign.")).toBeInTheDocument();
    expect(within(dialog).getByText("Red Cross")).toBeInTheDocument();
    expect(within(dialog).getByText("Your current CV is kept in History, so you can go back.")).toBeInTheDocument();
    expect(within(dialog).getByText("1 thing to confirm")).toBeInTheDocument();
    expect(summaryOf(dialog).getByText("Roles").nextElementSibling).toHaveTextContent("1");
    expect(summaryOf(dialog).getByText("Skills").nextElementSibling).toHaveTextContent("3");
    const calls = importsApi.getImport.mock.calls.length;
    await advance(6000);
    expect(importsApi.getImport.mock.calls.length).toBe(calls); // stops checking once ready
  });

  it("shows skills to sort in the review", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByText("1 skill to sort")).toBeInTheDocument();
    expect(within(dialog).getAllByText("Management").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("You can sort these right after using the CV.")).toBeInTheDocument();
    expect(within(dialog).getByText("SQL")).toBeInTheDocument();
    expect(within(dialog).getByText("Team leadership")).toBeInTheDocument();
  });

  it("counts roles and pluralises the review summary", async () => {
    const role = imported.experience[0]!;
    const content: CvContent = {
      ...imported,
      experience: [role, { ...role, id: "e2" }, { ...role, id: "e3" }],
      unclearSkills: [{ id: "s3", name: "Management" }, { id: "s4", name: "Budgeting" }],
    };
    importsApi.getImport.mockResolvedValue(imp("ready", { result: { content, warnings: ["A", "B"], sourceHeadings: [], unsourcedLines: [], isScan: false } }));
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByText("2 skills to sort")).toBeInTheDocument();
    expect(within(dialog).getByText("2 things to confirm")).toBeInTheDocument();
    expect(summaryOf(dialog).getByText("Roles").nextElementSibling).toHaveTextContent("3");
  });

  it("counts every filled section of the imported page", async () => {
    const content: CvContent = {
      ...named("Ana Popescu"),
      basics: { ...named("Ana Popescu").basics, summary: "Product manager." },
      experience: imported.experience,
      languages: [{ id: "l1", name: "English", level: "C1" }],
      certifications: [{ id: "k1", name: "PSM I", issuer: "Scrum.org", date: "2022" }],
      projects: [{ id: "p1", title: "Billing", company: "", location: "", startDate: "", endDate: "", current: false, description: "", bullets: [], notes: [], url: "" }],
      custom: [{ id: "c1", title: "Volunteering", details: "" }, { id: "c2", title: "", details: "" }],
    };
    importsApi.getImport.mockResolvedValue(imp("ready", { result: { content, warnings: [], sourceHeadings: [], unsourcedLines: [], isScan: false } }));
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await within(dialog).findByText("PSM I");
    expect(summaryOf(dialog).getByText("Sections").nextElementSibling).toHaveTextContent("6");
  });

  it("keeps the top bar out of reach and returns focus to Import CV", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    const header = (await screen.findByRole("button", { name: "Import CV" })).closest("header")!;
    expect(header.closest("[inert]")).toBeNull();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(header.closest("[inert]")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(header.closest("[inert]")).toBeNull();
    expect(screen.getByRole("button", { name: "Import CV" })).toHaveFocus();
  });

  it("moves focus into the import screen when it opens", async () => {
    importsApi.getImport.mockResolvedValue(imp("queued"));
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("makes the page and its panel inert behind the import screen", async () => {
    importsApi.getImport.mockResolvedValue(imp("queued"));
    renderPage();
    const field = await screen.findByRole("textbox", { name: "Full name" });
    const panel = screen.getByRole("complementary", { name: "Helper panel" });
    expect(field.closest("[inert]")).toBeNull();
    expect(panel.closest("[inert]")).toBeNull();
    await chooseFile(pdf());
    await screen.findByRole("dialog", { name: "Import your CV" });
    expect(field.closest("[inert]")).not.toBeNull();
    expect(panel.closest("[inert]")).not.toBeNull();
  });

  it("shows the not-a-CV message", async () => {
    importsApi.getImport.mockResolvedValue(
      imp("failed", { error: { code: "not_a_cv", message: "This doesn't look like a CV. Upload your CV as PDF or Word." } }),
    );
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByText("This doesn't look like a CV. Upload your CV as PDF or Word.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Skip for now" })).not.toBeInTheDocument();
  });

  it("applies and replaces the editor content", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await user.click(await useThisCv(dialog));

    expect(importsApi.applyImport).toHaveBeenCalledWith("imp-1", 3);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "Full name" })).toHaveValue("Ana Popescu");
    expect(screen.getByRole("textbox", { name: "Title 1" })).toHaveValue("Senior Product Manager");
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("waits for pending saves before applying", async () => {
    let finishSave!: (v: { version: number; updatedAt: string }) => void;
    cvApi.saveCv.mockReturnValue(new Promise((resolve) => (finishSave = resolve)));
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 5, updatedAt: "2026-11-04T10:05:00Z" });
    renderPage();
    await user.type(await screen.findByRole("textbox", { name: "Full name" }), "!");
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    const useIt = await useThisCv(dialog);
    expect(useIt).toBeDisabled();
    expect(within(dialog).getByText("Saving your changes first…")).toBeInTheDocument();

    await advance(1000); // autosave starts
    await act(async () => finishSave({ version: 4, updatedAt: "2026-11-04T10:01:00Z" }));
    await waitFor(() => expect(useIt).toBeEnabled());
    await user.click(useIt);
    expect(importsApi.applyImport).toHaveBeenCalledWith("imp-1", 4);
  });

  it("conflict on apply shows the conflict banner", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockRejectedValue(
      new ApiClientError(409, "version_conflict", "Saved elsewhere", { current: { version: 9, updatedAt: "2026-11-04T10:09:00Z" } }),
    );
    renderPage();
    await chooseFile(pdf());
    await user.click(await useThisCv(await screen.findByRole("dialog", { name: "Import your CV" })));
    expect(await screen.findByText("This CV was saved in another tab or device.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument();
  });

  it("keeps waiting for a slow import, then stops after 20 minutes", async () => {
    importsApi.getImport.mockResolvedValue(imp("processing"));
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await advance(5 * 60_000);
    expect(within(dialog).getByText("Reading your CV…")).toBeInTheDocument();
    await advance(15 * 60_000);
    expect(await within(dialog).findByText("This is taking longer than expected. Try again.")).toBeInTheDocument();
    const calls = importsApi.getImport.mock.calls.length;
    await advance(10_000);
    expect(importsApi.getImport.mock.calls.length).toBe(calls);
  });

  it("cancel closes without changing the CV", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await within(dialog).findByRole("heading", { name: "We found 1 role" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Full name" })).toHaveValue("Current");
    expect(importsApi.applyImport).not.toHaveBeenCalled();
  });
});

describe("import review: where each heading went", () => {
  const withResult = (content: CvContent, extra: Partial<NonNullable<ImportResponse["result"]>> = {}) =>
    imp("ready", { result: { content, warnings: [], sourceHeadings: [], unsourcedLines: [], isScan: false, ...extra } });
  const open = async () => {
    renderPage();
    await chooseFile(pdf());
    return screen.findByRole("dialog", { name: "Import your CV" });
  };

  it("the review lists each original heading with its category", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult(imported, { sourceHeadings: [{ heading: "EXPERIENȚĂ PROFESIONALĂ", category: "experience" }, { heading: "Volunteering", category: "other" }] }),
    );
    const dialog = await open();
    const table = await within(dialog).findByRole("table");
    expect(within(table).getByText("In your file")).toBeInTheDocument();
    expect(within(table).getByText("Placed in")).toBeInTheDocument();
    const row = within(table).getByText("EXPERIENȚĂ PROFESIONALĂ").closest("tr")!;
    expect(row).toHaveTextContent("Experience");
    expect(row).toHaveTextContent("1");
    expect(within(table).getByText("Volunteering").closest("tr")).toHaveTextContent("Other");
  });

  it("Move to moves an Other section and Apply sends the moved content", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult({ ...imported, custom: [{ id: "c1", title: "Hobby-uri", details: "• Chess\n• Hiking" }] }, { sourceHeadings: [{ heading: "Hobby-uri", category: "other" }] }),
    );
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    cvApi.saveCv.mockResolvedValue({ version: 5, updatedAt: "2026-11-04T10:06:00Z" });
    const dialog = await open();
    await user.selectOptions(await within(dialog).findByRole("combobox", { name: "Move Hobby-uri to" }), "interests");
    expect(within(dialog).getByText("Hobby-uri").closest("tr")).toHaveTextContent("Interests");
    await user.click(await useThisCv(dialog));
    await waitFor(() => expect(cvApi.saveCv).toHaveBeenCalled());
    const [content, version] = cvApi.saveCv.mock.calls.at(-1)!;
    expect(version).toBe(4);
    expect(content.interests.map((i: { name: string }) => i.name)).toEqual(["Chess", "Hiking"]);
    expect(content.custom).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument());
  });

  it("a failed save of the moves keeps the review open, and retry saves only the moves", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult({ ...imported, custom: [{ id: "c1", title: "Hobby-uri", details: "Chess" }] }, { sourceHeadings: [{ heading: "Hobby-uri", category: "other" }] }),
    );
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    cvApi.saveCv.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ version: 5, updatedAt: "2026-11-04T10:06:00Z" });
    const dialog = await open();
    await user.selectOptions(await within(dialog).findByRole("combobox", { name: "Move Hobby-uri to" }), "interests");
    await user.click(await useThisCv(dialog));
    expect(await within(dialog).findByText("Imported, but your moves weren't saved. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Import your CV" })).toBeInTheDocument();
    await user.click(await useThisCv(dialog));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument());
    expect(importsApi.applyImport).toHaveBeenCalledTimes(1);
    expect(cvApi.saveCv.mock.calls.at(-1)![1]).toBe(4);
  });

  it("Move to moves the section with that heading, not the one in the same position", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult(
        { ...imported, custom: [{ id: "c1", title: "Hobbies", details: "Chess" }, { id: "c2", title: "Certificates", details: "AWS" }] },
        { sourceHeadings: [{ heading: "Certificates", category: "other" }, { heading: "Hobbies", category: "other" }] },
      ),
    );
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    cvApi.saveCv.mockResolvedValue({ version: 5, updatedAt: "2026-11-04T10:06:00Z" });
    const dialog = await open();
    await user.selectOptions(await within(dialog).findByRole("combobox", { name: "Move Certificates to" }), "certifications");
    await user.click(await useThisCv(dialog));
    await waitFor(() => expect(cvApi.saveCv).toHaveBeenCalled());
    const [content] = cvApi.saveCv.mock.calls.at(-1)!;
    expect(content.certifications.map((c: { name: string }) => c.name)).toEqual(["AWS"]);
    expect(content.custom.map((c: { title: string }) => c.title)).toEqual(["Hobbies"]);
  });

  it("cancelling after the moves failed to save still tells the editor the import was applied", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult({ ...imported, custom: [{ id: "c1", title: "Hobby-uri", details: "Chess" }] }, { sourceHeadings: [{ heading: "Hobby-uri", category: "other" }] }),
    );
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    cvApi.saveCv.mockRejectedValue(new Error("boom"));
    const dialog = await open();
    await user.selectOptions(await within(dialog).findByRole("combobox", { name: "Move Hobby-uri to" }), "interests");
    await user.click(await useThisCv(dialog));
    await within(dialog).findByText("Imported, but your moves weren't saved. Try again.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Import your CV" })).not.toBeInTheDocument());
    // The editor now holds the imported CV at the version the server applied it with.
    expect(await screen.findByRole("textbox", { name: "Full name" })).toHaveValue("Ana Popescu");
    expect(cvApi.saveCv).toHaveBeenCalledTimes(1);
  });

  it("duplicate Other headings move one row at a time", async () => {
    importsApi.getImport.mockResolvedValue(
      withResult(
        { ...imported, custom: [{ id: "c1", title: "Extra", details: "A" }, { id: "c2", title: "Extra", details: "B" }] },
        { sourceHeadings: [{ heading: "Extra", category: "other" }, { heading: "Extra", category: "other" }] },
      ),
    );
    const dialog = await open();
    const [first] = await within(dialog).findAllByRole("combobox", { name: "Move Extra to" });
    await user.selectOptions(first!, "interests");
    const rows = within(within(dialog).getByRole("table")).getAllByText("Extra").map((e) => e.closest("tr")!);
    expect(rows[0]).toHaveTextContent("Interests");
    expect(rows[1]).toHaveTextContent("Other");
    expect(within(rows[1]!).getByRole("combobox")).toBeInTheDocument();
  });

  it("unsourced lines are listed", async () => {
    importsApi.getImport.mockResolvedValue(withResult(imported, { unsourcedLines: ["Invented line"] }));
    const dialog = await open();
    expect(await within(dialog).findByText("We couldn't find these lines in your file:")).toBeInTheDocument();
    expect(within(dialog).getByText("Invented line", { selector: "li" })).toBeInTheDocument();
  });

  it("a scan shows the scan warning once", async () => {
    const scan = "This file is a scan. Check every line.";
    importsApi.getImport.mockResolvedValue(withResult(imported, { isScan: true, warnings: [scan] }));
    const dialog = await open();
    await within(dialog).findByRole("heading", { name: "We found 1 role" });
    expect(within(dialog).getAllByText(scan)).toHaveLength(1);
  });

  it("missing sections are flagged under the table", async () => {
    importsApi.getImport.mockResolvedValue(withResult(imported));
    const dialog = await open();
    expect(await within(dialog).findByText("Recruiters read this first. Two to four sentences is enough.")).toBeInTheDocument();
  });
});

describe("the start of the base CV flow", () => {
  const blank = { content: emptyCv(), version: 1, updatedAt: "2026-11-04T10:00:00Z" };

  it("with no CV yet the page starts with the upload, and the import goes straight into the questions", async () => {
    cvApi.getCv.mockResolvedValue(blank);
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 2, updatedAt: "2026-11-04T10:05:00Z" });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Start with the CV you have" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import CV" })).toBeNull();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await within(dialog).findByRole("heading", { name: "We found 1 role" });
    // Nothing is replaced, so nothing is said about History.
    expect(within(dialog).queryByText("Your current CV is kept in History, so you can go back.")).toBeNull();
    // The score is not known yet: no number, and its place is kept so nothing moves when it arrives.
    expect(within(dialog).queryByText(/Your CV:/)).toBeNull();
    expect(dialog.querySelector(".import-score")).toBeEmptyDOMElement();
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));
    expect(importsApi.applyImport).toHaveBeenCalledWith("imp-1", 1);
    expect(await screen.findByRole("dialog", { name: "Enrich your CV" })).toBeInTheDocument();
    // No second start screen: the path waits for the role's score, then goes on by itself (no score arrives in this test).
    expect(await screen.findByRole("heading", { name: "Reading your CV…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    expect(screen.getByRole("button", { name: "Skip for now" })).toBeEnabled();
  });

  it("prepares the questions while the found CV is on screen: the score and the tools are asked for once", async () => {
    const role = imported.experience[0]!;
    const print = fingerprint(role, imported.locale);
    cvApi.getCv.mockResolvedValue(blank);
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 2, updatedAt: "2026-11-04T10:05:00Z" });
    enrichApi.scoreAhead.mockResolvedValue({ roleId: "e1", policy: "score/8", fingerprint: print, score: 80, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false } as never);
    enrichApi.suggestTools.mockResolvedValue({ roles: [{ roleId: "e1", tools: ["Jira"] }] } as never);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    await within(dialog).findByRole("heading", { name: "We found 1 role" });
    await waitFor(() => expect(enrichApi.suggestTools).toHaveBeenCalledWith("imp-1"));
    expect(enrichApi.scoreAhead).toHaveBeenCalledWith("imp-1", "e1", print);
    // The score shows on the import screen itself, next to what was found.
    expect(await within(dialog).findByText("Your CV: 80")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Continue" }));
    const path = await screen.findByRole("dialog", { name: "Enrich your CV" });
    // The score is there already: no second start screen, straight into the steps.
    expect(within(path).queryByRole("button", { name: "Start" })).toBeNull();
    // The tools are there already.
    expect(await within(path).findByRole("button", { name: "Jira" })).toBeInTheDocument();
    expect(enrichApi.scoreRole).not.toHaveBeenCalled();
    expect(enrichApi.scoreAhead).toHaveBeenCalledTimes(1);
    expect(enrichApi.suggestTools).toHaveBeenCalledTimes(1);
  });

  it("with more than one role, the scoring step counts the roles done", async () => {
    const second = { ...imported.experience[0]!, id: "e2", company: "Beta SRL", bullets: [{ id: "b2", text: "Ran the launch." }] };
    const two = { ...imported, experience: [imported.experience[0]!, second] };
    importsApi.getImport.mockResolvedValue(imp("ready", { result: { content: two, warnings: [], sourceHeadings: [], unsourcedLines: [], isScan: false } }));
    const gates: Array<(r: unknown) => void> = [];
    enrichApi.scoreAhead.mockImplementation(() => new Promise((res) => gates.push(res)) as never);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(await within(dialog).findByText("Scoring roles: 0 of 2 done")).toBeInTheDocument();
    await waitFor(() => expect(gates).toHaveLength(1));
    const done = (roleId: string, role: typeof second) => ({ roleId, policy: "score/8", fingerprint: fingerprint(role, two.locale), score: 80, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false });
    await act(async () => gates[0]!(done("e1", two.experience[0]!)));
    expect(await within(dialog).findByText("Scoring roles: 1 of 2 done")).toBeInTheDocument();
  });

  it("closing the import without using it asks for nothing more", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    let finish!: (r: unknown) => void;
    enrichApi.scoreAhead.mockImplementation(() => new Promise((res) => (finish = res)) as never);
    renderPage();
    await chooseFile(pdf());
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    // The role is being scored: the wait screen stays up, and can be left from there.
    expect(await within(dialog).findByText("Scoring each role")).toBeInTheDocument();
    await waitFor(() => expect(enrichApi.scoreAhead).toHaveBeenCalledTimes(1));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await act(async () => finish({ roleId: "e1", policy: "score/8", fingerprint: "x", score: 80, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false }));
    await advance(5000);
    expect(enrichApi.scoreAhead).toHaveBeenCalledTimes(1);
    expect(enrichApi.scoreRole).not.toHaveBeenCalled();
  });

  it("a file that is not a CV is refused on the upload screen", async () => {
    cvApi.getCv.mockResolvedValue(blank);
    renderPage();
    await screen.findByRole("heading", { name: "Start with the CV you have" });
    await chooseFile(new File(["x"], "photo.png", { type: "image/png" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload your CV as a PDF or Word (.docx) file.");
    expect(importsApi.startImport).not.toHaveBeenCalled();
  });

  it("writing it from scratch opens the empty page instead", async () => {
    cvApi.getCv.mockResolvedValue(blank);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "I'd rather write it from scratch" }));
    expect(screen.getByRole("textbox", { name: "Full name" })).toHaveValue("");
    expect(screen.getByRole("heading", { name: "My CV" })).toBeInTheDocument();
  });

  it("Skip for now shows the CV with the questions waiting; starting them opens the focus step", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    renderPage();
    await chooseFile(pdf());
    await user.click(await useThisCv(await screen.findByRole("dialog", { name: "Import your CV" })));
    const notice = await screen.findByText("Your CV is imported as it was. The questions are waiting whenever you have 10 minutes.");
    await user.click(within(notice.parentElement!).getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog", { name: "Enrich your CV" })).toBeInTheDocument();
    expect(screen.queryByText("Your CV is imported as it was. The questions are waiting whenever you have 10 minutes.")).toBeNull();
  });

  it("the waiting notice can be dismissed", async () => {
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockResolvedValue({ version: 4, updatedAt: "2026-11-04T10:05:00Z" });
    renderPage();
    await chooseFile(pdf());
    await user.click(await useThisCv(await screen.findByRole("dialog", { name: "Import your CV" })));
    const notice = await screen.findByText("Your CV is imported as it was. The questions are waiting whenever you have 10 minutes.");
    await user.click(within(notice.parentElement!).getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Your CV is imported as it was. The questions are waiting whenever you have 10 minutes.")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Full name" })).toHaveValue("Ana Popescu");
  });
});

describe("review fixes for the start of the flow", () => {
  it("a conflict while importing into an empty CV shows the page with the conflict banner, not the upload again", async () => {
    cvApi.getCv.mockResolvedValue({ content: emptyCv(), version: 1, updatedAt: "2026-11-04T10:00:00Z" });
    importsApi.getImport.mockResolvedValue(ready);
    importsApi.applyImport.mockRejectedValue(
      new ApiClientError(409, "version_conflict", "Saved elsewhere", { current: { version: 9, updatedAt: "2026-11-04T10:09:00Z" } }),
    );
    renderPage();
    await chooseFile(pdf());
    await user.click(await useThisCv(await screen.findByRole("dialog", { name: "Import your CV" })));
    expect(await screen.findByText("This CV was saved in another tab or device.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start with the CV you have" })).toBeNull();
  });

  it("the page scrolls again after the path and an import that opened over it have both closed", async () => {
    let finishUpload!: (v: ImportResponse) => void;
    importsApi.startImport.mockReturnValue(new Promise((done) => { finishUpload = done; }));
    importsApi.getImport.mockResolvedValue(ready);
    renderPage();
    await chooseFile(pdf());
    await user.click(await screen.findByRole("button", { name: "Enrich my CV" }));
    await screen.findByRole("dialog", { name: "Enrich your CV" });
    await act(async () => finishUpload(imp("queued")));
    const dialog = await screen.findByRole("dialog", { name: "Import your CV" });
    expect(document.body.style.overflow).toBe("hidden");
    await user.click(within(screen.getByRole("dialog", { name: "Enrich your CV" })).getByRole("button", { name: "Save and exit" }));
    expect(document.body.style.overflow).toBe("hidden");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(document.body.style.overflow).toBe("");
  });
});
