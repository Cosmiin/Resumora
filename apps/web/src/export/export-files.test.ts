import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCv, type CvContent, type JobExtraction, type TailoredCv } from "@resumora/shared";

const pdf = vi.hoisted(() => ({ fitCvPdf: vi.fn(), buildLetterPdf: vi.fn() }));
vi.mock("./pdf.tsx", () => pdf);
const docx = vi.hoisted(() => ({ buildCvDocx: vi.fn(), buildLetterDocx: vi.fn() }));
vi.mock("./docx.ts", () => docx);
const download = vi.hoisted(() => vi.fn());
vi.mock("../lib/supabase.ts", () => ({ supabase: { storage: { from: () => ({ download }) } } }));

import { exportFile } from "./export-files.ts";

const job = { title: "Senior Backend Engineer", company: "Bolt" } as JobExtraction;
const content = { ...emptyCv("ro"), basics: { ...emptyCv("ro").basics, fullName: "Ștefan Ionescu", email: "s@example.test", phone: "", location: "Cluj" } };
const cv = {
  id: "tc-1", language: "ro", content, template: "classic",
  coverLetter: { body: "First paragraph.\n\nSecond\nparagraph.\n\n\n", hiringManager: "  ", whyCompany: "" },
} as unknown as TailoredCv;
const image = { width: 200, height: 100, close: vi.fn() };
const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), clip: vi.fn() };
const jpegBytes = new Uint8Array([255, 216, 255, 217]);
const pngBytes = new Uint8Array([137, 80, 78, 71]);
let clicked: { href: string; download: string }[];

