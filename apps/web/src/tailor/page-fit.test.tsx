import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { emptyCv, type CvContent } from "@resumora/shared";

const pdf = vi.hoisted(() => ({ fitCvPdf: vi.fn() }));
vi.mock("../export/pdf.tsx", () => pdf);
vi.mock("../export/export-files.ts", () => ({ photoFor: vi.fn(async () => undefined) }));
import { PageFit } from "./PageFit.tsx";

const role = (lines: number) => ({ id: "r1", company: "Emedi", title: "Analyst", location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [],
  bullets: Array.from({ length: lines }, (_, i) => ({ id: `b${i + 1}`, text: `Line ${i + 1}` })) });
const content: CvContent = { ...emptyCv("en"), experience: [role(6)] };

beforeEach(() => { vi.resetAllMocks(); });

describe("the page count above a tailored CV", () => {
  it("counts the pages a download would have: the saved CV, four lines a role, in its template", async () => {
    pdf.fitCvPdf.mockResolvedValue({ pages: 2, fits: true });
    render(<PageFit content={content} language="en" template="modern" saved onFit={vi.fn()} />);
    expect(await screen.findByText("2 pages", undefined, { timeout: 3000 })).toBeInTheDocument();
    const [counted, template] = pdf.fitCvPdf.mock.lastCall as [CvContent, string];
    expect(counted.experience[0]!.bullets).toHaveLength(4);
    expect(template).toBe("modern");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("over two pages: says so and offers the fit; a CV nothing more can be left out of is told to shorten", async () => {
    pdf.fitCvPdf.mockResolvedValue({ pages: 3, fits: false });
    const onFit = vi.fn().mockResolvedValue({ fits: false });
    render(<PageFit content={content} language="en" template="classic" saved onFit={onFit} />);
    expect(await screen.findByText("3 pages: over the two-page limit.", undefined, { timeout: 3000 })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fit to two pages" }));
    expect(onFit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Still over two pages with everything optional left out."));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not count while the CV has unsaved changes", async () => {
    render(<PageFit content={content} language="en" template="classic" saved={false} onFit={vi.fn()} />);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(pdf.fitCvPdf).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
