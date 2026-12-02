import { useT } from "../i18n/t.ts";
import type { MessageKey } from "../i18n/en.ts";
import type { ExportResult } from "./export-files.ts";
import type { LeftOut } from "./fit-content.ts";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** What was left out, in a few words: "lines: 6, older roles: 2, part of the summary". */
export function leftOutSummary(left: LeftOut, t: T): string {
  const lines = left.lines.reduce((sum, role) => sum + role.texts.length, 0);
  return [
    lines > 0 && t("cvs.export.left.lines", { n: lines }),
    left.roles.length > 0 && t("cvs.export.left.roles", { n: left.roles.length }),
    left.summary && t("cvs.export.left.summary"),
    left.items > 0 && t("cvs.export.left.items", { n: left.items }),
  ].filter(Boolean).join(", ");
}

/** What was left out, role by role: the lines by their text, a role left out whole by its name. */
export function LeftOutList({ left }: { left: LeftOut }) {
  const t = useT();
  return <ul className="left-out">
    {left.lines.map((role) => <li key={role.roleId}><b>{role.role}</b>
      <ul>{role.texts.map((text, i) => <li key={i}>{text}</li>)}</ul>
    </li>)}
    {left.roles.map((role, i) => <li key={`whole-${i}`}><b>{role}</b> <span className="ui-muted">{t("cvs.export.left.wholeRole")}</span></li>)}
  </ul>;
}

/**
 * Under a download: what fitting the file to two pages took. Things left out are named (and nothing was deleted from
 * the CV); tighter spacing alone is said in a line; a file still too long says so.
 */
export function ExportNotes({ file }: { file: ExportResult | null | undefined }) {
  const t = useT();
  if (!file) return null;
  const left = file.left && file.left.count > 0 ? file.left : null;
  return <>
    {left && <div className="ui-notice ui-notice--info export-left" role="status">
      <p>{t("cvs.export.left", { list: leftOutSummary(left, t) })}</p>
      {left.lines.length + left.roles.length > 0 && <details>
        <summary>{t("cvs.export.left.show")}</summary>
        <LeftOutList left={left} />
      </details>}
    </div>}
    {!left && file.tightened && file.fits !== false && <p className="ui-notice ui-notice--info" role="status">{t("cvs.export.tightened")}</p>}
    {file.fits === false && <p className="ui-notice" role="status">{t("export.tooLong", { pages: file.pages ?? 0 })}</p>}
  </>;
}
