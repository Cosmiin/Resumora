import { z } from "zod";
import { sameSkill } from "../skill-name.ts";
import { applyGuesses, CvContentSchema, isLightTailorSection, MAX_TEXT, scoredItems, type CvContent, type LightTailorSection, type SectionKey, type TailoredCv, type TailorSection } from "@resumora/shared";
import { ApiError } from "../errors.ts";
import { withHeadline, type ItemReview } from "./accept.ts";
import type { TailorRepo } from "./repo.ts";
import { lightList, NEW_BULLET } from "./section-pass.ts";

export const ReviewItemBodySchema = z.object({
  section: z.string().min(1).max(40),
  key: z.string().min(1).max(MAX_TEXT),
  action: z.enum(["keep", "remove", "edit"]),
  text: z.string().trim().min(1).max(MAX_TEXT).optional(),
  version: z.number().int().min(1),
}).refine((body) => body.action !== "edit" || body.text !== undefined, { message: "Edit needs the new text." });
export type ReviewItemBody = z.infer<typeof ReviewItemBodySchema>;

const isLight = (section: string): section is "achievements" | LightTailorSection => section === "achievements" || isLightTailorSection(section as TailorSection);
const changed = () => new ApiError(409, "item_changed", "This item changed since it was tailored. Reload and try again.");

/** Items with a stable id and their text fields: roles, projects and volunteering with their bullets, skills, awards, languages. */
function itemsOf(cv: CvContent): Array<Record<string, unknown> & { id: string }> {
  const roles = scoredItems(cv).map(({ item }) => item);
  const lined = [...cv.awards, ...cv.courses, ...cv.publications, ...cv.interests].flatMap((item) => item.bullets ?? []);
  return [...roles, ...roles.flatMap((role) => role.bullets), ...cv.technicalSkills, ...cv.professionalSkills,
    ...cv.awards, ...cv.languages, ...lined] as Array<Record<string, unknown> & { id: string }>;
}
/** The text field of an item whose value is the reviewed text (the field the tailoring wrote). */
function fieldOf(item: Record<string, unknown>, text: string): string | undefined {
  return Object.keys(item).find((field) => field !== "id" && item[field] === text);
}

/**
 * The guided review's decision on one reviewed item (GuideA): marks it reviewed, and
 * remove puts the Base wording back (or drops a new skill), edit saves the typed text.
 * Same version check as the editor: a stale version is 409 version_conflict.
 */
