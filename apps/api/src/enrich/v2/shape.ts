import {
  LINE_MAX_CHARS, ROLE_LINES_MAX, analysisFingerprint, findScored, hasUnknownNumber, lostFacts,
  type Bullet, type CvContent, type Experience, type Locale, type ShapeAnswer, type ShapeProposal,
} from "@resumora/shared";
import { z } from "zod";
import { callModel, type ModelDeps } from "../../ai/call-model.ts";
import type { CvRepo } from "../../cv/repo.ts";
import { ApiError } from "../../errors.ts";
import { closestSystem, readSystem, step2System, step2User } from "./prompts.ts";

export type V2Deps = {
  cv: CvRepo; model: ModelDeps; userId: string;
  /** The app's language: reasons, questions and explanations are written in it. Absent: the CV's language. */
  questionLanguage?: Locale;
};

const Step2Schema = z.object({
  work: z.array(z.object({ piece: z.string(), lines: z.array(z.string()) })),
  proposals: z.array(z.object({ kind: z.enum(["merge", "split", "shorten"]), lines: z.array(z.string()), newLines: z.array(z.string()), reason: z.string() })),
});
const ClosestSchema = z.object({ lines: z.array(z.string()), newLine: z.string(), reason: z.string() });
const ReadSchema = z.object({ readable: z.array(z.object({ id: z.string(), ok: z.boolean(), why: z.string() })) });

type Draft = Omit<ShapeProposal, "id">;

export const notSaved = () => new ApiError(409, "not_saved", "Your latest changes aren't saved yet. Try again in a moment.");

/** The role as saved, when `fingerprint` still matches it; a project is not a role. */
export async function savedRole(cv: CvRepo, roleId: string, fingerprint: string): Promise<{ role: Experience; locale: Locale; content: CvContent }> {
  const { content } = await cv.get();
  const found = findScored(content, roleId);
  if (found?.kind === "project") throw new ApiError(400, "not_scored", "Projects aren't scored.");
  if (!found || analysisFingerprint(found.item, content.locale) !== fingerprint) throw notSaved();
  return { role: found.item, locale: content.locale, content };
}

/**
 * Letters only Romanian uses: a line in a CV of another language must not have them (the model drifted into the app's
 * language). "â" and "î" are left out: French uses them too.
 */
const RO_LETTERS = /[ășțşţĂȘȚŞŢ]/;
/** Words with those letters; a name the source lines already have ("Timișoara") is fine. */
const romanianWords = (text: string) => (text.match(/[\p{L}]+/gu) ?? []).filter((w) => RO_LETTERS.test(w)).map((w) => w.toLowerCase());

/**
 * The code's checks on a proposal (P4, P10, P13): its lines exist and are not used by an earlier proposal, its shape
 * fits its kind, nothing is lost or invented, every new line is at most 500 characters and in the CV's language.
 */
function passes(p: Draft, bullets: readonly Bullet[], used: ReadonlySet<string>, locale: Locale): boolean {
  if (!p.lines.length || p.lines.some((id) => used.has(id)) || new Set(p.lines).size !== p.lines.length) return false;
  const sources = p.lines.map((id) => bullets.find((b) => b.id === id)?.text);
  if (sources.some((t) => t === undefined)) return false;
  const newLines = p.newLines.map((t) => t.trim()).filter(Boolean);
  if (newLines.length !== p.newLines.length || !newLines.length) return false;
  const many = p.kind === "merge" || p.kind === "closest";
  if (many ? p.lines.length < 2 || newLines.length !== 1 : p.lines.length !== 1) return false;
  if (p.kind === "closest" && p.lines.length !== 2) return false;
  if (p.kind === "split" ? newLines.length < 2 : newLines.length !== 1) return false;
  if (newLines.some((t) => t.length > LINE_MAX_CHARS)) return false;
  if (locale !== "ro" && newLines.some((t) => romanianWords(t).some((w) => !romanianWords(sources.join(" ")).includes(w)))) return false;
  const joined = newLines.join(" ");
  return !hasUnknownNumber(joined, sources as string[]) && !lostFacts(sources as string[], joined, locale).length;
}

/** The role after the proposals, for the "closest" step: merged lines take the place of their first line. */
function applied(bullets: readonly Bullet[], proposals: readonly Draft[]): Bullet[] {
  const out: Bullet[] = [];
  for (const b of bullets) {
    const p = proposals.find((x) => x.lines.includes(b.id));
    if (!p) out.push(b);
    else if (p.lines[0] === b.id) p.newLines.forEach((text, i) => out.push({ id: `${b.id}~${i + 1}`, text }));
  }
  return out;
}

const SHAPE_TOKENS = (lines: number) => Math.min(6000, 800 + 350 * lines);

/**
 * Step 2 of the enrichment for one role (5 Dec 2026): the model proposes merges, splits and shortens; the code keeps
 * those that lose and invent nothing; when more than 4 lines would remain, one more call proposes the two closest
 * (P11); a readability call drops new lines a recruiter would not understand (P10, P16). Nothing is saved: the person
 * accepts each proposal. A failed model call means no proposals, so the flow goes on.
 */
export async function shapeRole(deps: V2Deps, input: { roleId: string; fingerprint: string }): Promise<ShapeAnswer> {
  const { role, locale } = await savedRole(deps.cv, input.roleId, input.fingerprint);
  if (!role.bullets.length) return { proposals: [] };
  const appLang = deps.questionLanguage ?? locale;
  const ask = async <S extends z.ZodType>(task: string, schema: S, system: string, user: string, lines: number): Promise<z.infer<S> | null> => {
    try {
      return await callModel(deps.model, { userId: deps.userId, task, schema, system, user, maxOutputTokens: SHAPE_TOKENS(lines) });
    } catch (err) {
      if (err instanceof ApiError) throw err;
      return null;
    }
  };

  const answer = await ask("enrich_v2_shape", Step2Schema, step2System(appLang), step2User(role), role.bullets.length);
  if (!answer) return { proposals: [] };
  const used = new Set<string>();
  const kept: Draft[] = [];
  for (const p of answer.proposals) {
    if (!passes(p, role.bullets, used, locale)) continue;
    kept.push({ ...p, newLines: p.newLines.map((t) => t.trim()) });
    p.lines.forEach((id) => used.add(id));
  }

  const after = applied(role.bullets, kept);
  if (after.length > ROLE_LINES_MAX) {
    const c = await ask("enrich_v2_closest", ClosestSchema, closestSystem(appLang), step2User({ ...role, bullets: after }), after.length);
    // Only two lines of the role as saved: each proposal stands on its own, so the person can accept any of them.
    const closest: Draft | null = c ? { kind: "closest", lines: c.lines, newLines: [c.newLine.trim()], reason: c.reason } : null;
    if (closest && passes(closest, role.bullets, used, locale)) kept.push(closest);
  }

  if (kept.length) {
    const lines = kept.flatMap((p, i) => p.newLines.map((text, li) => ({ id: `p${i}_${li}`, text })));
    const read = await ask("enrich_v2_read", ReadSchema, readSystem(appLang), JSON.stringify({ title: role.title, company: role.company, lines }), lines.length);
    const bad = new Set((read?.readable ?? []).filter((x) => !x.ok).map((x) => x.id.split("_")[0]));
    return { proposals: kept.filter((_, i) => !bad.has(`p${i}`)).map((p, i) => ({ id: `p${i + 1}`, ...p })) };
  }
  return { proposals: [] };
}