beforeEach(() => {
  vi.resetAllMocks();
  clicked = [];
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(image));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, callback, type) {
    expect([this.width, this.height]).toEqual([50, 50]);
    callback(new Blob([type === "image/png" ? pngBytes : jpegBytes], { type }));
  });
  pdf.fitCvPdf.mockImplementation(async (given: CvContent) => ({ blob: new Blob(["cv"]), step: { tight: false, fontSize: 11 }, pages: 1, fits: true, content: given, left: [] }));
  pdf.buildLetterPdf.mockResolvedValue(new Blob(["letter"]));
  docx.buildCvDocx.mockResolvedValue(new Blob(["cv"]));
  docx.buildLetterDocx.mockResolvedValue(new Blob(["letter"]));
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ href: this.href, download: this.download });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("exportFile", () => {
  it("downloads the CV PDF under the export file name, with no photo when the CV has none", async () => {
    await expect(exportFile("cv", "pdf", { cv, job, template: "modern" })).resolves.toMatchObject({ pages: 1, fits: true, tightened: false });
    expect(pdf.fitCvPdf).toHaveBeenCalledWith(content, "modern", undefined, []);
    expect(clicked).toEqual([{ href: "blob:file", download: "Stefan_Ionescu_Bolt_Senior_Backend_Engineer.pdf" }]);
    expect(download).not.toHaveBeenCalled();
  });

  it.each(["pdf", "docx"] as const)("downloads photos only for templates with a slot for %s", async (format) => {
    const withPhoto = { ...cv, content: { ...content, basics: { ...content.basics, photo: { path: "user-a/p.png", x: 50, y: 50, zoom: 2 } } } };
    download.mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), error: null });
    for (const template of ["classic", "modern"] as const) {
      await exportFile("cv", format, { cv: withPhoto, job, template });
      expect(pdf.fitCvPdf.mock.lastCall![2]).toEqual({ data: jpegBytes, type: "jpeg" });
      if (format === "docx") expect(docx.buildCvDocx.mock.lastCall![2]).toEqual(pdf.fitCvPdf.mock.lastCall![2]);
    }
    expect(download).toHaveBeenCalledWith("user-a/p.png");
    await exportFile("cv", format, { cv: withPhoto, job, template: "compact" });
    expect(pdf.fitCvPdf.mock.lastCall![2]).toBeUndefined();
    if (format === "docx") expect(docx.buildCvDocx.mock.lastCall![2]).toBeUndefined();
    expect(download).toHaveBeenCalledTimes(2);
  });

  it.each(["image/jpeg", "image/png", "image/webp"])("crops %s to JPEG for PDF and Word", async (type) => {
    const withPhoto = { ...cv, content: { ...content, basics: { ...content.basics, photo: { path: "user-a/photo", x: 25, y: 75, zoom: 2 } } } };
    const source = new Blob([new Uint8Array([1, 2, 3])], { type });
    download.mockResolvedValue({ data: source, error: null });
    for (const format of ["pdf", "docx"] as const) {
      await exportFile("cv", format, { cv: withPhoto, job, template: "classic" });
      expect(pdf.fitCvPdf.mock.lastCall![2]).toEqual({ data: jpegBytes, type: "jpeg" });
      if (format === "docx") expect(docx.buildCvDocx.mock.lastCall![2]).toEqual({ data: jpegBytes, type: "jpeg" });
    }
    expect(createImageBitmap).toHaveBeenCalledWith(source);
    expect(context.drawImage).toHaveBeenCalledWith(image, 37.5, 37.5, 50, 50, 0, 0, 50, 50);
    expect(context.fillStyle).toBe("#fff");
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 50, 50);
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.9);
    expect(image.close).toHaveBeenCalledTimes(2);
  });

  it.each(["image/jpeg", "image/png", "image/webp"])("crops round %s photos to PNG with transparent corners for PDF and Word", async (type) => {
    const photo = { path: "user-a/photo", x: 25, y: 75, zoom: 2, shape: "round" as const };
    const withPhoto = { ...cv, content: { ...content, basics: { ...content.basics, photo } } };
    download.mockResolvedValue({ data: new Blob(["photo"], { type }), error: null });
    for (const format of ["pdf", "docx"] as const) {
      await exportFile("cv", format, { cv: withPhoto, job, template: "classic" });
      expect(pdf.fitCvPdf.mock.lastCall![2]).toEqual({ data: pngBytes, type: "png" });
      if (format === "docx") expect(docx.buildCvDocx.mock.lastCall![2]).toEqual({ data: pngBytes, type: "png" });
    }
    expect(context.fillRect).not.toHaveBeenCalled();
    expect(context.beginPath).toHaveBeenCalledTimes(2);
    expect(context.arc).toHaveBeenCalledWith(25, 25, 25, 0, 2 * Math.PI);
    expect(context.clip).toHaveBeenCalledTimes(2);
    expect(context.beginPath.mock.invocationCallOrder[0]).toBeLessThan(context.arc.mock.invocationCallOrder[0]!);
    expect(context.arc.mock.invocationCallOrder[0]).toBeLessThan(context.clip.mock.invocationCallOrder[0]!);
    expect(context.clip.mock.invocationCallOrder[0]).toBeLessThan(context.drawImage.mock.invocationCallOrder[0]!);
    expect(context.drawImage).toHaveBeenCalledWith(image, 37.5, 37.5, 50, 50, 0, 0, 50, 50);
    expect(HTMLCanvasElement.prototype.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png", 0.9);
    expect(image.close).toHaveBeenCalledTimes(2);
  });

  it.each(["decode", "canvas", "encode", "encode throws"])("still downloads PDF and Word after %s failure", async (failure) => {
    const withPhoto = { ...cv, content: { ...content, basics: { ...content.basics, photo: { path: "user-a/p.webp", x: 50, y: 50, zoom: 2 } } } };
    download.mockResolvedValue({ data: new Blob(["broken"], { type: "image/webp" }), error: null });
    if (failure === "decode") vi.mocked(createImageBitmap).mockRejectedValue(new Error("unreadable"));
    if (failure === "canvas") vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    if (failure === "encode") vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((callback) => callback(null));
    if (failure === "encode throws") vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(() => { throw new Error("encode failed"); });
    for (const format of ["pdf", "docx"] as const) {
      await expect(exportFile("cv", format, { cv: withPhoto, job, template: "classic" })).resolves.toMatchObject({ pages: 1, fits: true, tightened: false });
      expect(pdf.fitCvPdf.mock.lastCall![2]).toBeUndefined();
      if (format === "docx") expect(docx.buildCvDocx.mock.lastCall![2]).toBeUndefined();
    }
    expect(clicked).toHaveLength(2);
    if (failure !== "decode") expect(image.close).toHaveBeenCalledTimes(2);
  });

  it("still exports the CV when the photo can't be read", async () => {
    const withPhoto = { ...cv, content: { ...content, basics: { ...content.basics, photo: { path: "user-a/p.png", x: 50, y: 50, zoom: 2 } } } };
    download.mockResolvedValue({ data: null, error: new Error("gone") });
    await exportFile("cv", "pdf", { cv: withPhoto, job, template: "classic" });
    expect(pdf.fitCvPdf.mock.lastCall![2]).toBeUndefined();
    expect(clicked).toHaveLength(1);
  });

  it("builds the letter with the page's words in its language and one paragraph per blank-line block", async () => {
    const date = new Date("2026-11-08T12:00:00Z");
    await exportFile("letter", "pdf", { cv, job, template: "classic", date });
    expect(pdf.buildLetterPdf).toHaveBeenCalledWith(
      { greeting: "Stimată echipă de recrutare,", paragraphs: ["First paragraph.", "Second\nparagraph."], signOff: "Cu stimă," },
      { name: "Ștefan Ionescu", contact: ["s@example.test", "Cluj"], company: "Bolt", role: "Senior Backend Engineer", date },
      "ro",
    );
    expect(clicked[0]!.download).toBe("Stefan_Ionescu_Bolt_Senior_Backend_Engineer_Cover_letter.pdf");
  });

  it("downloads Word files from the docx builders with the same inputs", async () => {
    const date = new Date("2026-11-08T12:00:00Z");
    const step = { tight: true, fontSize: 9.5 };
    pdf.fitCvPdf.mockResolvedValue({ blob: new Blob(["measured"]), step, pages: 3, fits: false, content, left: [] });
    await expect(exportFile("cv", "docx", { cv, job, template: "compact" })).resolves.toMatchObject({ pages: 3, fits: false });
    expect(pdf.fitCvPdf).toHaveBeenCalledWith(content, "compact", undefined, []);
    expect(docx.buildCvDocx).toHaveBeenCalledWith(content, "compact", undefined, step);
    await exportFile("letter", "docx", { cv, job, template: "classic", date });
    expect(docx.buildLetterDocx.mock.lastCall![0].paragraphs).toEqual(["First paragraph.", "Second\nparagraph."]);
    expect(docx.buildLetterDocx.mock.lastCall![2]).toBe("ro");
    expect(clicked.map((c) => c.download)).toEqual([
      "Stefan_Ionescu_Bolt_Senior_Backend_Engineer.docx", "Stefan_Ionescu_Bolt_Senior_Backend_Engineer_Cover_letter.docx",
    ]);
  });

  it("gives the file at most four lines a role and what two pages had room for, says what it left out, and leaves the CV alone", async () => {
    const line = (id: string, text: string) => ({ id, text });
    const long = { id: "r1", company: "Emedi", title: "Analyst", location: "", startDate: "2021-03", endDate: "", current: true, description: "", notes: [],
      bullets: ["Kept the wiki", "Built SQL reports", "Ran standups", "Wrote SQL checks", "Planned sprints", "Tuned SQL queries"].map((text, i) => line(`b${i + 1}`, text)) };
    const big = { ...cv, language: "en", content: { ...emptyCv("en"), basics: content.basics, experience: [long] } } as unknown as TailoredCv;
    const sql = { ...job, keywords: ["SQL"], requirements: [] } as unknown as JobExtraction;
    // The fit found that one more line had to go.
    pdf.fitCvPdf.mockImplementation(async (given: CvContent, _template, _photo, steps: unknown[]) => ({
      blob: new Blob(["cv"]), step: { tight: true, fontSize: 10 }, pages: 2, fits: true, left: steps.slice(0, 1),
      content: { ...given, experience: [{ ...given.experience[0]!, bullets: given.experience[0]!.bullets.slice(1) }] },
    }));
    const result = await exportFile("cv", "docx", { cv: big, job: sql, template: "classic" });

    const [sent, , , steps] = pdf.fitCvPdf.mock.lastCall as [CvContent, unknown, unknown, { kind: string; bulletId?: string }[]];
    expect(sent.experience[0]!.bullets.map((b) => b.id)).toEqual(["b1", "b2", "b4", "b6"]);
    expect(steps[0]).toMatchObject({ kind: "line", bulletId: "b1" });
    // The Word file is built from the CV as fitted, not from the CV as stored.
    expect((docx.buildCvDocx.mock.lastCall![0] as CvContent).experience[0]!.bullets.map((b) => b.id)).toEqual(["b2", "b4", "b6"]);
    expect(result).toMatchObject({ pages: 2, fits: true, tightened: true,
      left: { count: 3, lines: [{ roleId: "r1", role: "Analyst · Emedi", texts: ["Kept the wiki", "Ran standups", "Planned sprints"] }], roles: [] } });
    expect(big.content.experience[0]!.bullets).toHaveLength(6);
  });

  it("refuses a letter export when there is no letter", async () => {
    await expect(exportFile("letter", "pdf", { cv: { ...cv, coverLetter: null }, job, template: "classic" })).rejects.toThrow();
    expect(clicked).toEqual([]);
  });
});