export async function reviewItem(tailor: TailorRepo, id: string, body: ReviewItemBody): Promise<TailoredCv | null> {
  const doc = await tailor.readTailoredCv(id);
  if (!doc) return null;
  const conflict = () => new ApiError(409, "version_conflict", "This tailored CV was saved somewhere else first.");
  if (doc.version !== body.version) throw conflict();
  const review = structuredClone((doc.review ?? {}) as Record<string, Record<string, ItemReview>>);
  // Own entries only: a key like "__proto__" or "toString" must never reach the object's prototype.
  const items = Object.hasOwn(review, body.section) ? review[body.section] : undefined;
  const item = items && typeof items === "object" && Object.hasOwn(items, body.key) ? items[body.key] : undefined;
  if (!item || typeof item !== "object") throw new ApiError(404, "not_found", "This item isn't in the review.");
  const content = structuredClone(doc.content);
  const next: ItemReview = { ...item, reviewed: true };
  const keep = body.action !== "remove";
  const text = body.action === "edit" ? body.text! : item.text;

  // An order or a hidden item is a choice between two states: there is no wording to edit.
  const choice = (body.section === "layout" && body.key === "layout") || (isLight(body.section) && (body.key === "order" || body.key.startsWith("hide:")));
  if (choice && body.action === "edit") throw new ApiError(400, "invalid_request", "This choice can't be edited.");
  if (body.section === "layout" && body.key === "headline") {
    // The proposed headline is the person's choice: used (theirs, when they typed one), or their own titles as they were.
    content.basics.titles = keep ? withHeadline(doc.baseSnapshot.basics.titles, text) : [...doc.baseSnapshot.basics.titles];
  } else if (body.section === "layout" && body.key === "layout") {
    // The proposed section order, or the person's own. An order that no longer names every section is left alone.
    const order = keep ? item.text.split(",") as SectionKey[] : doc.baseSnapshot.layout.order;
    const current = new Set<string>(content.layout.order);
    if (order.length !== current.size || !order.every((key) => current.has(key))) throw changed();
    content.layout.order = [...order];
  } else if (isLight(body.section) && (body.key === "order" || body.key.startsWith("hide:"))) {
    // A lighter section's order, or an item hidden for this job: the tailoring's choice, or the person's own again.
    const list = lightList(content, body.section);
    const own = lightList(doc.baseSnapshot, body.section);
    if (body.key === "order") {
      const ids = keep ? item.text.split(",").map((part) => part.trim()) : own.map((entry) => entry.id);
      const byId = new Map(list.map((entry) => [entry.id, entry]));
      if (ids.length !== list.length || new Set(ids).size !== ids.length || !ids.every((part) => byId.has(part))) throw changed();
      list.splice(0, list.length, ...ids.map((part) => byId.get(part)!));
    } else {
      const id = body.key.slice("hide:".length);
      const target = list.find((entry) => entry.id === id);
      if (!target) throw changed();
      if (keep || own.find((entry) => entry.id === id)?.hidden) target.hidden = true;
      else delete target.hidden;
    }
  } else if (body.key.startsWith("summary#")) {
    // A guessed phrase of the summary: cut it out, or put the typed text in its place.
    if (body.action !== "keep") {
      if (!content.basics.summary.includes(item.text)) throw changed();
      content.basics.summary = applyGuesses(content.basics.summary, [{ text: item.text, reason: item.reason ?? "" }], [{ keep, text }]);
    }
  } else if (body.key.startsWith("new-skill:")) {
    const name = item.text.trim().toLowerCase();
    const lists = [content.technicalSkills, content.professionalSkills];
    const skill = lists.flatMap((list) => list).find((s) => sameSkill(s.name) === sameSkill(name));
    if (body.action !== "keep" && !skill) throw changed();
    // A skill the Base CV already has isn't new: Remove leaves it in place.
    const inBase = [...doc.baseSnapshot.technicalSkills, ...doc.baseSnapshot.professionalSkills].some((s) => sameSkill(s.name) === sameSkill(name));
    if (body.action === "remove" && !inBase) for (const list of lists) list.splice(0, list.length, ...list.filter((s) => s !== skill));
    if (body.action === "edit") skill!.name = text;
  } else if (body.key.startsWith(`${NEW_BULLET}:`)) {
    // A line the tailoring added to a role: Remove takes it out, Edit rewords it.
    if (body.action !== "keep") {
      const role = content.experience.find((entry) => entry.bullets.some((bullet) => bullet.id === body.key));
      if (!role) throw changed();
      if (keep) role.bullets.find((bullet) => bullet.id === body.key)!.text = text;
      else role.bullets = role.bullets.filter((bullet) => bullet.id !== body.key);
    }
  } else if (body.key === "summary") {
    if (body.action !== "keep") content.basics.summary = keep ? text : doc.baseSnapshot.basics.summary;
  } else if (body.action !== "keep") {
    const target = itemsOf(content).find((i) => i.id === body.key);
    const field = target && fieldOf(target, item.text);
    if (!target || !field) throw changed();
    const original = itemsOf(doc.baseSnapshot).find((i) => i.id === body.key)?.[field];
    target[field] = keep ? text : typeof original === "string" ? original : target[field];
  }

  next.kept = keep;
  next.text = text;
  const section = items!;
  if (body.key.startsWith("new-skill:") && body.action === "edit") {
    // A new skill is reviewed by its name: the edited name is its key now.
    delete section[body.key];
    section[`new-skill:${text}`] = next;
  } else section[body.key] = next;

  // Same limits as the editor's save (an edited phrase can make the summary too long).
  const parsed = CvContentSchema.safeParse(content);
  if (!parsed.success) throw new ApiError(400, "invalid_content", "This text is too long for the CV.");
  // Any decision can change what a recruiter reads (a guess the person keeps counts from then on), so the copy reads as
  // edited since its score until the score is worked out again: the review route does that at once (design 6.12).
  if (await tailor.saveTailoredCv(doc.id, doc.version, { content: parsed.data, review, score: doc.score, scoreStale: true }) === "conflict") throw conflict();
  return tailor.readTailoredCv(doc.id);
}
