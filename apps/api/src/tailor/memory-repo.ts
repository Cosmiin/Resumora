import type { CvContent, MatchScore, Steering, TailorRun, TailoredCv } from "@resumora/shared";
import { BANK_LIMIT, bankRowFits, readAnsweredRun, readBankRow, readDraft, RUNS_LIMIT, type BankRow, type QuestionDraft } from "./answer-bank.ts";
import { sameCv, TAILORING_KINDS, type JobSummary, type ScoreTarget, type TailorRepo, type ToneExamples } from "./repo.ts";
import type { SimilarVerdict } from "./similar.ts";
import { withColumns } from "./steering.ts";

export type MemoryTailorDocs = {
  cvs: Map<string, TailoredCv>;
  runs: Map<string, TailorRun>;
  /** tailored_cvs.steering, by tailored CV id. */
  steering: Map<string, Steering>;
  /** jobs.tone_examples, by job id. */
  toneExamples: Map<string, ToneExamples>;
  /** tailored_cvs.score_stale: the ids of the copies edited by hand since their score. */
  scoreStale: Set<string>;
  /** similar_pairs, by user and pair key. */
  similar: Map<string, SimilarVerdict>;
  /** answer_bank, by user and key: each person's kept answers, the one saved last at the end. */
  bank: Map<string, { userId: string; row: BankRow }>;
  /** question_drafts, by user and job: one per person and job. */
  drafts: Map<string, { userId: string; jobId: string; draft: QuestionDraft }>;
};
export const memoryTailorDocs = (): MemoryTailorDocs => ({
  cvs: new Map(), runs: new Map(), steering: new Map(), toneExamples: new Map(), scoreStale: new Set(), similar: new Map(),
  bank: new Map(), drafts: new Map(),
});

export type MemoryTailorStore = Map<string, {
  userId: string;
  jobId: string;
  target: ScoreTarget;
  tailoredCvId: string | null;
  score: MatchScore;
}>;

