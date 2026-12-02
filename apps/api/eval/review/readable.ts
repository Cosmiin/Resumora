// One pair's result as a page a person can read the way a recruiter would: the CV's own lines, then the tailored ones.
import { bulletIssues, hasCedilla, type CvContent } from "@resumora/shared";
import type { Pair, Row } from "../tailor/run.ts";

const lines = (cv: CvContent) => cv.experience.map((role) => ({
  head: [role.title, role.company].filter(Boolean).join(" · "), bullets: role.bullets.map((bullet) => bullet.text),
}));
const skills = (cv: CvContent) => [...cv.technicalSkills, ...cv.professionalSkills].map((skill) => skill.name).join(", ");

/** Seconds spent in the model per kind of call, slowest first. */
export function timings(row: Row): { task: string; calls: number; seconds: number }[] {
  const by = new Map<string, { calls: number; ms: number }>();
  for (const call of row.calls) {
    const sum = by.get(call.task) ?? { calls: 0, ms: 0 };
    by.set(call.task, { calls: sum.calls + 1, ms: sum.ms + call.ms });
  }
  return [...by].map(([task, sum]) => ({ task, calls: sum.calls, seconds: Math.round(sum.ms / 100) / 10 })).sort((a, b) => b.seconds - a.seconds);
}

export function readable(pair: Pair, row: Row): string {
  const out = [`# ${pair.id}`, "", pair.description, ""];
  out.push(`Match: ${row.score1[0] ?? "—"} → ${row.score2 ?? "—"} · pages: ${row.pages ?? "—"} · left out by the fit: ${row.left ?? "—"} · cost: $${row.costUsd.toFixed(4)}`);
  out.push(`Problems: ${row.problems.length ? row.problems.join("; ") : "none"}`);
  if (row.fell.length) out.push(`Counts for less than with the Base CV: ${row.fell.join(", ")}`);
  if (row.invented.length) out.push(`Invented: ${row.invented.join("; ")}`);
  // Every label that is not a plain match at the end, next to what the Base CV's score said of it.
  const was = new Map((row.base?.labels ?? []).map((label) => [label.ref.toLowerCase(), label]));
  const say = (label: { status: string; inferred: boolean; evidence: string | null } | undefined) =>
    (label ? `${label.status}${label.inferred ? " (guess)" : ""}${label.evidence ? ` "${label.evidence}"` : ""}` : "—");
  const open = (row.final?.labels ?? []).filter((label) => label.status !== "met" || label.inferred || was.get(label.ref.toLowerCase())?.status !== "met");
  if (open.length) {
    out.push("", "Labels that are not a match at both ends (Base CV → tailored CV):");
    for (const label of open) {
      const what = label.kind === "requirement" ? pair.job.requirements[Number(label.ref.slice(1))]?.text ?? label.ref : label.ref.slice(2);
      out.push(`- ${what}: ${say(was.get(label.ref.toLowerCase()))} → ${say(label)}`);
    }
    out.push("");
  }
  const tailored = row.tailored;
  if (!tailored) return [...out, "", "No tailored CV: the run failed."].join("\n") + "\n";
  const many = bulletIssues(tailored).filter((issue) => issue.issue === "many").length;
  const cedilla = JSON.stringify(tailored).split("").some((letter) => hasCedilla(letter));
  out.push(`Hard rules: roles over four lines: ${many} · cedilla letters (ş, ţ) in the text: ${cedilla ? "yes" : "no"}`);
  out.push(`Time in the model: ${timings(row).map((item) => `${item.task} ${item.seconds}s (${item.calls})`).join(", ")}`, "");
  out.push("## Headline and summary", "", `- before: ${pair.cv.basics.titles.join(" / ")} — ${pair.cv.basics.summary}`,
    `- after: ${tailored.basics.titles.join(" / ")} — ${tailored.basics.summary}`, "");
  const before = lines(pair.cv);
  lines(tailored).forEach((role, index) => {
    out.push(`## ${role.head}`, "", "Before:", ...(before[index]?.bullets ?? []).map((text) => `- ${text}`), "", "After:", ...role.bullets.map((text) => `- ${text}`), "");
  });
  out.push("## Skills", "", `- before: ${skills(pair.cv)}`, `- after: ${skills(tailored)}`, "");
  return out.join("\n") + "\n";
}
