/**
 * Every AI call the API makes, in one list: what the call is for, which model tier answers it, the files that hold
 * its prompt text and how its answer is checked in code before it is used. The prompt text itself stays next to the
 * code that uses it; this list is the one place to see all of it.
 *
 * Versions. Each prompt file has a version and the hash of its text. `test/prompt-registry.test.ts` fails when
 * - a prompt file's text changed and its version here was not raised (the failure prints the new hash to put here);
 * - the code makes an AI call whose task is not in this list, or the list names a task the code no longer makes;
 * - a file writes a system prompt (a `…Prompt` constant or function) and has no version here.
 * So a prompt never changes unnoticed, and an eval report can name the versions it ran (`promptVersions`).
 * A file that holds its prompt next to the call (`enrich/tools.ts`, `tailor/layout-pass.ts`) is hashed whole: a
 * change of its code asks for the new hash too; raise the version only when the prompt's text changed.
 *
 * Tiers. "base" is the provider's everyday model (calls that ask for the cheap tier or for none), "strong" is the
 * provider's strong model when one is configured, "speech" is the speech-to-text session (no prompt of ours).
 */
export type Tier = "base" | "strong" | "speech";
export type Flow = "import" | "job" | "enrich" | "projects" | "tailor" | "letter";

export type PromptFile = {
  /** Under apps/api/src. */
  path: string;
  /** Raised by hand whenever the file's text changes. */
  version: number;
  /** First 12 hex characters of the SHA-256 of the file (line endings as "\n"). */
  hash: string;
};

export type PromptEntry = {
  /** The name the call is logged under in `ai_calls`. */
  task: string;
  flow: Flow;
  purpose: string;
  tier: Tier;
  /** Files (under apps/api/src) that hold this call's prompt text, shared rules included. */
  files: string[];
  /** What the code checks in the answer before it is used. */
  checks: string;
};

export const PROMPT_FILES: PromptFile[] = [
  { path: "imports/prompts.ts", version: 1, hash: "84df0c878d22" },
  { path: "jobs/prompts.ts", version: 1, hash: "da96203de96b" },
  { path: "enrich/prompts.ts", version: 1, hash: "905e6af321b4" },
  { path: "enrich/tools.ts", version: 1, hash: "86db50c89e39" },
  { path: "enrich/use-answers.ts", version: 1, hash: "2b7593cbd475" },
  { path: "enrich/shape.ts", version: 1, hash: "5a2d049990e0" },
  { path: "enrich/whole-role.ts", version: 1, hash: "cd564d6add44" },
  { path: "enrich/item-lines.ts", version: 1, hash: "57adc7ef6c19" },
  { path: "enrich/achievements.ts", version: 1, hash: "cc8d0843cc42" },
  { path: "enrich/focus-prompts.ts", version: 1, hash: "ff870d9da1a0" },
  { path: "enrich/rewrite-prompts.ts", version: 1, hash: "e43d2bf5d853" },
  { path: "enrich/skills-prompts.ts", version: 1, hash: "e946874dec08" },
  { path: "enrich/project-prompts.ts", version: 1, hash: "32bf29166f6b" },
  { path: "skill-name.ts", version: 1, hash: "a7b0d66d1fdc" },
  { path: "prompts/language.ts", version: 2, hash: "29c65aa7ceaa" },
  { path: "tailor/question-prompts.ts", version: 1, hash: "65d0a1f22597" },
  { path: "tailor/tone-examples.ts", version: 1, hash: "c69718cc1881" },
  { path: "tailor/score-prompts.ts", version: 2, hash: "eb1968516eff" },
  { path: "tailor/translate-prompts.ts", version: 2, hash: "47f211b78ca8" },
  { path: "tailor/section-prompts.ts", version: 2, hash: "b239641258ee" },
  { path: "tailor/layout-pass.ts", version: 1, hash: "3a2175af7abb" },
  { path: "tailor/letter-prompts.ts", version: 1, hash: "91786f1c479c" },
];

