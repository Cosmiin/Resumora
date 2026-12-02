import type { CvContent, JobExtraction, TailoredCv } from "@resumora/shared";
import { cropPhoto } from "../cv/panel/shrink-photo.ts";
import { getTemplate, type TemplateId } from "../cv/page/templates.ts";
import { supabase } from "../lib/supabase.ts";
import { letterWords } from "../tailor/LetterPage.tsx";
import type { ExportPhoto, LetterDocxInput, LetterHeader } from "./docx.ts";
import { exportFileName } from "./file-name.ts";
import { leftOut, outgoing, type LeftOut } from "./fit-content.ts";

export type ExportKind = "cv" | "letter";
export type ExportFormat = "pdf" | "docx";
/** What an export needs of a CV: a tailored one as stored, or the base CV (no job, no cover letter). */
export type ExportCv = Pick<TailoredCv, "content" | "language" | "coverLetter">;
export type ExportInput = { cv: ExportCv; job: JobExtraction | null; template: TemplateId; date?: Date };
/**
 * The file that was downloaded. For a CV: how long it is after fitting; `tightened` when spacing or text size had to
 * shrink to fit; `left` what the file leaves out of the CV (lines past four a role, and whatever two pages had no room
 * for); `fits` is false only when nothing more could be left out and it is still over 2 pages.
 */
export type ExportResult = { name: string; pages?: number; fits?: boolean; tightened?: boolean; left?: LeftOut };

type ItemReview = { kept?: boolean; inferred?: boolean; reviewed?: boolean; text?: string };

/** Texts of the kept inferred items nobody has reviewed yet (the export warns about them). */
export function unreviewedItems(review: TailoredCv["review"]): string[] {
  const items: string[] = [];
  for (const section of Object.values(review ?? {})) {
    if (!section || typeof section !== "object") continue;
    for (const item of Object.values(section as Record<string, ItemReview>)) {
      if (item?.kept && item.inferred && !item.reviewed) items.push(item.text ?? "");
    }
  }
  return items;
}

/** The photo's bytes for a template that shows it; a photo that can't be read is left out, never blocks the export. */
export async function photoFor(content: CvContent, template: TemplateId): Promise<ExportPhoto | undefined> {
  const photo = content.basics.photo;
  if (!photo || getTemplate(template).photo === null) return undefined;
  try {
    const { data, error } = await supabase.storage.from("cv-photos").download(photo.path);
    if (error || !data) return undefined;
    const cropped = await cropPhoto(data, photo);
    if (!cropped) return undefined;
    return { data: new Uint8Array(await cropped.arrayBuffer()), type: photo.shape === "round" ? "png" : "jpeg" };
  } catch {
    return undefined;
  }
}

/** The letter's words exactly as the letter page shows them: greeting and sign-off in the letter's language. */
function letterParts(input: ExportInput): { letter: LetterDocxInput; header: LetterHeader } {
  const { cv, job } = input;
  if (!cv.coverLetter) throw new Error("This CV has no cover letter yet.");
  const basics = cv.content.basics;
  const date = input.date ?? new Date();
  const role = job?.title ?? "";
  const company = job?.company ?? "";
  const words = letterWords(cv.language, { role, company, hiringManager: cv.coverLetter.hiringManager, date });
  const paragraphs = cv.coverLetter.body.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  const contact = [basics.email, basics.phone, basics.location, basics.website, basics.linkedin].filter((part) => part?.trim());
  return {
    letter: { greeting: words.greeting, paragraphs, signOff: words.signOff },
    header: { name: basics.fullName, contact, company, role, date },
  };
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Builds the file in the browser and downloads it. The builders load on first use (they're large).
 * A CV file follows the hard rules whatever the CV holds: at most four lines a role (the ones that fit the job best)
 * and at most 2 pages, fitted through the PDF (layout first, then leaving out the least relevant content). The Word
 * file reuses what the PDF needed. Only the file is shorter: the CV is not changed.
 */
export async function exportFile(kind: ExportKind, format: ExportFormat, input: ExportInput): Promise<ExportResult> {
  const name = input.cv.content.basics.fullName;
  const company = input.job?.company ?? "";
  const role = input.job?.title ?? "";
  if (kind === "letter") {
    const { letter, header } = letterParts(input);
    const build = format === "pdf" ? (await import("./pdf.tsx")).buildLetterPdf : (await import("./docx.ts")).buildLetterDocx;
    const file = exportFileName(name, company, `${role} Cover letter`, format);
    save(await build(letter, header, input.cv.language), file);
    return { name: file };
  }
  const photo = await photoFor(input.cv.content, input.template);
  const out = outgoing(input.cv.content, input.job, input.cv.language);
  const fitted = await (await import("./pdf.tsx")).fitCvPdf(out.content, input.template, photo, out.steps);
  const blob = format === "pdf"
    ? fitted.blob
    : await (await import("./docx.ts")).buildCvDocx(fitted.content, input.template, photo, fitted.step);
  const file = exportFileName(name, company, role, format);
  save(blob, file);
  return { name: file, pages: fitted.pages, fits: fitted.fits, tightened: fitted.step.tight, left: leftOut(input.cv.content, [...out.capped, ...fitted.left]) };
}
