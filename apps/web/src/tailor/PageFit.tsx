import { useEffect, useRef, useState } from "react";
import type { CvContent } from "@resumora/shared";
import { getTemplate, type TemplateId } from "../cv/page/templates.ts";
import type { ExportPhoto } from "../export/docx.ts";
import { photoFor } from "../export/export-files.ts";
import { outgoing } from "../export/fit-content.ts";
import { useT } from "../i18n/t.ts";

type Props = {
  content: CvContent;
  /** The copy's language (its Romanian letters are fixed for the count as they are for a file). */
  language: string;
  template: TemplateId | undefined;
  /** The CV is saved: the count is of what a download would hold, and the fit works on the saved CV. */
  saved: boolean;
  /** Fits the saved CV to two pages (what fits the job least is left out) and loads it again. */
  onFit(): Promise<{ fits: boolean }>;
};

/**
 * The tailored CV's length as a download would have it: its PDF is rendered and its pages counted a moment after each
 * save. Over two pages (after tighter spacing and a smaller font were tried), it says so and offers the fit. It never
 * stops the person from typing.
 */
export function PageFit({ content, language, template, saved, onFit }: Props) {
  const t = useT();
  const [count, setCount] = useState<{ pages: number; fits: boolean } | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "stuck" | "failed">("idle");
  const photo = useRef<{ key: string; value: ExportPhoto | undefined } | null>(null);
  useEffect(() => {
    if (!saved) return;
    let live = true;
    const timer = setTimeout(() => void (async () => {
      try {
        const id = getTemplate(template).id;
        const key = `${id}:${JSON.stringify(content.basics.photo ?? null)}`;
        if (photo.current?.key !== key) photo.current = { key, value: await photoFor(content, id) };
        const { fitCvPdf } = await import("../export/pdf.tsx");
        const fitted = await fitCvPdf(outgoing(content, null, language).content, id, photo.current.value);
        if (live) setCount({ pages: fitted.pages, fits: fitted.fits });
      } catch {
        if (live) setCount(null);
      }
    })(), 900);
    return () => { live = false; clearTimeout(timer); };
  }, [content, language, template, saved]);

  async function fit() {
    setState("busy");
    try {
      setState((await onFit()).fits ? "idle" : "stuck");
    } catch {
      setState("failed");
    }
  }
  if (!count) return null;
  if (count.fits) {
    return <p className="page-fit ui-small ui-muted" role="status">{t(count.pages === 1 ? "tailored.fit.onePage" : "tailored.fit.pages", { n: count.pages })}</p>;
  }
  return <p className="ui-notice page-fit" role="status">
    <span>{t(state === "stuck" ? "tailored.fit.stuck" : state === "failed" ? "tailored.fit.failed" : "tailored.fit.over", { n: count.pages })}</span>
    {state !== "stuck" && <button type="button" className="ui-btn ui-btn--sm" disabled={state === "busy" || !saved} onClick={() => void fit()}>
      {t(state === "busy" ? "tailored.fit.working" : "tailored.fit.action")}</button>}
  </p>;
}
