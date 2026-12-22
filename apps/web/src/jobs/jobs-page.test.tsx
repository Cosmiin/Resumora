import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JobListItem } from "@resumora/shared";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), onAuthStateChange: vi.fn(), signOut: vi.fn() }));
vi.mock("../lib/supabase.ts", () => ({ supabase: { auth } }));
vi.mock("../cv/cv-api.ts", () => ({ getCv: () => new Promise(() => {}) }));
// getJob: what the job page asks for when an add opens it; left pending.
vi.mock("./jobs-api.ts", () => ({ listJobs: vi.fn(), createJob: vi.fn(), deleteJob: vi.fn(), getJob: vi.fn() }));
vi.mock("../tailor/tailor-api.ts", async (original) => ({ ...(await original<object>()), getRun: vi.fn() }));
import { getRun } from "../tailor/tailor-api.ts";
import { readFileSync } from "node:fs";
// The stylesheet as text: the test run doesn't apply CSS, so the layout rules are checked by reading them.
// The path is from the web app's folder, where the tests run.
const jobsCss = readFileSync("src/styles/jobs.css", "utf8");
import { AuthProvider } from "../auth/AuthProvider.tsx";
import { routes } from "../router.tsx";
import { setUnsavedChanges } from "../cv/unsaved.ts";
import { ApiClientError } from "../lib/api.ts";
import { createJob, deleteJob, getJob, listJobs } from "./jobs-api.ts";

const job: JobListItem = {
  id: "one", title: "Engineer", company: "Acme", location: "London", status: "ready",
  errorCode: null, source: "link", url: "https://www.example.com/jobs/1", createdAt: "2026-11-05T10:00:00Z",
};
const page = (items: JobListItem[], nextCursor: string | null = null) => ({ items, nextCursor });
function renderJobs(path = "/jobs") {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthProvider><RouterProvider router={router} /></AuthProvider>
  </QueryClientProvider>);
  return router;
}
async function openDialog() {
  const opener = (await screen.findAllByRole("button", { name: "Add a job by hand" }))[0]!;
  await userEvent.click(opener);
  return opener;
}
/** Escape on a native dialog arrives as its cancel event. */
const pressEscape = () => fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
function fillDialog(url = "https://example.com/jobs/2", text = "x".repeat(200)) {
  fireEvent.change(screen.getByLabelText("Link to the job ad"), { target: { value: url } });
  fireEvent.change(screen.getByLabelText("Paste the text of the job ad"), { target: { value: text } });
}
const submit = () => userEvent.click(screen.getByRole("button", { name: "Add this job" }));

beforeEach(() => {
  vi.resetAllMocks();
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { id: "u1", email: "ana@example.com" } } } });
  auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  vi.mocked(listJobs).mockResolvedValue(page([job]));
  vi.mocked(getJob).mockReturnValue(new Promise(() => {}));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setUnsavedChanges(false); });

