// What the tailoring questions keep between jobs (design 2026-12-09, 6.8 and 6.10): the person's answers, once per
// tool, skill, language or certificate; the questions prepared for a job; and the answers of earlier runs.
import { z } from "zod";
// The tailoring question: the package's plain `Question` is the enrichment's.
import {
  AnswerSchema, LEVELS, TailorLanguageSchema, TailorQuestionSchema as QuestionSchema,
  type Answer, type Level, type Locale, type TailorQuestion as Question,
} from "@resumora/shared";

/**
 * One kept answer, under one key for every job: a tool or skill the person used ("use": yes with the roles, or no),
 * a language ("level": a level, or no), a certificate ("holds": yes or no). `name` is what the answer is about, as the
 * ad that asked for it wrote it. `jobId` is the job it was last given for, null once that job is deleted.
 */
export type BankRow = {
  key: string; kind: "use" | "level" | "holds"; name: string; answer: "yes" | "no" | Level; roleIds: string[];
  jobId: string | null; updatedAt: string;
};
export type BankSave = Omit<BankRow, "updatedAt">;

/** The questions prepared for a job, with what they were built from: the CV text, the ad, and the language they are written in. */
export type QuestionDraft = { cvHash: string; adHash: string; language: Locale; rows: Question[]; updatedAt: string };

/** An earlier run's questions and the answers given to them. */
export type AnsweredRun = { jobId: string; questions: Question[]; answers: Answer[]; updatedAt: string };

/** How many kept answers, and how many earlier runs, a store gives at most: the ones saved last. */
export const BANK_LIMIT = 1000;
export const RUNS_LIMIT = 200;
/** The longest key and name the table takes (`answer_bank`). */
const NAME_MAX = 200;

const BankRowSchema = z.object({
  key: z.string().min(1), kind: z.enum(["use", "level", "holds"]), name: z.string().min(1), answer: z.enum(["yes", "no", ...LEVELS]),
  roleIds: z.array(z.string()), jobId: z.string().nullable(), updatedAt: z.string(),
});
const DraftSchema = z.object({
  cvHash: z.string(), adHash: z.string(), language: TailorLanguageSchema, rows: z.array(QuestionSchema), updatedAt: z.string(),
});
const RunSchema = z.object({
  jobId: z.string(), questions: z.array(QuestionSchema), answers: z.array(AnswerSchema).min(1), updatedAt: z.string(),
});

/**
 * True for a row the table takes (its checks, in code, so the memory store refuses what the table refuses): a key and
 * a name of 1 to 200 letters, and an answer that fits the kind: "no" for any kind, "yes" for a tool, skill or
 * certificate, a level for a language.
 */
export function bankRowFits(row: BankSave): boolean {
  const letters = (text: string) => [...text].length;
  return letters(row.key) >= 1 && letters(row.key) <= NAME_MAX && letters(row.name) >= 1 && letters(row.name) <= NAME_MAX
    && (row.answer === "no" || (row.kind === "level" ? row.answer !== "yes" : row.answer === "yes"));
}

type Stored<T> = { [K in keyof T]: unknown };

/** A kept answer as stored, or null for one the app can no longer read (a kind or an answer it does not know). Always a copy. */
export function readBankRow(row: Stored<BankRow>): BankRow | null {
  const read = BankRowSchema.safeParse(row);
  return read.success ? read.data : null;
}

/** A job's prepared questions as stored, or null when its rows are no longer questions. Always a copy. */
export function readDraft(row: Stored<QuestionDraft>): QuestionDraft | null {
  const read = DraftSchema.safeParse(row);
  return read.success ? read.data : null;
}

/** A run's questions and answers as stored, or null for a run without answers or with ones the app can no longer read. */
export function readAnsweredRun(row: Stored<AnsweredRun>): AnsweredRun | null {
  const read = RunSchema.safeParse(row);
  return read.success ? read.data : null;
}