export function memoryTailorRepo(userId: string, store: MemoryTailorStore = new Map(), docs = memoryTailorDocs()): TailorRepo {
  const ownRun = (run: TailorRun | undefined) => (run && run.userId === userId ? structuredClone(run) : null);
  const tailored = (jobId: string) => [...docs.runs.values()].some((run) => run.userId === userId && run.jobId === jobId
    && run.status === "done" && TAILORING_KINDS.includes(run.kind));
  return {
    async findTailoredCvId(jobId, language) {
      return [...docs.cvs.values()].find((cv) => cv.userId === userId && cv.jobId === jobId && cv.language === language)?.id ?? null;
    },
    async getSteering(tailoredCvId) {
      const cv = docs.cvs.get(tailoredCvId);
      return cv && cv.userId === userId ? { language: cv.language, tone: cv.tone, instruction: cv.instruction,
        steering: withColumns(structuredClone(docs.steering.get(tailoredCvId) ?? {}), cv.tone, cv.instruction) } : null;
    },
    async setSteering(tailoredCvId, steering) {
      const cv = docs.cvs.get(tailoredCvId);
      if (!cv || cv.userId !== userId) return false;
      Object.assign(cv, { tone: steering.tone ?? "neutral", instruction: steering.instruction ?? null });
      docs.steering.set(tailoredCvId, structuredClone(steering));
      return true;
    },
    async createTailoredCv(input) {
      if ([...docs.cvs.values()].some((cv) => cv.jobId === input.jobId && cv.language === input.language)) return "exists";
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      docs.cvs.set(id, { id, userId, jobId: input.jobId, language: input.language, translatedFrom: null, content: structuredClone(input.content),
        baseSnapshot: structuredClone(input.content), baseSnapshotAt: input.baseSnapshotAt, template: input.template ?? "classic", tone: input.tone,
        instruction: input.instruction, review: null, score: null, coverLetter: null, version: 1, createdAt: now, updatedAt: now });
      docs.steering.set(id, structuredClone(input.steering));
      return id;
    },
    async listTailoredCvs(jobId) {
      return [...docs.cvs.values()].filter((cv) => cv.userId === userId && cv.jobId === jobId)
        .map(({ id, language, translatedFrom, updatedAt }) => ({ id, language, translatedFrom, updatedAt }));
    },
    async readTailoredCv(id) {
      const cv = docs.cvs.get(id);
      return cv && cv.userId === userId ? structuredClone(cv) : null;
    },
    async saveTailoredContent(id, expectedVersion, content) {
      const cv = docs.cvs.get(id);
      if (!cv || cv.userId !== userId) return null;
      if (cv.version !== expectedVersion) return { ok: false, version: cv.version, updatedAt: cv.updatedAt };
      if (!sameCv(cv.content, content)) docs.scoreStale.add(id);
      Object.assign(cv, { content: structuredClone(content), version: cv.version + 1, updatedAt: new Date().toISOString() });
      return { ok: true, version: cv.version, updatedAt: cv.updatedAt };
    },
    async saveTranslation(input) {
      const fields = { translatedFrom: input.translatedFrom, content: structuredClone(input.content), baseSnapshot: structuredClone(input.content),
        baseSnapshotAt: input.at, coverLetter: structuredClone(input.coverLetter), template: input.template, tone: input.tone,
        instruction: input.instruction, review: null, score: null, updatedAt: input.at };
      const existing = [...docs.cvs.values()].find((cv) => cv.jobId === input.jobId && cv.language === input.language);
      if (existing) {
        if (existing.userId !== userId || existing.translatedFrom === null) return "language_taken";
        Object.assign(existing, fields, { version: existing.version + 1 });
        // The refreshed wording has no score yet, whatever the copy's score history says.
        docs.scoreStale.add(existing.id);
        return existing.id;
      }
      const id = crypto.randomUUID();
      docs.cvs.set(id, { id, userId, jobId: input.jobId, language: input.language, ...fields, version: 1, createdAt: input.at });
      return id;
    },
    async setTemplate(id, template) {
      const cv = docs.cvs.get(id);
      if (!cv || cv.userId !== userId) return false;
      Object.assign(cv, { template, updatedAt: new Date().toISOString() });
      return true;
    },
    async setCoverLetter(id, letter) {
      const cv = docs.cvs.get(id);
      if (!cv || cv.userId !== userId) return false;
      Object.assign(cv, { coverLetter: structuredClone(letter), updatedAt: new Date().toISOString() });
      return true;
    },
    async getTailoredCv(id) {
      const cv = docs.cvs.get(id);
      return cv && cv.userId === userId
        ? structuredClone({ id: cv.id, jobId: cv.jobId, content: cv.content, review: cv.review, version: cv.version }) : null;
    },
    async saveTailoredCv(id, expectedVersion, changes) {
      const cv = docs.cvs.get(id);
      if (!cv || cv.userId !== userId || cv.version !== expectedVersion) return "conflict";
      const { scoreStale, ...saved } = changes;
      const now = new Date().toISOString();
      Object.assign(cv, structuredClone(saved), { version: cv.version + 1, updatedAt: now }, saved.baseSnapshot ? { baseSnapshotAt: now } : {});
      if (scoreStale) docs.scoreStale.add(id);
      return "ok";
    },
    async latestRun(tailoredCvId) {
      return ownRun([...docs.runs.values()].reverse().find((run) => run.tailoredCvId === tailoredCvId && run.userId === userId));
    },
    async createRun(input) {
      const now = new Date().toISOString();
      const run: TailorRun = { id: crypto.randomUUID(), userId, jobId: input.jobId, tailoredCvId: input.tailoredCvId,
        kind: input.kind, sections: [...input.sections], status: "running", currentSection: input.currentSection,
        questions: null, answers: null, proposals: null, errorCode: null,
        roleOrder: [...(input.roleOrder ?? [])], currentRoleId: input.currentRoleId !== undefined ? input.currentRoleId : input.roleOrder?.[0] ?? null, createdAt: now, updatedAt: now };
      docs.runs.set(run.id, run);
      return structuredClone(run);
    },
    async getRun(id) {
      return ownRun(docs.runs.get(id));
    },
    async updateRun(id, changes) {
      const run = docs.runs.get(id);
      if (!run || run.userId !== userId) return null;
      Object.assign(run, structuredClone(changes), { updatedAt: new Date().toISOString() });
      return structuredClone(run);
    },
    async getToneExamples(jobId) {
      const cached = docs.toneExamples.get(jobId);
      return cached ? structuredClone(cached) : null;
    },
    async saveToneExamples(jobId, examples) {
      docs.toneExamples.set(jobId, structuredClone(examples));
    },
    async saveScore(jobId, target, tailoredCvId, score) {
      const key = JSON.stringify([userId, jobId, target, tailoredCvId]);
      store.delete(key);
      store.set(key, { userId, jobId, target, tailoredCvId, score: structuredClone(score) });
      const cv = target === "tailored" && tailoredCvId ? docs.cvs.get(tailoredCvId) : undefined;
      if (cv && cv.userId === userId) {
        cv.score = structuredClone(score);
        docs.scoreStale.delete(cv.id);
      }
    },
    async scoreCopies(jobId) {
      return [...docs.cvs.values()].filter((cv) => cv.userId === userId && cv.jobId === jobId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((cv) => ({ id: cv.id, score: structuredClone(cv.score), scoreStale: docs.scoreStale.has(cv.id) }));
    },
    async hasTailoredCv(jobId) {
      return tailored(jobId);
    },
    async summaries(jobIds) {
      const newest = (jobId: string, target: ScoreTarget, tailoredCvId: string | null) => [...store.values()].reverse().find((row) =>
        row.userId === userId && row.jobId === jobId && row.target === target && row.tailoredCvId === tailoredCvId)?.score;
      return new Map(jobIds.map((jobId): [string, JobSummary] => {
        const copies = [...docs.cvs.values()].filter((cv) => cv.userId === userId && cv.jobId === jobId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const copy = tailored(jobId) ? copies[0] : undefined;
        if (!copy) return [jobId, { score: newest(jobId, "base", null)?.total ?? null, tailoredLanguages: [] }];
        return [jobId, { score: (newest(jobId, "tailored", copy.id) ?? copy.score)?.total ?? null,
          tailoredLanguages: copies.map((cv) => cv.language).sort() }];
      }));
    },
    async getScore(jobId, target, tailoredCvId) {
      const row = [...store.values()].reverse().find((row) =>
        row.userId === userId && row.jobId === jobId && row.target === target
        && (tailoredCvId === undefined || row.tailoredCvId === tailoredCvId));
      return row ? structuredClone(row.score) : null;
    },
    async similarVerdicts(keys) {
      return new Map(keys.flatMap((key): [string, SimilarVerdict][] => {
        const found = docs.similar.get(JSON.stringify([userId, key]));
        return found ? [[key, structuredClone(found)]] : [];
      }));
    },
    async saveSimilarVerdicts(rows) {
      for (const row of rows) {
        const at = JSON.stringify([userId, row.key]);
        if (row.by === "ai" && docs.similar.has(at)) continue;
        docs.similar.set(at, structuredClone(row));
      }
    },
    async bankRows() {
      return [...docs.bank.values()].filter((kept) => kept.userId === userId).reverse().slice(0, BANK_LIMIT)
        .flatMap((kept) => readBankRow(kept.row) ?? []);
    },
    async saveBankRows(rows) {
      // As the table: one row it would refuse fails the whole save, and nothing of it is kept.
      if (!rows.every(bankRowFits)) throw new Error("answer_bank upsert failed: a row breaks the table's checks");
      const updatedAt = new Date().toISOString();
      for (const row of rows) {
        const at = JSON.stringify([userId, row.key]);
        // Deleted first, so a key saved again counts as the one saved last.
        docs.bank.delete(at);
        docs.bank.set(at, { userId, row: { ...structuredClone(row), updatedAt } });
      }
    },
    async questionDraft(jobId) {
      const kept = docs.drafts.get(JSON.stringify([userId, jobId]));
      return kept ? readDraft(kept.draft) : null;
    },
    async saveQuestionDraft(jobId, draft) {
      docs.drafts.set(JSON.stringify([userId, jobId]), { userId, jobId, draft: { ...structuredClone(draft), updatedAt: new Date().toISOString() } });
    },
    async answeredRuns() {
      // Newest first; of two runs changed at the same moment, the one created last.
      return [...docs.runs.values()].filter((run) => run.userId === userId && run.answers !== null).reverse()
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RUNS_LIMIT)
        .flatMap((run) => readAnsweredRun({ jobId: run.jobId, questions: run.questions, answers: run.answers, updatedAt: run.updatedAt }) ?? []);
    },
  };
}

/** In-memory equivalent of the queue's current-CV, base-score and similar-pair access. */
export function memoryTailorAdmin(baseCvs: Map<string, CvContent>, store: MemoryTailorStore = new Map(), docs = memoryTailorDocs()) {
  return {
    async baseCv(userId: string): Promise<CvContent | null> {
      const cv = baseCvs.get(userId);
      return cv ? structuredClone(cv) : null;
    },
    tailorRepo(userId: string) {
      const repo = memoryTailorRepo(userId, store, docs);
      return {
        getScore: (jobId: string) => repo.getScore(jobId, "base"),
        saveScore: (jobId: string, score: MatchScore) => repo.saveScore(jobId, "base", null, score),
        similarVerdicts: (keys: string[]) => repo.similarVerdicts(keys),
        saveSimilarVerdicts: (rows: SimilarVerdict[]) => repo.saveSimilarVerdicts(rows),
      };
    },
  };
}