describe.each([["/cv", "Jobs", "/jobs"], ["/jobs", "My CV", "/cv"]])("navigation from %s", (from, link, to) => {
  it.each([[true, false], [true, true], [false, false]])("handles unsaved=%s and confirmation=%s", async (unsaved, accepted) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(accepted);
    const router = renderJobs(from);
    const target = await screen.findByRole("link", { name: link });
    setUnsavedChanges(unsaved);
    await userEvent.click(target);
    expect(router.state.location.pathname).toBe(unsaved && !accepted ? from : to);
    if (unsaved) expect(confirm).toHaveBeenCalledWith("You have unsaved changes. Leave this page anyway?");
    else expect(confirm).not.toHaveBeenCalled();
  });
});
describe("jobs list", () => {
  it("lists each job with its place, how long ago it was saved and what is happening to it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
    vi.mocked(listJobs).mockResolvedValue(page([job,
      { ...job, id: "two", title: null, company: null, location: null, status: "queued" },
      { ...job, id: "three", title: "Designer", status: "processing" },
      { ...job, id: "four", title: "Writer", status: "failed" },
    ]));
    renderJobs();
    expect(await screen.findByRole("link", { name: "Engineer" })).toHaveAttribute("href", "/jobs/one");
    expect(screen.getAllByText("Acme, London")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "A job you just saved" })).toHaveAttribute("href", "/jobs/two");
    expect(screen.getByRole("link", { name: "Designer" })).toHaveAttribute("href", "/jobs/three");
    expect(screen.getAllByText("Reading the ad")).toHaveLength(2);
    expect(screen.getByText("Couldn't read")).toBeInTheDocument();
    // A job still being read shows no date; the other two do.
    expect(screen.getAllByText("Saved on 5 Nov")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Jobs" })).toHaveAttribute("aria-current", "page");
    expect(listJobs).toHaveBeenCalledWith(undefined);
  });

  it.each([
    ["2026-11-05T15:00:00Z", "Saved today"], ["2026-11-06T09:00:00Z", "Saved yesterday"],
    ["2026-11-08T09:00:00Z", "Saved 3 days ago"], ["2026-11-11T09:00:00Z", "Saved 6 days ago"], ["2026-11-12T09:00:00Z", "Saved on 5 Nov"],
  ])("at %s a job saved on 5 November says %s", async (now, text) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    renderJobs();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("says where each job stands and offers the next step for it", async () => {
    vi.mocked(listJobs).mockResolvedValue(page([
      { ...job, applicationStatus: "saved" },
      { ...job, id: "a", title: "Applied one", applicationStatus: "applied" },
      { ...job, id: "c", title: "Closed one", positionClosed: true },
      { ...job, id: "f", title: "Failed one", status: "failed" },
    ]));
    renderJobs();
    const row = async (title: string) => within((await screen.findByRole("link", { name: title })).closest("li")!);
    const first = await row("Engineer");
    expect(first.getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/one");
    expect(first.getByText("Not applied")).toHaveClass("ui-pill");
    expect(first.queryByRole("link", { name: "Tailor my CV" })).toBeNull();
    const applied = await row("Applied one");
    expect(applied.getByText("Applied")).toHaveClass("ui-pill");
    expect(applied.getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/a");
    const closed = await row("Closed one");
    expect(closed.getByText("No longer open")).toBeInTheDocument();
    expect(closed.getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/c");
    // A job that couldn't be read keeps its own action and has no application status to show.
    const failed = await row("Failed one");
    expect(failed.getByRole("link", { name: "View job" })).toHaveAttribute("href", "/jobs/f");
    expect(failed.getByText("Couldn't read")).toBeInTheDocument();
    expect(failed.queryByText("Not applied")).toBeNull();
    // The application status never says a CV was tailored.
    expect(screen.queryByText("CV tailored")).toBeNull();
    expect(screen.getAllByText("No longer open")).toHaveLength(1);
  });

  describe("score, CV and application", () => {
    const row = async (title: string) => (await screen.findByRole("link", { name: title })).closest("li")!;
    const run = { id: "run1", userId: "u1", jobId: "one", tailoredCvId: "cv1", kind: "tailor" as const,
      sections: ["experience" as const, "skills" as const, "summary" as const, "achievements" as const, "languages" as const],
      status: "waiting_user" as const, currentSection: "skills" as const, questions: null, answers: null, proposals: null, errorCode: null,
      createdAt: job.createdAt, updatedAt: job.createdAt };
    afterEach(() => localStorage.clear());

    it("shows each job's score, whether it has a tailored CV, and how the application stands", async () => {
      vi.mocked(listJobs).mockResolvedValue(page([
        { ...job, score: 84, tailoredLanguages: ["en", "ro"], applicationStatus: "applied" },
        { ...job, id: "b", title: "Lead", score: 78, tailoredLanguages: ["en"], applicationStatus: "saved" },
        { ...job, id: "c", title: "Manager", score: 61, tailoredLanguages: [], applicationStatus: "saved" },
        { ...job, id: "d", title: "Designer", score: null, tailoredLanguages: [], status: "processing" },
      ]));
      renderJobs();
      const one = within(await row("Engineer"));
      expect(one.getByText("84")).toBeInTheDocument();
      expect(one.getByText("Tailored CV")).toHaveClass("ui-pill");
      expect(one.getByText("EN, RO")).toBeInTheDocument();
      expect(one.getByText("Applied")).toHaveClass("ui-pill");
      expect(one.getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/one");
      const two = within(await row("Lead"));
      expect(two.getByText("78")).toBeInTheDocument();
      expect(two.getByText("Tailored CV")).toBeInTheDocument();
      expect(two.getByText("EN")).toBeInTheDocument();
      expect(two.getByText("Not applied")).toHaveClass("ui-pill");
      const three = within(await row("Manager"));
      expect(three.getByText("61")).toBeInTheDocument();
      expect(three.getByText("Base CV")).toBeInTheDocument();
      expect(three.queryByText("Tailored CV")).toBeNull();
      expect(three.getByText("Not applied")).toBeInTheDocument();
      const four = within(await row("Designer"));
      expect(four.getByText("–")).toBeInTheDocument();
      expect(four.getByText("Reading the ad")).toBeInTheDocument();
      expect(four.queryByText("Not applied")).toBeNull();
      expect(four.queryByText("Base CV")).toBeNull();
      expect(four.queryByRole("link", { name: "Open" })).toBeNull();
      // Said once, under the list.
      expect(screen.getAllByText("Score: from the tailored CV when the job has one, otherwise from your base CV.")).toHaveLength(1);
      // No job here has a run this browser remembers, so nothing asks for one.
      expect(getRun).not.toHaveBeenCalled();
    });

    it("says a job that still needs its text can't be tailored yet, and keeps Couldn't read for a failed one", async () => {
      vi.mocked(listJobs).mockResolvedValue(page([
        { ...job, id: "n", title: "Needs text", status: "needs_text", score: null, tailoredLanguages: [] },
        { ...job, id: "f", title: "Failed one", status: "failed", score: null, tailoredLanguages: [] },
      ]));
      renderJobs();
      const needs = within(await row("Needs text"));
      expect(needs.getByText("Can't be tailored yet")).toBeInTheDocument();
      expect(needs.getByRole("link", { name: "View job" })).toHaveAttribute("href", "/jobs/n");
      expect(needs.queryByText("Base CV")).toBeNull();
      expect(needs.queryByText("Not applied")).toBeNull();
      expect(needs.queryByText(/\bad\b/i)).toBeNull();
      const failed = within(await row("Failed one"));
      expect(failed.getByText("Couldn't read")).toBeInTheDocument();
      expect(failed.queryByText("Can't be tailored yet")).toBeNull();
    });

    it("names each cell for a screen reader and hides the header row from it", async () => {
      vi.mocked(listJobs).mockResolvedValue(page([{ ...job, score: 84, tailoredLanguages: ["en"], applicationStatus: "applied" }]));
      renderJobs();
      const li = await row("Engineer");
      const score = within(li).getByText("84").parentElement!;
      expect(within(score).getByText("Score")).toHaveClass("ui-sr");
      expect(score).toHaveTextContent(/^Score\s*84$/);
      expect(within(li).getByText("CV")).toHaveClass("ui-sr");
      expect(within(li).getByText("Application")).toHaveClass("ui-sr");
      const head = document.querySelector(".jobs-head-row")!;
      expect(head).toHaveAttribute("aria-hidden", "true");
      expect([...head.children].map((cell) => cell.textContent)).toEqual(["Job", "Score", "CV", "Application", ""]);
    });

    it("shows an unfinished run this browser remembers with Continue, and asks for no other job's run", async () => {
      localStorage.setItem("resumora.tailorRun.one", "run1");
      vi.mocked(getRun).mockResolvedValue(run);
      vi.mocked(listJobs).mockResolvedValue(page([{ ...job, score: 69, tailoredLanguages: [] },
        { ...job, id: "b", title: "Lead", score: 78, tailoredLanguages: ["en"] }]));
      renderJobs();
      const one = within(await row("Engineer"));
      expect(await one.findByText("Tailoring, step 2 of 5")).toBeInTheDocument();
      const go = one.getByRole("link", { name: "Continue" });
      expect(go).toHaveAttribute("href", "/jobs/one/tailor");
      expect(go).toHaveClass("ui-btn--primary");
      expect(one.queryByRole("link", { name: "Open" })).toBeNull();
      expect(one.queryByText("Base CV")).toBeNull();
      expect(within(await row("Lead")).getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/b");
      expect(getRun).toHaveBeenCalledTimes(1);
      expect(getRun).toHaveBeenCalledWith("run1");
    });

    it("treats a remembered run that is finished or gone as no run", async () => {
      localStorage.setItem("resumora.tailorRun.one", "run1");
      vi.mocked(getRun).mockRejectedValue(new ApiClientError(404, "not_found", "Gone"));
      vi.mocked(listJobs).mockResolvedValue(page([{ ...job, score: 69, tailoredLanguages: [] }]));
      renderJobs();
      const one = within(await row("Engineer"));
      await waitFor(() => expect(getRun).toHaveBeenCalled());
      expect(await one.findByText("Base CV")).toBeInTheDocument();
      expect(one.getByRole("link", { name: "Open" })).toBeInTheDocument();
      expect(one.queryByRole("link", { name: "Continue" })).toBeNull();
    });

    it("lets a 120-character title wrap, in rows that can't grow wider than the page", async () => {
      const long = `${"Senior Staff Principal ".repeat(5)}Eng`.padEnd(120, "x");
      expect(long).toHaveLength(120);
      vi.mocked(listJobs).mockResolvedValue(page([{ ...job, title: long, score: 61, tailoredLanguages: [] }]));
      renderJobs();
      const title = await screen.findByRole("link", { name: long });
      expect(title).toHaveClass("job-title");
      expect(title.closest("li")).toHaveClass("jobs-row");
      const rule = (selector: string) => jobsCss.split("}").filter((part) => part.trim().startsWith(`${selector} {`)).join("\n");
      expect(rule(".jobs-page .job-title")).toContain("overflow-wrap: anywhere");
      expect(jobsCss).not.toMatch(/\.job-title[^{]*\{[^}]*nowrap/);
      // Every track that holds text may shrink to nothing, on desktop and in the phone card.
      const tracks = [...jobsCss.matchAll(/\.jobs-row \{[^}]*grid-template-columns: ([^;]+);/g)].map((match) => match[1]!);
      expect(tracks).toHaveLength(2);
      for (const track of tracks) expect(track.replaceAll(/minmax\(0, [^)]+\)|\d+px/g, "").trim()).toBe("");
    });
  });

  it("removes a job from the list after the person confirms, warning about its tailored CVs", async () => {
    vi.mocked(listJobs).mockResolvedValue(page([{ ...job, tailoredLanguages: ["en"] }, { ...job, id: "two", title: "Designer" }]));
    vi.mocked(deleteJob).mockResolvedValue(undefined);
    renderJobs();
    await userEvent.click(await screen.findByRole("button", { name: "Remove Engineer" }));
    const dialog = within(screen.getByRole("dialog", { name: "Remove this job?" }));
    expect(dialog.getByText("This also deletes its tailored CVs, translations and cover letters.")).toBeInTheDocument();
    expect(deleteJob).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole("button", { name: "Remove this job" }));
    expect(deleteJob).toHaveBeenCalledWith("one");
    await waitFor(() => expect(screen.queryByRole("link", { name: /Engineer/ })).toBeNull());
    expect(screen.getByRole("link", { name: /Designer/ })).toBeInTheDocument();
  });

  it("keeps the job and reports a failed delete from the list", async () => {
    vi.mocked(deleteJob).mockRejectedValue(new Error("Can't delete this job."));
    renderJobs();
    await userEvent.click(await screen.findByRole("button", { name: "Remove Engineer" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove this job" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't delete this job.");
    expect(screen.getByRole("link", { name: /Engineer/ })).toBeInTheDocument();
  });

  it("appends more jobs, deduplicates against refreshed first-page rows and ends pagination", async () => {
    vi.mocked(listJobs).mockResolvedValueOnce(page([job], "next"))
      .mockResolvedValueOnce(page([{ ...job, title: "Old title" }, { ...job, id: "two", title: "Designer" }]));
    renderJobs();
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("link", { name: /Designer/ })).toBeInTheDocument();
    expect(listJobs).toHaveBeenLastCalledWith("next");
    expect(screen.getAllByRole("link", { name: /Engineer/ })).toHaveLength(1);
    expect(screen.queryByText("Old title")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  // The first job is still being read, so the list refreshes every loaded page every 3 seconds; a job saved meanwhile
  // (from the extension, say) moves the page boundaries.
  const reading = Array.from({ length: 60 }, (_, i) => ({ ...job, id: `old-${i}`, title: `Job ${i + 1}`, status: i === 0 ? "queued" as const : "ready" as const }));
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  // The titles the list shows, in order, read in one pass: sixty text searches of a sixty-row list run past the 5 s
  // limit when the whole suite shares the machine.
  const titles = () => [...document.querySelectorAll(".jobs-list .job-title")].map((link) => link.textContent);

  it("keeps loaded jobs across the 50th row when a refresh shifts page boundaries", async () => {
    vi.useFakeTimers();
    const old = reading;
    const added = { ...job, id: "new", title: "Newest job", status: "queued" as const };
    let finish!: (value: ReturnType<typeof page>) => void;
    vi.mocked(listJobs).mockResolvedValueOnce(page(old.slice(0, 50), "old-cursor"))
      .mockResolvedValueOnce(page(old.slice(50)))
      .mockResolvedValueOnce(page([added, ...old.slice(0, 49)], "new-cursor"))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await act(async () => { renderJobs(); });
    await tick(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load more" })); });
    await tick(1);
    expect(screen.getByText("Job 60")).toBeInTheDocument();
    await tick(3000);
    expect(listJobs).toHaveBeenCalledWith("new-cursor");
    expect(titles()).toEqual(old.map((item) => item.title));
    await act(async () => finish(page([...old.slice(49), { ...added, title: "Outdated title" }])));
    await tick(100);
    // Each job once, the newest on top, and the outdated copy from the second page dropped.
    expect(titles()).toEqual([added, ...old].map((item) => item.title));
    expect(screen.queryByText("Outdated title")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(61);
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("waits for a running refetch before loading more with the new cursor", async () => {
    vi.useFakeTimers();
    const old = reading;
    const added = { ...job, id: "new", title: "Newest job" };
    let finish!: (value: ReturnType<typeof page>) => void;
    vi.mocked(listJobs).mockResolvedValueOnce(page(old.slice(0, 50), "old-cursor"))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(page(old.slice(49)));
    await act(async () => { renderJobs(); });
    await tick(1);
    expect(screen.getByText("Job 50")).toBeInTheDocument();
    await tick(3000);
    expect(listJobs).toHaveBeenCalledTimes(2);
    // Pressed while the poll's refresh runs: the next page waits for it, then asks with the cursor it brought.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load more" })); });
    expect(listJobs).toHaveBeenCalledTimes(2);
    await act(async () => finish(page([added, ...old.slice(0, 49)], "new-cursor")));
    // The refetch ends, then the next page loads: a few hops of the query's notifications (each a 0 ms timer).
    await tick(100);
    expect(screen.getByText("Job 60")).toBeInTheDocument();
    expect(listJobs).toHaveBeenLastCalledWith("new-cursor");
    expect(titles()).toEqual([added, ...old].map((item) => item.title));
    expect(screen.getAllByRole("listitem")).toHaveLength(61);
  });
  it("searches all displayed fields and hides Load more during search", async () => {
    vi.mocked(listJobs).mockResolvedValue(page([job], "next"));
    renderJobs();
    const search = await screen.findByRole("searchbox", { name: "Search your jobs" });
    await screen.findByRole("link", { name: /Engineer/ });
    for (const value of ["ENGINEER", "acme", "LONDON", "example.com"]) {
      fireEvent.change(search, { target: { value } });
      expect(screen.getByRole("link", { name: /Engineer/ })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    }
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.getByText('No jobs match "missing".')).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Engineer/ })).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
  });

  it("shows an empty state that points to the extension and lets its own button open the dialog", async () => {
    vi.mocked(listJobs).mockResolvedValue(page([]));
    renderJobs();
    expect(await screen.findByText("No jobs yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show me how" })).toHaveAttribute("href", "/account/extension");
    const buttons = screen.getAllByRole("button", { name: "Add a job by hand" });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[1]!);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(buttons[1]).toHaveFocus();
  });

  it("shows a list error and retries", async () => {
    vi.mocked(listJobs).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page([job]));
    renderJobs();
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load your jobs. They are safe; this is a connection problem.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /Engineer/ })).toBeInTheDocument();
  });

  it("drops extra pages when the signed-in user changes", async () => {
    vi.mocked(listJobs).mockResolvedValueOnce(page([job], "next"))
      .mockResolvedValueOnce(page([{ ...job, id: "two", title: "Private old job" }]))
      .mockResolvedValue(page([{ ...job, id: "new", title: "New account job" }]));
    renderJobs();
    await userEvent.click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText("Private old job");
    act(() => auth.onAuthStateChange.mock.calls[0]![0]("SIGNED_IN", { user: { id: "u2", email: "other@example.com" } }));
    expect(await screen.findByText("New account job")).toBeInTheDocument();
    expect(screen.queryByText("Private old job")).not.toBeInTheDocument();
  });
});

describe("jobs polling", () => {
  it.each([0, 1])("keeps every row when refetching page %i fails and retries", async (failedPage) => {
    vi.useFakeTimers();
    let failing = false;
    let ready = false;
    vi.mocked(listJobs).mockImplementation(async (cursor) => {
      if (failing && (cursor ? 1 : 0) === failedPage) throw new Error("offline");
      return cursor
        ? page([{ ...job, id: "older", title: "Older job" }])
        : page([{ ...job, status: ready ? "ready" : "queued" }], "next");
    });
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load more" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole("link", { name: /Engineer/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Older job/ })).toBeInTheDocument();

    failing = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByRole("link", { name: /Engineer/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Older job/ })).toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("We couldn't load your jobs.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    failing = false;
    ready = true;
    await act(async () => { fireEvent.click(within(status).getByRole("button", { name: "Try again" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Engineer/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Older job/ })).toBeInTheDocument();
    expect(screen.queryByText("Reading the ad")).not.toBeInTheDocument();
  });

  it.each([0, 1])("polls all loaded pages while page %i has busy jobs, then stops when ready", async (busyPage) => {
    vi.useFakeTimers();
    let ready = false;
    vi.mocked(listJobs).mockImplementation(async (cursor) => cursor
      ? page([{ ...job, id: "older", title: "Older job", status: busyPage === 1 && !ready ? "processing" : "ready" }])
      : page([{ ...job, status: busyPage === 0 && !ready ? "queued" : "ready" }], "next"));
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Load more" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText("Reading the ad")).toBeInTheDocument();
    ready = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(listJobs).toHaveBeenCalledTimes(4);
    expect(screen.queryByText("Reading the ad")).not.toBeInTheDocument();
    expect(screen.getByText("Older job")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(listJobs).toHaveBeenCalledTimes(4);
  });

  /** A ready job without a score, added that many seconds before now. */
  const unscored = (seconds: number): JobListItem => ({ ...job, score: null, createdAt: new Date(Date.now() - seconds * 1000).toISOString() });

  it("asks again for a new job's first score, which comes in after the ad is read, then stops", async () => {
    vi.useFakeTimers();
    const added = unscored(60);
    vi.mocked(listJobs).mockResolvedValueOnce(page([added])).mockResolvedValueOnce(page([added])).mockResolvedValue(page([{ ...added, score: 71 }]));
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const row = screen.getByRole("link", { name: "Engineer" }).closest("li")!;
    expect(within(row).getByText("–")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(within(row).getByText("71")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(listJobs).toHaveBeenCalledTimes(3);
  });

  it("doesn't ask again for a score that never comes: not for a job added long ago, and not after two minutes", async () => {
    vi.useFakeTimers();
    vi.mocked(listJobs).mockResolvedValue(page([unscored(121)]));
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(listJobs).toHaveBeenCalledTimes(1);
    cleanup();
    vi.mocked(listJobs).mockClear();
    vi.mocked(listJobs).mockResolvedValue(page([unscored(0)]));
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120_001); });
    const calls = vi.mocked(listJobs).mock.calls.length;
    expect(calls).toBeGreaterThan(30);
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(listJobs).toHaveBeenCalledTimes(calls);
    // The notice about an ad still being read is not about a score.
    expect(screen.queryByText("Still reading. Reload the page to check again.")).not.toBeInTheDocument();
  });

  it("stops after two minutes", async () => {
    vi.useFakeTimers();
    vi.mocked(listJobs).mockResolvedValue(page([{ ...job, status: "processing" }]));
    await act(async () => { renderJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120001); });
    expect(screen.getByText("Still reading. Reload the page to check again.")).toBeInTheDocument();
    const calls = vi.mocked(listJobs).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(listJobs).toHaveBeenCalledTimes(calls);
  });
});

describe("Add job dialog", () => {
  it("asks for the ad's link and its text at once, with nothing about the extension in it", async () => {
    renderJobs(); await openDialog();
    const dialog = screen.getByRole("dialog", { name: "Add a job by hand" });
    expect(within(dialog).getByLabelText("Link to the job ad")).toHaveFocus();
    expect(within(dialog).getByLabelText("Paste the text of the job ad")).toHaveValue("");
    expect(within(dialog).getByText("0 of at least 200 characters")).toBeInTheDocument();
    expect(within(dialog).queryByText(/extension/i)).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Add this job"]);
  });

  it.each(["https://example.com/job/1", "http://example.com/job/1"])("opens ready to paste for add=%s", async (url) => {
    const router = renderJobs("/jobs?keep=one&add=" + encodeURIComponent(url) + "&keep=two");
    expect(await screen.findByRole("dialog", { name: "Add a job by hand" })).toBeInTheDocument();
    expect(screen.getByLabelText("Link to the job ad")).toHaveValue(url);
    expect(screen.getByLabelText("Paste the text of the job ad")).toHaveFocus();
    expect(router.state.location.search).toBe("?keep=one&keep=two");
    expect(router.state.historyAction).toBe("REPLACE");
    pressEscape();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Add a job by hand" })).toHaveFocus();
    await openDialog();
    expect(screen.getByLabelText("Link to the job ad")).toHaveValue("");
  });

  it.each(["not-a-link", "ftp://x", ""])("removes invalid add=%s without opening", async (value) => {
    const router = renderJobs("/jobs?keep=one&add=" + encodeURIComponent(value));
    await screen.findByRole("link", { name: /Engineer/ });
    await waitFor(() => expect(router.state.location.search).toBe("?keep=one"));
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens ready to paste when an add link arrives while the dialog is open", async () => {
    const router = renderJobs(); await openDialog();
    await act(async () => { await router.navigate("/jobs?add=https%3A%2F%2Fexample.com%2Fjob%2F1"); });
    expect(screen.getByLabelText("Link to the job ad")).toHaveValue("https://example.com/job/1");
    expect(screen.getByLabelText("Paste the text of the job ad")).toHaveFocus();
    expect(router.state.location.search).toBe("");
  });

  it("focuses the link, and Escape closes it and returns focus to the button that opened it", async () => {
    renderJobs();
    const opener = await openDialog();
    expect(screen.getByRole("dialog", { name: "Add a job by hand" })).toBeInTheDocument();
    expect(screen.getByLabelText("Link to the job ad")).toHaveFocus();
    pressEscape();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it.each(["not a link", "ftp://example.com/jobs"]) ("rejects an invalid URL: %s", async (url) => {
    renderJobs(); await openDialog(); fillDialog(url); await submit();
    expect(screen.getByText("This doesn't look like a job link.")).toBeInTheDocument();
    expect(screen.getByLabelText("Link to the job ad")).toHaveAttribute("aria-invalid", "true");
    expect(createJob).not.toHaveBeenCalled();
  });

  it("counts trimmed characters and rejects short text", async () => {
    renderJobs(); await openDialog(); fillDialog(undefined, `  ${"x".repeat(150)}  `); await submit();
    expect(screen.getByText("150 of at least 200 characters")).toBeInTheDocument();
    expect(screen.getByText("Not enough text on this page. Select the job description and try again.")).toBeInTheDocument();
    expect(createJob).not.toHaveBeenCalled();
    fillDialog(undefined, "x".repeat(1000));
    expect(screen.getByText("1,000 characters")).toBeInTheDocument();
  });

  it("adds, disables submit while sending, then opens the job's page", async () => {
    let finish!: (value: { id: string; existing: boolean }) => void;
    vi.mocked(createJob).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const router = renderJobs(); await openDialog(); fillDialog(undefined, ` ${"x".repeat(200)} `);
    await submit();
    expect(createJob).toHaveBeenCalledWith("https://example.com/jobs/2", ` ${"x".repeat(200)} `);
    expect(screen.getByRole("button", { name: "Add this job" })).toBeDisabled();
    await act(async () => finish({ id: "new", existing: false }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/jobs/new"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the job's page once an ad that came from the extension is sent", async () => {
    vi.mocked(createJob).mockResolvedValue({ id: "new", existing: false });
    const router = renderJobs("/jobs?add=" + encodeURIComponent("https://example.com/job/1"));
    expect(await screen.findByRole("dialog", { name: "Add a job by hand" })).toBeInTheDocument();
    expect(screen.getByLabelText("Link to the job ad")).toHaveValue("https://example.com/job/1");
    fireEvent.change(screen.getByLabelText("Paste the text of the job ad"), { target: { value: "x".repeat(200) } });
    await submit();
    expect(createJob).toHaveBeenCalledWith("https://example.com/job/1", "x".repeat(200));
    await waitFor(() => expect(router.state.location.pathname).toBe("/jobs/new"));
  });

  it("keeps a duplicate open with a link to the existing job", async () => {
    vi.mocked(createJob).mockResolvedValue({ id: "one", existing: true });
    renderJobs(); await openDialog(); fillDialog(); await submit();
    expect(await screen.findByRole("status")).toHaveTextContent("Already in your list.");
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute("href", "/jobs/one");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it.each([
    ["invalid_url", "This doesn't look like a job link."],
    ["text_too_short", "Not enough text on this page. Select the job description and try again."],
    ["payload_too_large", "This page is too large to send."], ["job_limit", "You can add up to 30 jobs per day."],
    ["network", "Can't reach Resumora. Check your connection."], ["unknown", "Something went wrong. Please try again."],
  ])("shows a %s error without losing the fields", async (code, message) => {
    vi.mocked(createJob).mockRejectedValue(new ApiClientError(400, code, "server message"));
    renderJobs(); await openDialog(); fillDialog(); await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByLabelText("Paste the text of the job ad")).toHaveValue("x".repeat(200));
    expect(screen.getByLabelText("Link to the job ad")).toHaveValue("https://example.com/jobs/2");
  });

  it.each(["Cancel", "a click outside it"]) ("closes with %s", async (method) => {
    renderJobs(); const opener = await openDialog();
    if (method === "Cancel") await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    else fireEvent.click(screen.getByRole("dialog"), { clientX: 5000, clientY: 5000 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