export const PROMPTS: PromptEntry[] = [
  // Import and job
  { task: "cv_admit", flow: "import", tier: "base", files: ["imports/prompts.ts"],
    purpose: "Says whether an uploaded file is a CV at all, from its first 8,000 characters.",
    checks: "Schema. A no stops the import before the long extraction." },
  { task: "cv_extract", flow: "import", tier: "base", files: ["imports/prompts.ts"],
    purpose: "Copies the uploaded CV into the app's CV structure, word for word.",
    checks: "CV schema; the copy is compared with the file's own text and what differs becomes a warning the person confirms." },
  { task: "job_extract", flow: "job", tier: "base", files: ["jobs/prompts.ts"],
    purpose: "Reads a job ad into title, company, requirements (must or nice, with a category), keywords and level.",
    checks: "Job schema; a page that is not a job ad is refused." },

  // Enrichment
  { task: "enrich_score", flow: "enrich", tier: "base", files: ["enrich/prompts.ts"],
    purpose: "Grades each line of a role on five checks, marks what the role shows, and writes the questions that would raise it.",
    checks: "Schema; the line ids must be the ones sent; the score is computed in code from the grades, never taken from the model." },
  { task: "enrich_tools", flow: "enrich", tier: "base", files: ["enrich/tools.ts", "enrich/prompts.ts"],
    purpose: "Suggests the tools each role likely used, for the person to tick.",
    checks: "Schema; unknown roles dropped, repeats removed, at most 8 a role; nothing is added until ticked." },
  { task: "enrich_role_facts", flow: "enrich", tier: "base", files: ["enrich/focus-prompts.ts", "enrich/prompts.ts"],
    purpose: "Turns the person's answers about a role into facts the writer may use.",
    checks: "Schema; a fact must rest on an answer or on the role's own text." },
  { task: "enrich_use_answers", flow: "enrich", tier: "base", files: ["enrich/use-answers.ts", "enrich/prompts.ts"],
    purpose: "Writes a role's lines again with the person's answers placed in them.",
    checks: "Schema; a line with a number or a name no answer or source gives is dropped; each change is graded before it is offered." },
  { task: "enrich_shape", flow: "enrich", tier: "base", files: ["enrich/shape.ts", "enrich/prompts.ts"],
    purpose: "Shapes a role: merges lines that say the same thing, orders them, keeps to four.",
    checks: "Schema; a merge that only joins lines with \"and\" is refused; no new facts." },
  { task: "enrich_whole_role", flow: "enrich", tier: "base", files: ["enrich/whole-role.ts", "enrich/prompts.ts"],
    purpose: "At the end of a role's questions, writes the role as a whole: each fact once, three lines when it can, four at most, with one sentence on what changed.",
    checks: "Schema; one to four lines of at most 440 characters; every number kept and none added; no line repeated; the new role is scored and refused when it scores lower or repeats itself; one more try with the remarks, then the line changes stay as they were." },
  { task: "enrich_better_line", flow: "enrich", tier: "base", files: ["enrich/focus-prompts.ts", "enrich/prompts.ts"],
    purpose: "Rewrites a held line that has no question, from its grades and the rubric.",
    checks: "Schema; the new text is graded and offered only when it beats what the line had to reach." },
  { task: "enrich_improve_bullet", flow: "enrich", tier: "base", files: ["enrich/focus-prompts.ts", "enrich/prompts.ts"],
    purpose: "Improves one line the person opened in the editor.",
    checks: "Schema; the facts check (numbers, names) against the role's text and the person's answer." },
  { task: "enrich_brain_dump", flow: "enrich", tier: "base", files: ["enrich/focus-prompts.ts", "enrich/prompts.ts"],
    purpose: "Turns free text the person typed or dictated about a role into lines.",
    checks: "Schema; the facts check against what the person said." },
  { task: "enrich_item_lines", flow: "enrich", tier: "base", files: ["enrich/item-lines.ts", "enrich/prompts.ts"],
    purpose: "Suggests lines for a lighter item (a course, a certificate, volunteering) from the item and one answer.",
    checks: "Schema; a line that brings a fact from elsewhere is dropped." },
  { task: "enrich_achievements", flow: "enrich", tier: "base", files: ["enrich/achievements.ts", "enrich/prompts.ts"],
    purpose: "Suggests key achievements from the saved roles.",
    checks: "Schema; each names a real role, uses no number that role lacks, repeats nothing listed; five at most." },
  { task: "enrich_skills", flow: "enrich", tier: "base", files: ["enrich/skills-prompts.ts", "enrich/prompts.ts", "skill-name.ts"],
    purpose: "Finds the skills the roles show and sorts the skills section into groups.",
    checks: "Schema; each skill rests on an exact quote from the person's text; names follow the skill-name rule; 15 at most." },
  { task: "enrich_rewrite_summary", flow: "enrich", tier: "base", files: ["enrich/rewrite-prompts.ts", "enrich/prompts.ts"],
    purpose: "Writes the CV's summary from the roles (streamed).",
    checks: "The facts check on the finished text; the person accepts it or not." },
  { task: "enrich_voice", flow: "enrich", tier: "speech", files: [],
    purpose: "Speech to text for a dictated answer. No prompt of ours.",
    checks: "A short-lived key per session; a daily limit per person." },

  // Projects
  { task: "project_questions", flow: "projects", tier: "base", files: ["enrich/project-prompts.ts", "enrich/prompts.ts"],
    purpose: "Asks up to six questions about one project, one per topic, each with options to tick.",
    checks: "Schema; tidied in code: one question a topic, options trimmed, unique, eight at most." },
  { task: "project_write", flow: "projects", tier: "base", files: ["enrich/project-prompts.ts", "enrich/prompts.ts"],
    purpose: "Writes a project's lines from its own text and the person's answers.",
    checks: "Schema; a tool or number the project's own text and answers do not have drops the line." },

  // Tailoring
  { task: "tailor_score", flow: "tailor", tier: "base", files: ["tailor/score-prompts.ts"],
    purpose: "Labels each requirement and keyword of the ad as met, partial or missing, with a quote from the CV as evidence.",
    checks: "Schema; the quote is read as the CV has it and must be on the CV, else the label falls to missing; a language level is compared in code; the total is computed in code." },
  { task: "tailor_questions", flow: "tailor", tier: "base", files: ["tailor/question-prompts.ts", "skill-name.ts"],
    purpose: "Writes the few questions that close the ad's gaps (asked once, and again only when the match would end lower).",
    checks: "Schema; capped per run and per role; a question about something the CV already shows is dropped." },
  { task: "tailor_tone_examples", flow: "tailor", tier: "base", files: ["tailor/tone-examples.ts"],
    purpose: "Shows one of the person's own lines in each tone, for the tone choice.",
    checks: "Schema; examples only, never written into the CV." },
  { task: "tailor_translate", flow: "tailor", tier: "strong", files: ["tailor/translate-prompts.ts", "prompts/language.ts"],
    purpose: "Translates the whole Base CV into the ad's language before tailoring, with the ad's own terms.",
    checks: "Schema; same ids and the same number of lines; names, companies and tools unchanged; a line whose numbers differ stays in the source language." },
  { task: "tailor_section", flow: "tailor", tier: "strong", files: ["tailor/section-prompts.ts", "prompts/language.ts", "skill-name.ts", "tailor/layout-pass.ts"],
    purpose: "Writes one section for the job: the summary, the skills, or one whole role at a time; a last call orders the sections and sets the headline.",
    checks: "Schema; each change is checked by tailor_verify and by the number and name checks; a role keeps one to four lines; Romanian letters are corrected in code." },
  { task: "tailor_verify", flow: "tailor", tier: "base", files: ["tailor/section-prompts.ts", "tailor/letter-prompts.ts"],
    purpose: "Checks tailored text (and the cover letter) against its sources and flags what the sources do not support.",
    checks: "Schema; a flagged change falls back to the Base wording unless the person confirms it." },

  // Cover letter
  { task: "tailor_letter", flow: "letter", tier: "strong", files: ["tailor/letter-prompts.ts"],
    purpose: "Writes the cover letter from the tailored CV and the ad.",
    checks: "Schema; tailor_verify reads it against the CV; the person edits it before use." },
];

/** The version of every prompt file, for a report to print next to its results. */
export function promptVersions(): Record<string, number> {
  return Object.fromEntries(PROMPT_FILES.map((file) => [file.path, file.version]));
}
