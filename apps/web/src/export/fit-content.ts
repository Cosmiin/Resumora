import {
  capBullets, fixDiacritics, relevance, scoredItems, shortenSteps,
  type CvContent, type JobExtraction, type ShortenStep,
} from "@resumora/shared";

/**
 * The fewest steps, taken from the start of the fit's list, that bring the CV within `maxPages`. `pagesWith(n)` renders
 * the CV with the first n steps left out and counts its pages. Leaving more out never makes a CV longer, so the list
 * is halved each time: about log2(n) renders. The caller has already seen that the CV as it is (n = 0) is too long.
 * `fits` is false when even every step leaves it too long.
 */
export async function fewestSteps(
  total: number, pagesWith: (n: number) => Promise<number>, maxPages: number,
): Promise<{ applied: number; pages: number; fits: boolean }> {
  const all = await pagesWith(total);
  if (all > maxPages) return { applied: total, pages: all, fits: false };
  let tooLong = 0;
  let fits = total;
  let pages = all;
  while (fits - tooLong > 1) {
    const middle = (tooLong + fits) >> 1;
    const count = await pagesWith(middle);
    if (count <= maxPages) { fits = middle; pages = count; } else tooLong = middle;
  }
  return { applied: fits, pages, fits: true };
}

/**
 * A CV as a file may show it (the hard rules, for a CV the server has not settled: the Base CV, a tailored one edited
 * since): at most four lines a role, the ones that fit the job best, and comma-below letters in Romanian. `capped`
 * names the lines left out for that, `steps` what a 2-page fit may still leave out, in order. The CV given is not
 * changed: only the file is shorter. `language`: a tailored copy's own language, when it is not the content's locale.
 */
export function outgoing(
  cv: CvContent, job: Pick<JobExtraction, "keywords" | "requirements"> | null, language: string = cv.locale,
): { content: CvContent; capped: ShortenStep[]; steps: ShortenStep[] } {
  const { cv: short, cut } = capBullets(cv, relevance(cv, { job }));
  const content = fixDiacritics(short, language);
  return {
    content,
    capped: cut.map(({ list, roleId, bullet }) => ({ kind: "line", list, roleId, bulletId: bullet.id })),
    steps: shortenSteps(content, relevance(content, { job })),
  };
}

/** What was left out, for the person to read: each role's lines, the roles gone whole, and the rest as counts. */
export type LeftOut = {
  lines: { roleId: string; role: string; texts: string[] }[];
  roles: string[];
  summary: boolean;
  items: number;
  /** Everything left out, counted: 0 means the CV is whole. */
  count: number;
};

const named = (role: { title: string; company: string }) => [role.title.trim(), role.company.trim()].filter(Boolean).join(" · ");

/**
 * What `before` holds that `after` no longer shows: lines, and whole roles (a tailored copy against the person's own
 * wording it was made from). Blank lines are not counted.
 */
export function missingFrom(before: CvContent, after: CvContent): LeftOut {
  const shown = new Map(scoredItems(after).map(({ item }) => [item.id, new Set(item.bullets.map((line) => line.id))]));
  const lines: LeftOut["lines"] = [];
  const roles: string[] = [];
  for (const { item } of scoredItems(before)) {
    const kept = shown.get(item.id);
    if (!kept) { roles.push(named(item)); continue; }
    const texts = item.bullets.filter((line) => line.text.trim() && !kept.has(line.id)).map((line) => line.text);
    if (texts.length > 0) lines.push({ roleId: item.id, role: named(item), texts });
  }
  return { lines, roles, summary: false, items: 0, count: lines.reduce((sum, role) => sum + role.texts.length, roles.length) };
}

/** The steps applied to `before`, in words: `before` is the CV as it was, which still holds everything they name. */
export function leftOut(before: CvContent, steps: readonly ShortenStep[]): LeftOut {
  const gone = new Set(steps.flatMap((step) => (step.kind === "role" ? [step.roleId]
    : step.kind === "item" && (step.section === "volunteering" || step.section === "projects") ? [step.id] : [])));
  const cut = new Set(steps.flatMap((step) => (step.kind === "line" ? [step.bulletId] : [])));
  const roles = scoredItems(before).map(({ item }) => item);
  return {
    // A role that went whole is named once, not line by line.
    lines: roles.filter((role) => !gone.has(role.id)).flatMap((role) => {
      const texts = role.bullets.filter((line) => cut.has(line.id)).map((line) => line.text);
      return texts.length > 0 ? [{ roleId: role.id, role: named(role), texts }] : [];
    }),
    roles: roles.filter((role) => gone.has(role.id)).map(named),
    summary: steps.some((step) => step.kind === "summary"),
    items: steps.filter((step) => step.kind === "item" && step.section !== "volunteering" && step.section !== "projects").length,
    count: steps.length,
  };
}
