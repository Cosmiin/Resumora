import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ANALYSIS_POLICY, emptyCv, type CvContent, type Experience, type QuestionV2, type RoleResult } from "@resumora/shared";

const api = vi.hoisted(() => ({ shapeRole: vi.fn(), analyzeRole: vi.fn(), writeRole: vi.fn() }));
vi.mock("../enrich-api.ts", () => api);

import { EnrichFlow } from "./EnrichFlow.tsx";

const role = (id: string, title: string): Experience => ({
  id, company: "Logis", title, location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: [{ id: `${id}b1`, text: "Am coordonat livrările." }],
});
const cv: CvContent = { ...emptyCv("en"), experience: [role("r1", "Coordonator"), role("r2", "Planificator"), role("r3", "Operator")] };
const question = (roleId: string): QuestionV2 => ({
  id: "q1", lineId: `${roleId}b1`, reason: "", topic: "livrări", text: "About deliveries: what changed?", gain: 25,
  parts: [{ criterion: "result", lineId: `${roleId}b1`, prompt: "What changed?", options: ["10% faster"] }],
});
const result = (roleId: string) => ({
  roleId, fingerprint: "x", policy: ANALYSIS_POLICY, score: 60, bullets: [], questions: [], roleQuestions: [],
  analysis: { lines: [], marks: {}, questions: [question(roleId)] },
}) as unknown as RoleResult;

let onScore: ReturnType<typeof vi.fn<(r: RoleResult) => void>>;
beforeEach(() => {
  vi.resetAllMocks();
  onScore = vi.fn<(r: RoleResult) => void>();
  api.shapeRole.mockResolvedValue({ proposals: [] });
  api.analyzeRole.mockImplementation((roleId: string) => Promise.resolve(result(roleId)));
});

const mount = () => render(<EnrichFlow cv={cv} dispatch={vi.fn()} waitForSave={() => Promise.resolve()} roleIds={["r1", "r2", "r3"]}
  scores={new Map()} onScore={onScore} onClose={vi.fn()} />);
const step = () => screen.getByRole("navigation", { name: "Steps" }).querySelector("[aria-current=step]")?.textContent;

/** Roles → analysis → the two most recent roles' questions, all skipped: nothing changes, and Final shows. */
async function skipToFinal() {
  await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
  expect(await screen.findByRole("heading", { name: "Coordonator · Logis" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Skip all" }));
  expect(await screen.findByRole("heading", { name: "Planificator · Logis" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Skip all" }));
  expect(await screen.findByRole("heading", { name: "Final" })).toBeInTheDocument();
}

describe("EnrichFlow: Final", () => {
  it("always shows, also when no role changed: the CV score, each role unchanged, and the older role with its points", async () => {
    mount();
    await skipToFinal();
    expect(step()).toBe("Final");
    expect(screen.getByText("CV score: 60 → 60")).toBeInTheDocument();
    expect(screen.getAllByText("score 60, unchanged")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Ask the questions again" })).toHaveLength(2);
    const older = screen.getByRole("region", { name: "Older roles" });
    expect(within(older).getByText("Operator · Logis")).toBeInTheDocument();
    expect(within(older).getByText("+25 possible points")).toBeInTheDocument();
    expect(api.writeRole).not.toHaveBeenCalled();
  });

  it("re-enters Improve for an older role that is picked, counted as role 3 of 3", async () => {
    mount();
    await skipToFinal();
    await userEvent.click(screen.getByRole("button", { name: "Answer its questions" }));
    expect(await screen.findByRole("heading", { name: "Operator · Logis" })).toBeInTheDocument();
    expect(step()).toBe("Improve");
    expect(screen.getByText(/3.*3/, { selector: ".flow-sub" })).toBeInTheDocument();
  });

  it("asks the questions again for a skipped role from Final", async () => {
    mount();
    await skipToFinal();
    await userEvent.click(screen.getAllByRole("button", { name: "Ask the questions again" })[0]!);
    expect(await screen.findByRole("heading", { name: "Coordonator · Logis" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip all" })).toBeInTheDocument();
  });

  it("hands each role's analysis to the editor's scores once", async () => {
    mount();
    await skipToFinal();
    expect(onScore.mock.calls.map(([r]) => r.roleId).sort()).toEqual(["r1", "r2", "r3"]);
  });
});
