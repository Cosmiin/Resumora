// What the tailoring questions keep between jobs (design 2026-12-09, 6.8 and 6.10): the person's answers, once per
// tool, skill, language or certificate; the questions prepared for a job; and the answers of earlier runs.
import { z } from "zod";
// The tailoring question: the package's plain `Question` is the enrichment's.
import {
  AnswerSchema, foldTerm, LEVELS, TailorLanguageSchema, TailorQuestionSchema as QuestionSchema,
  type Answer, type Level, type Locale, type TailorQuestion as Question, type TailorRun,
} from "@resumora/shared";
import { sameSkill } from "../skill-name.ts";
import type { TailorRepo } from "./repo.ts";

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

/** The key a tool or skill is kept under: its name, letter case, accents, spaces and hyphens aside ("Power-BI" is "power bi"). */
export const skillKey = (name: string): string => sameSkill(name);
/** The key a language's level is kept under, from the language's English name. */
export const languageKey = (english: string): string => `lang:${sameSkill(english)}`;
/** The word an ad adds to a certificate's name ("PMP certification", "Certificare PMP", "PMP-Zertifikat"). */
const CERTIFICATE_WORD = /(?<![\p{L}\p{N}])[cz]ertif\p{L}*/gu;
/** The key a certificate is kept under: its name without that word, unless the name says nothing else. */
export const certificateKey = (name: string): string => `cert:${sameSkill(foldTerm(name).replace(CERTIFICATE_WORD, " ")) || sameSkill(name)}`;

/**
 * The key a row's answer is kept under: the row's own; for a tick-the-roles row stored before the bank, its skill's
 * key. Null for a row the bank does not keep: one asked for a single role, or one with nothing to name.
 */
export function bankKeyOf(question: Question): string | null {
  if (question.scope !== "all") return null;
  if (question.bankKey) return question.bankKey;
  return (question.kind === "skill" && skillKey(question.skill ?? "")) || null;
}

/**
 * What a sent answer keeps for later jobs, or null when it keeps nothing: a skip, an empty answer, an answer to a row
 * asked for one role, or an answer of another kind than its row (a browser tab opened before level and certificate
 * rows existed shows them with roles to tick, and its "Yes" with roles says nothing about a level or a certificate).
 * A tool or skill: yes with the roles ticked, or no ("something similar" is a no: it is not that tool). A language:
 * the level picked, or no. A certificate: yes or no.
 */
export function bankAnswer(question: Question, answer: Answer): { answer: BankRow["answer"]; roleIds: string[] } | null {
  const value = answer.value?.trim();
  if (question.scope !== "all" || answer.via === "skip" || !value) return null;
  const no = { answer: "no" as const, roleIds: [] };
  if (question.kind === "skill") {
    if (answer.use === "none" || answer.use === "similar") return no;
    const roleIds = [...new Set(answer.roleIds ?? [])];
    return answer.use === "used" && roleIds.length > 0 ? { answer: "yes", roleIds } : null;
  }
  if (question.kind !== "level" && question.kind !== "holds") return null;
  if (answer.use !== undefined) return answer.use === "none" ? no : null;
  if (question.kind === "holds") return value === "Yes" ? { answer: "yes", roleIds: [] } : null;
  const picked = LEVELS.find((one) => one === value);
  return picked ? { answer: picked, roleIds: [] } : null;
}

const KIND_OF = { skill: "use", level: "level", holds: "holds" } as const;

/**
 * The rows a run's answers keep: one per answer that keeps something under a key, the last answer of a key. Each is
 * named after what it is about (the row's skill, or its language) and after the run's job. A row with nothing to name
 * it, or one the table would refuse, is left out, so the others are still kept.
 */
export function bankRowsOf(run: Pick<TailorRun, "jobId" | "questions">, answers: readonly Answer[]): BankSave[] {
  const questions = new Map((run.questions ?? []).map((question) => [question.id, question]));
  const rows = new Map<string, BankSave>();
  for (const answer of answers) {
    const question = questions.get(answer.questionId);
    const key = question && bankKeyOf(question);
    const kept = question && bankAnswer(question, answer);
    if (!question || !key || !kept) continue;
    const kind = KIND_OF[question.kind as keyof typeof KIND_OF];
    const row = { key, kind, name: ((kind === "level" ? question.language : question.skill) ?? "").trim(), ...kept, jobId: run.jobId };
    if (bankRowFits(row)) rows.set(key, row);
  }
  return [...rows.values()];
}

/**
 * The person's kept answers. An empty bank first takes in the answers of their earlier runs, the newest answer of each
 * key: saved once, then read back. With no earlier answer it stays empty.
 */
export async function loadBank(tailor: Pick<TailorRepo, "bankRows" | "saveBankRows" | "answeredRuns">): Promise<BankRow[]> {
  const kept = await tailor.bankRows();
  if (kept.length > 0) return kept;
  const rows = new Map<string, BankSave>();
  // Newest run first: the first row seen for a key is its newest answer.
  for (const run of await tailor.answeredRuns()) {
    for (const row of bankRowsOf(run, run.answers)) if (!rows.has(row.key)) rows.set(row.key, row);
  }
  if (rows.size === 0) return [];
  await tailor.saveBankRows([...rows.values()]);
  return tailor.bankRows();
}
