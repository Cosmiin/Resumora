import { hasUnknownNumber, pastTenseNote, startsInPresentTense, type Locale, type Proposal, type TailorFlag as Flag } from "@resumora/shared";

/** Fields that name the employer, the role or its dates: tailoring never changes them. */
export const ENTITY_FIELDS = ["company", "title", "startDate", "endDate"] as const;
type EntityField = (typeof ENTITY_FIELDS)[number];

export type CheckContext = {
  /** CV text, notes, facts and answers the proposal may draw on. */
  sources: string[];
  pastRole?: boolean;
  /** A current role's line that the person wrote in the past tense: the rewrite keeps the past too. */
  pastLine?: boolean;
  locale?: Locale;
  /** The item's current entity fields, for experience roles. */
  original?: Partial<Record<EntityField, string>>;
};

const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}.#+-]*[\p{L}\p{N}#+]|[\p{L}\p{N}]/gu;

/** "e.g", "i.e": single letters joined by dots. "1st", "3rd": ordinals. Neither is a tool. */
const NOT_TOOL = /^(?:\p{L}(?:\.\p{L})+|\d+(?:st|nd|rd|th))$/iu;

/**
 * Words that look like a tool or technology name: "AWS", "PostgreSQL", "Node.js", "C#", or a capitalised word
 * mid-sentence. A one-word name field (a skill like "Kubernetes") counts too.
 */
function toolNames(text: string, nameField: boolean): string[] {
  return text.split(/[.!?]\s+|\n/).flatMap((sentence) => [...sentence.matchAll(TOKEN)].flatMap((match, index) => {
    const word = match[0];
    if (NOT_TOOL.test(word)) return [];
    const technical = /\p{Ll}\p{Lu}/u.test(word) || (/^\p{Lu}{2,}$/u.test(word)) || (/\p{L}/u.test(word) && /[#+.\d]/.test(word));
    const capitalised = (index > 0 || (nameField && !/\s/.test(text.trim()))) && /^\p{Lu}/u.test(word);
    return technical || capitalised ? [word] : [];
  }));
}

/** Tool-like names in `text` that none of the sources has (a guess never makes a tool up). */
/** A skill's name, and a new skill's field (its group): a lone capitalised word there is a tool name. */
const SKILL_FIELDS = new Set(["name", "technicalSkills", "professionalSkills"]);

export function unknownTools(text: string, sources: string[], nameField = false): string[] {
  const known = new Set(sources.flatMap((source) => [...source.matchAll(TOKEN)].map((match) => match[0].toLowerCase())));
  return [...new Set(toolNames(text, nameField).filter((word) => !known.has(word.toLowerCase())))];
}

/**
 * Code checks for one proposal (the truth rule): invented numbers, changed employer/title/dates, tools no source
 * has (inferred or not), and a guess without a reason naming its basis.
 */
export function checkProposal(proposal: Proposal, ctx: CheckContext): Flag[] {
  const field = proposal.field as EntityField;
  if ((ENTITY_FIELDS as readonly string[]).includes(field)) {
    const before = ctx.original?.[field];
    return before !== undefined && proposal.text.trim() !== before.trim()
      ? [{ rule: "entity", detail: `${field} must stay "${before}"` }] : [];
  }
  const flags: Flag[] = [];
  if (hasUnknownNumber(proposal.text, ctx.sources)) flags.push({ rule: "number", detail: "A number that isn't in your CV, notes or answers" });
  const unknown = unknownTools(proposal.text, ctx.sources, SKILL_FIELDS.has(proposal.field));
  if (unknown.length > 0) flags.push({ rule: "tool", detail: unknown.join(", ") });
  if (proposal.inferred && !proposal.reason?.trim()) flags.push({ rule: "guess", detail: "A guess without a reason" });
  if ((ctx.pastRole || ctx.pastLine) && ctx.locale && (proposal.field === "text" || proposal.field === "description") &&
    startsInPresentTense(proposal.text, ctx.locale)) {
    flags.push({ rule: "tense", detail: pastTenseNote(ctx.locale, !!ctx.pastRole) });
  }
  return flags;
}
