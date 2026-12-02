import type { TailoredCv, TailorRun } from "@resumora/shared";
import { getTemplate } from "../cv/page/templates.ts";
import { photoFor } from "../export/export-files.ts";
import { fitTailored, getTailored } from "./tailored-api.ts";

/**
 * Fits the stored tailored CV to two pages. The server settles it (at most four lines a role, Romanian letters) and
 * names, in order, what may be left out; a page count exists only where the PDF is rendered, so the browser finds the
 * fewest of those steps that fit (layout first) and the server leaves exactly those out. Returns the CV as it then
 * stands, its page count, and how many things were left out.
 */
export async function fitStored(id: string): Promise<{ cv: TailoredCv; pages: number; fits: boolean; left: number }> {
  const doc = await getTailored(id);
  const { cv, steps } = await fitTailored(doc.id, doc.version);
  const template = getTemplate(cv.template).id;
  const { fitCvPdf } = await import("../export/pdf.tsx");
  const fitted = await fitCvPdf(cv.content, template, await photoFor(cv.content, template), steps);
  if (fitted.left.length === 0) return { cv, pages: fitted.pages, fits: fitted.fits, left: 0 };
  const cut = await fitTailored(cv.id, cv.version, fitted.left.length);
  return { cv: cut.cv, pages: fitted.pages, fits: fitted.fits, left: fitted.left.length };
}

/** The fit of a run's CV, before its score. */
export async function fitRun(run: Pick<TailorRun, "tailoredCvId">): Promise<void> {
  if (run.tailoredCvId) await fitStored(run.tailoredCvId);
}
