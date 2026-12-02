import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCv, type ShortenStep, type TailoredCv } from "@resumora/shared";

vi.mock("./tailored-api.ts", () => ({ getTailored: vi.fn(), fitTailored: vi.fn() }));
const pdf = vi.hoisted(() => ({ fitCvPdf: vi.fn() }));
vi.mock("../export/pdf.tsx", () => pdf);
vi.mock("../export/export-files.ts", () => ({ photoFor: vi.fn(async () => undefined) }));
import { fitRun, fitStored } from "./fit-run.ts";
import { fitTailored, getTailored } from "./tailored-api.ts";

const doc = (version: number, over: Partial<TailoredCv> = {}) => ({ id: "cv1", version, language: "en", template: "modern", content: { ...emptyCv("en") }, ...over }) as TailoredCv;
const steps: ShortenStep[] = [
  { kind: "line", list: "experience", roleId: "r1", bulletId: "b4" },
  { kind: "line", list: "experience", roleId: "r1", bulletId: "b3" },
  { kind: "role", roleId: "r9" },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getTailored).mockResolvedValue(doc(4));
});

describe("fitting a stored tailored CV", () => {
  it("has the server settle it, finds in the browser how much must go, and has the server leave out exactly that", async () => {
    const settled = doc(5);
    vi.mocked(fitTailored).mockResolvedValueOnce({ cv: settled, steps }).mockResolvedValueOnce({ cv: doc(6), steps: [] });
    pdf.fitCvPdf.mockResolvedValue({ pages: 2, fits: true, left: steps.slice(0, 2) });
    await expect(fitStored("cv1")).resolves.toMatchObject({ cv: { version: 6 }, pages: 2, fits: true, left: 2 });
    expect(vi.mocked(fitTailored).mock.calls).toEqual([["cv1", 4], ["cv1", 5, 2]]);
    // Rendered in the CV's own template, from the settled content, with the server's steps.
    expect(pdf.fitCvPdf).toHaveBeenCalledWith(settled.content, "modern", undefined, steps);
  });

  it("sends nothing more when the CV already fits", async () => {
    vi.mocked(fitTailored).mockResolvedValue({ cv: doc(4), steps });
    pdf.fitCvPdf.mockResolvedValue({ pages: 1, fits: true, left: [] });
    await expect(fitStored("cv1")).resolves.toMatchObject({ cv: { version: 4 }, pages: 1, fits: true, left: 0 });
    expect(fitTailored).toHaveBeenCalledTimes(1);
  });

  it("a run without a tailored CV has nothing to fit", async () => {
    await fitRun({ tailoredCvId: null });
    expect(getTailored).not.toHaveBeenCalled();
    vi.mocked(fitTailored).mockResolvedValue({ cv: doc(4), steps: [] });
    pdf.fitCvPdf.mockResolvedValue({ pages: 1, fits: true, left: [] });
    await fitRun({ tailoredCvId: "cv1" });
    expect(getTailored).toHaveBeenCalledWith("cv1");
  });
});
