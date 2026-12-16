import { z } from "zod";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  MatchScoreSchema, SteeringSchema, TailoredCvSchema, TailorLanguageSchema, TailorRunSchema, ToneSchema, type MatchScore, type TailorRun,
} from "@resumora/shared";
import { storedCv } from "../cv/supabase-repo.ts";
import { ApiError } from "../errors.ts";
import type { AuthUser, Env, SupabaseEnv } from "../env.ts";
import { BANK_LIMIT, readAnsweredRun, readBankRow, readDraft, RUNS_LIMIT } from "./answer-bank.ts";
import { sameCv, TAILORING_KINDS, type JobSummary, type TailorRepo } from "./repo.ts";
import type { SimilarVerdict } from "./similar.ts";
import { withColumns } from "./steering.ts";

const ToneExamplesSchema = z.object({ bullet: z.string(), examples: z.record(ToneSchema, z.string()) });

/** Queries as the signed-in user so row-level security applies. */
export function supabaseTailorRepo(env: SupabaseEnv, user: AuthUser): TailorRepo {
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${user.token}` } },
  });
  return {
    async saveScore(jobId, target, tailoredCvId, score) {
      const { error } = await db.from("match_scores").insert({
        user_id: user.id, job_id: jobId, target, tailored_cv_id: tailoredCvId, ...scoreRow(score),
      });
      if (error) throw new Error(`match_scores insert failed: ${error.message}`);
      if (target !== "tailored" || !tailoredCvId) return;
      const copy = await db.from("tailored_cvs").update({ score, score_stale: false }).eq("id", tailoredCvId);
      if (copy.error) throw new Error(`tailored_cvs update failed: ${copy.error.message}`);
    },
    async scoreCopies(jobId) {
      const { data, error } = await db.from("tailored_cvs").select("id, score, score_stale")
        .eq("job_id", jobId).order("updated_at", { ascending: false });
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      return data.map((row) => ({ id: row.id, score: MatchScoreSchema.nullable().parse(row.score), scoreStale: row.score_stale === true }));
    },
    async hasTailoredCv(jobId) {
      const { data, error } = await db.from("tailor_runs").select("id")
        .eq("job_id", jobId).eq("status", "done").in("kind", TAILORING_KINDS).limit(1);
      if (error) throw new Error(`tailor_runs select failed: ${error.message}`);
      return data.length > 0;
    },
    async summaries(jobIds) {
      const out = new Map<string, JobSummary>(jobIds.map((id) => [id, { score: null, tailoredLanguages: [] }]));
      if (jobIds.length === 0) return out;
      // Three queries for the whole page. Each returns at most one row per job, or one per tailored CV
      // (a job has one per language), however long the run and score histories are.
      const [done, copies, base] = await Promise.all([
        db.from("jobs").select("id, tailor_runs!inner(id)").in("id", jobIds)
          .eq("tailor_runs.status", "done").in("tailor_runs.kind", TAILORING_KINDS).limit(1, { referencedTable: "tailor_runs" }),
        db.from("tailored_cvs").select("id, job_id, language, total:score->total").in("job_id", jobIds)
          .order("updated_at", { ascending: false }),
        db.from("jobs").select("id, match_scores(total)").in("id", jobIds).eq("match_scores.target", "base")
          .order("created_at", { referencedTable: "match_scores", ascending: false }).limit(1, { referencedTable: "match_scores" }),
      ]);
      if (done.error) throw new Error(`tailor_runs select failed: ${done.error.message}`);
      if (copies.error) throw new Error(`tailored_cvs select failed: ${copies.error.message}`);
      if (base.error) throw new Error(`match_scores select failed: ${base.error.message}`);

      for (const row of base.data) out.get(row.id)!.score = (row.match_scores as { total: number | null }[])[0]?.total ?? null;
      const tailored = new Set(done.data.map((row) => row.id as string));
      // The copy saved last of each tailored job: the rows come newest first.
      const chosen = new Map<string, { id: string; total: number | null }>();
      for (const row of copies.data) {
        if (!tailored.has(row.job_id)) continue;
        out.get(row.job_id)!.tailoredLanguages.push(row.language);
        if (!chosen.has(row.job_id)) chosen.set(row.job_id, { id: row.id, total: (row.total as number | null) ?? null });
      }
      if (chosen.size === 0) return out;
      // A fourth query: the chosen copies' score history, newest first. PostgREST returns at most 1000 rows
      // (max_rows); a copy the cut-off result did not reach keeps its own stored score, which is the same number.
      const history = await db.from("match_scores").select("tailored_cv_id, total").eq("target", "tailored")
        .in("tailored_cv_id", [...chosen.values()].map((copy) => copy.id)).order("created_at", { ascending: false });
      if (history.error) throw new Error(`match_scores select failed: ${history.error.message}`);
      const latest = new Map<string, number | null>();
      for (const row of history.data) if (!latest.has(row.tailored_cv_id)) latest.set(row.tailored_cv_id, row.total);
      for (const [jobId, copy] of chosen) {
        const summary = out.get(jobId)!;
        summary.score = latest.has(copy.id) ? latest.get(copy.id)! : copy.total;
        summary.tailoredLanguages.sort();
      }
      return out;
    },
    async getScore(jobId, target, tailoredCvId) {
      let query = db.from("match_scores").select(SCORE_COLUMNS)
        .eq("job_id", jobId).eq("target", target);
      if (tailoredCvId !== undefined) query = query.eq("tailored_cv_id", tailoredCvId);
      const { data, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`match_scores select failed: ${error.message}`);
      return data ? scoreOf(data) : null;
    },
    async findTailoredCvId(jobId, language) {
      const { data, error } = await db.from("tailored_cvs").select("id").eq("job_id", jobId).eq("language", language).maybeSingle();
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      return data?.id ?? null;
    },
    async getSteering(tailoredCvId) {
      const { data, error } = await db.from("tailored_cvs").select("language, tone, instruction, steering").eq("id", tailoredCvId).maybeSingle();
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      if (!data) return null;
      const tone = ToneSchema.nullable().parse(data.tone);
      const instruction = data.instruction as string | null;
      const stored = SteeringSchema.safeParse(data.steering);
      return { language: TailorLanguageSchema.parse(data.language), tone, instruction,
        steering: withColumns(stored.success ? stored.data : {}, tone, instruction) };
    },
    async setSteering(tailoredCvId, steering) {
      const { data, error } = await db.from("tailored_cvs")
        .update({ tone: steering.tone ?? "neutral", instruction: steering.instruction ?? null, steering })
        .eq("id", tailoredCvId).select("id");
      if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
      return (data ?? []).length > 0;
    },
    async createTailoredCv(input) {
      const { data, error } = await db.from("tailored_cvs").insert({
        user_id: user.id, job_id: input.jobId, language: input.language, content: input.content,
        base_snapshot: input.content, base_snapshot_at: input.baseSnapshotAt, tone: input.tone, instruction: input.instruction,
        steering: input.steering, template: input.template ?? "classic",
      }).select("id").single();
      if (error?.code === "23505") return "exists";
      if (error) throw new Error(`tailored_cvs insert failed: ${error.message}`);
      return data.id;
    },
    async getTailoredCv(id) {
      const { data, error } = await db.from("tailored_cvs").select("id, job_id, content, review, version").eq("id", id).maybeSingle();
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      return data ? { id: data.id, jobId: data.job_id, content: storedCv(data.content), review: data.review, version: data.version } : null;
    },
    async saveTailoredCv(id, expectedVersion, changes) {
      const now = new Date().toISOString();
      const { data, error } = await db.from("tailored_cvs").update({
        content: changes.content, review: changes.review, score: changes.score,
        version: expectedVersion + 1, updated_at: now, ...(changes.scoreStale ? { score_stale: true } : {}),
        ...(changes.baseSnapshot ? { base_snapshot: changes.baseSnapshot, base_snapshot_at: now } : {}),
      }).eq("id", id).eq("version", expectedVersion).select("id");
      if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
      return data.length > 0 ? "ok" : "conflict";
    },
    async listTailoredCvs(jobId) {
      const { data, error } = await db.from("tailored_cvs").select("id, language, translated_from, updated_at")
        .eq("job_id", jobId).order("created_at", { ascending: true });
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      return data.map((row) => ({ id: row.id, language: TailorLanguageSchema.parse(row.language),
        translatedFrom: row.translated_from, updatedAt: row.updated_at }));
    },
    async readTailoredCv(id) {
      const { data, error } = await db.from("tailored_cvs").select(TAILORED_COLUMNS).eq("id", id).maybeSingle();
      if (error) throw new Error(`tailored_cvs select failed: ${error.message}`);
      if (!data) return null;
      return TailoredCvSchema.parse({
        id: data.id, userId: data.user_id, jobId: data.job_id, language: data.language, translatedFrom: data.translated_from,
        content: storedCv(data.content), baseSnapshot: storedCv(data.base_snapshot), baseSnapshotAt: data.base_snapshot_at,
        template: data.template, tone: data.tone, instruction: data.instruction, review: data.review, score: data.score,
        coverLetter: data.cover_letter, version: data.version, createdAt: data.created_at, updatedAt: data.updated_at,
      });
    },
    async saveTailoredContent(id, expectedVersion, content) {
      const updatedAt = new Date().toISOString();
      // A hand edit makes the score out of date; saving the same content again doesn't.
      const before = await db.from("tailored_cvs").select("content").eq("id", id).maybeSingle();
      if (before.error) throw new Error(`tailored_cvs select failed: ${before.error.message}`);
      const edited = !!before.data && !sameCv(before.data.content, content);
      const { data, error } = await db.from("tailored_cvs")
        .update({ content, version: expectedVersion + 1, updated_at: updatedAt, ...(edited ? { score_stale: true } : {}) })
        .eq("id", id).eq("version", expectedVersion).select("version, updated_at");
      if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
      if (data[0]) return { ok: true, version: data[0].version, updatedAt: data[0].updated_at };
      const current = await db.from("tailored_cvs").select("version, updated_at").eq("id", id).maybeSingle();
      if (current.error) throw new Error(`tailored_cvs select failed: ${current.error.message}`);
      return current.data ? { ok: false, version: current.data.version, updatedAt: current.data.updated_at } : null;
    },
    async saveTranslation(input) {
      const fields = {
        translated_from: input.translatedFrom, content: input.content, base_snapshot: input.content, base_snapshot_at: input.at,
        cover_letter: input.coverLetter, template: input.template, tone: input.tone, instruction: input.instruction,
        // The new wording has no score yet, whatever the copy's score history says.
        review: null, score: null, score_stale: true, updated_at: input.at,
      };
      // Two tries: a copy created by a concurrent call between the read and the insert is refreshed instead.
      for (let attempt = 0; attempt < 2; attempt++) {
        const found = await db.from("tailored_cvs").select("id, translated_from, version")
          .eq("job_id", input.jobId).eq("language", input.language).maybeSingle();
        if (found.error) throw new Error(`tailored_cvs select failed: ${found.error.message}`);
        if (found.data) {
          if (found.data.translated_from === null) return "language_taken";
          const { data, error } = await db.from("tailored_cvs").update({ ...fields, version: found.data.version + 1 })
            .eq("id", found.data.id).eq("version", found.data.version).select("id");
          if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
          if (data.length > 0) return found.data.id;
          continue;
        }
        const { data, error } = await db.from("tailored_cvs").insert({
          user_id: user.id, job_id: input.jobId, language: input.language, ...fields, created_at: input.at,
        }).select("id").single();
        if (error?.code === "23505") continue;
        if (error) throw new Error(`tailored_cvs insert failed: ${error.message}`);
        return data.id;
      }
      throw new ApiError(409, "version_conflict", "This copy was changed at the same moment. Try again.");
    },
    async setTemplate(id, template) {
      const { data, error } = await db.from("tailored_cvs").update({ template, updated_at: new Date().toISOString() })
        .eq("id", id).select("id");
      if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
      return data.length > 0;
    },
    async setCoverLetter(id, letter) {
      const { data, error } = await db.from("tailored_cvs").update({ cover_letter: letter, updated_at: new Date().toISOString() })
        .eq("id", id).select("id");
      if (error) throw new Error(`tailored_cvs update failed: ${error.message}`);
      return data.length > 0;
    },
    async latestRun(tailoredCvId) {
      const { data, error } = await db.from("tailor_runs").select(RUN_COLUMNS).eq("tailored_cv_id", tailoredCvId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`tailor_runs select failed: ${error.message}`);
      return data ? toRun(data) : null;
    },
    async createRun(input) {
      const { data, error } = await db.from("tailor_runs").insert({
        user_id: user.id, job_id: input.jobId, tailored_cv_id: input.tailoredCvId, kind: input.kind,
        sections: input.sections, status: "running", current_section: input.currentSection,
        role_order: input.roleOrder ?? [], current_role_id: input.currentRoleId !== undefined ? input.currentRoleId : input.roleOrder?.[0] ?? null,
      }).select(RUN_COLUMNS).single();
      if (error) throw new Error(`tailor_runs insert failed: ${error.message}`);
      return toRun(data);
    },
    async getRun(id) {
      const { data, error } = await db.from("tailor_runs").select(RUN_COLUMNS).eq("id", id).maybeSingle();
      if (error) throw new Error(`tailor_runs select failed: ${error.message}`);
      return data ? toRun(data) : null;
    },
    async updateRun(id, changes) {
      const columns: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (changes.questions !== undefined) columns.questions = changes.questions;
      if (changes.answers !== undefined) columns.answers = changes.answers;
      if (changes.proposals !== undefined) columns.proposals = changes.proposals;
      if (changes.status !== undefined) columns.status = changes.status;
      if (changes.currentSection !== undefined) columns.current_section = changes.currentSection;
      if (changes.currentRoleId !== undefined) columns.current_role_id = changes.currentRoleId;
      if (changes.errorCode !== undefined) columns.error_code = changes.errorCode;
      const { data, error } = await db.from("tailor_runs").update(columns).eq("id", id).select(RUN_COLUMNS).maybeSingle();
      if (error) throw new Error(`tailor_runs update failed: ${error.message}`);
      return data ? toRun(data) : null;
    },
    async getToneExamples(jobId) {
      const { data, error } = await db.from("jobs").select("tone_examples").eq("id", jobId).maybeSingle();
      if (error) throw new Error(`jobs select failed: ${error.message}`);
      const parsed = ToneExamplesSchema.safeParse(data?.tone_examples);
      return parsed.success ? parsed.data : null;
    },
    async saveToneExamples(jobId, examples) {
      const { error } = await db.from("jobs").update({ tone_examples: examples }).eq("id", jobId);
      if (error) throw new Error(`jobs update failed: ${error.message}`);
    },
    similarVerdicts: (keys) => similarVerdictsIn(db, keys),
    saveSimilarVerdicts: (rows) => saveSimilarIn(db, user.id, rows),
    async bankRows() {
      const { data, error } = await db.from("answer_bank").select(BANK_COLUMNS).order("updated_at", { ascending: false }).limit(BANK_LIMIT);
      if (error) throw new Error(`answer_bank select failed: ${error.message}`);
      return data.flatMap((row) => readBankRow({
        key: row.key, kind: row.kind, name: row.name, answer: row.answer, roleIds: row.role_ids, jobId: row.job_id, updatedAt: row.updated_at,
      }) ?? []);
    },
    async saveBankRows(rows) {
      // One row per key, the last one named: Postgres refuses to update one row twice in one statement.
      const unique = new Map(rows.map((row) => [row.key, row]));
      if (unique.size === 0) return;
      const at = new Date().toISOString();
      const { error } = await db.from("answer_bank").upsert([...unique.values()].map((row) => ({
        user_id: user.id, key: row.key, kind: row.kind, name: row.name, answer: row.answer, role_ids: row.roleIds, job_id: row.jobId, updated_at: at,
      })), { onConflict: "user_id,key" });
      if (error) throw new Error(`answer_bank upsert failed: ${error.message}`);
    },
    async questionDraft(jobId) {
      const { data, error } = await db.from("question_drafts").select(DRAFT_COLUMNS).eq("job_id", jobId).maybeSingle();
      if (error) throw new Error(`question_drafts select failed: ${error.message}`);
      return data ? readDraft({ cvHash: data.cv_hash, adHash: data.ad_hash, language: data.language, rows: data.rows, updatedAt: data.updated_at }) : null;
    },
    async saveQuestionDraft(jobId, draft) {
      const { error } = await db.from("question_drafts").upsert({
        user_id: user.id, job_id: jobId, cv_hash: draft.cvHash, ad_hash: draft.adHash, language: draft.language, rows: draft.rows,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,job_id" });
      if (error) throw new Error(`question_drafts upsert failed: ${error.message}`);
    },
    async answeredRuns() {
      // Never the proposals: a run's are large, and only its questions and answers are read here.
      const { data, error } = await db.from("tailor_runs").select(ANSWERED_COLUMNS).not("answers", "is", null)
        .order("updated_at", { ascending: false }).limit(RUNS_LIMIT);
      if (error) throw new Error(`tailor_runs select failed: ${error.message}`);
      return data.flatMap((row) => readAnsweredRun({ jobId: row.job_id, questions: row.questions, answers: row.answers, updatedAt: row.updated_at }) ?? []);
    },
  };
}

const BANK_COLUMNS = "key, kind, name, answer, role_ids, job_id, updated_at";
const DRAFT_COLUMNS = "cv_hash, ad_hash, language, rows, updated_at";
const ANSWERED_COLUMNS = "job_id, questions, answers, updated_at";

const SCORE_COLUMNS = "policy, labels, parts, total, band, cv_hash";

/**
 * A score as a match_scores row. The metadata (the cap, the ad's lines, the level read) goes with the JSON `parts`; the
 * CV hash has its own column, so the API of before, after a rollback, still reads `parts`.
 */
const scoreRow = (score: MatchScore) => ({
  policy: score.policy, labels: score.labels, total: score.total, band: score.band, cv_hash: score.cvHash ?? null,
  parts: { ...score.parts, capped: score.capped, cappedBy: score.cappedBy, requirementTexts: score.requirementTexts, cvSeniority: score.cvSeniority },
});

/** A match_scores row as a score; a row without a hash (match/1) gives a score without one. */
function scoreOf(row: { policy: unknown; labels: unknown; parts: Record<string, unknown>; total: unknown; band: unknown; cv_hash?: unknown }): MatchScore {
  const { capped, cappedBy, requirementTexts, cvSeniority, ...parts } = row.parts;
  return MatchScoreSchema.parse({
    policy: row.policy, labels: row.labels, total: row.total, band: row.band, parts, capped, cappedBy, requirementTexts, cvSeniority,
    ...(typeof row.cv_hash === "string" ? { cvHash: row.cv_hash } : {}),
  });
}

const SIMILAR_COLUMNS = "pair_key, cv_term, job_term, verdict, decided_by";
const SimilarRowSchema = z.object({
  pair_key: z.string(), cv_term: z.string(), job_term: z.string(),
  verdict: z.enum(["same", "similar", "unrelated"]), decided_by: z.enum(["ai", "person"]),
});

/** PostgREST's `in` list with every value double-quoted (a backslash before `"` and `\`): a comma or a bracket stays inside its term. */
const quotedList = (values: readonly string[]) => `(${values.map((value) => `"${value.replace(/["\\]/g, "\\$&")}"`).join(",")})`;

/** The verdicts on these pairs: the person's own rows (row-level security), or `userId`'s with the queue's service key. */
async function similarVerdictsIn(db: SupabaseClient, keys: readonly string[], userId?: string): Promise<Map<string, SimilarVerdict>> {
  if (keys.length === 0) return new Map();
  let query = db.from("similar_pairs").select(SIMILAR_COLUMNS).filter("pair_key", "in", quotedList([...new Set(keys)]));
  if (userId !== undefined) query = query.eq("user_id", userId);
  const { data, error } = await query;
  if (error) throw new Error(`similar_pairs select failed: ${error.message}`);
  return new Map(data.map((row): [string, SimilarVerdict] => {
    const { pair_key: key, cv_term: cvTerm, job_term: jobTerm, verdict, decided_by: by } = SimilarRowSchema.parse(row);
    return [key, { key, cvTerm, jobTerm, verdict, by }];
  }));
}

/**
 * Saves verdicts as `userId`'s, one request per kind: a person's rows replace their pair's row; AI rows are added only
 * where the pair has none (the upsert ignores the clash). A pair named twice in one call keeps the person's last word,
 * or the AI's first: Postgres refuses to update one row twice in one statement.
 */
async function saveSimilarIn(db: SupabaseClient, userId: string, rows: readonly SimilarVerdict[]): Promise<void> {
  const at = new Date().toISOString();
  for (const by of ["person", "ai"] as const) {
    const unique = new Map<string, SimilarVerdict>();
    for (const row of rows) if (row.by === by && (by === "person" || !unique.has(row.key))) unique.set(row.key, row);
    if (unique.size === 0) continue;
    const { error } = await db.from("similar_pairs").upsert([...unique.values()].map((row) => ({
      user_id: userId, pair_key: row.key, cv_term: row.cvTerm, job_term: row.jobTerm, verdict: row.verdict, decided_by: row.by, updated_at: at,
    })), { onConflict: "user_id,pair_key", ignoreDuplicates: by === "ai" });
    if (error) throw new Error(`similar_pairs upsert failed: ${error.message}`);
  }
}

const TAILORED_COLUMNS = "id, user_id, job_id, language, translated_from, content, base_snapshot, base_snapshot_at, template, tone, instruction, review, score, cover_letter, version, created_at, updated_at";
const RUN_COLUMNS ="id, user_id, job_id, tailored_cv_id, kind, sections, status, current_section, role_order, current_role_id, questions, answers, proposals, error_code, created_at, updated_at";

function toRun(row: Record<string, unknown>): TailorRun {
  return TailorRunSchema.parse({
    id: row.id, userId: row.user_id, jobId: row.job_id, tailoredCvId: row.tailored_cv_id, kind: row.kind,
    sections: row.sections, status: row.status, currentSection: row.current_section, questions: row.questions,
    answers: row.answers, proposals: row.proposals, errorCode: row.error_code,
    roleOrder: row.role_order ?? [], currentRoleId: row.current_role_id ?? null, createdAt: row.created_at, updatedAt: row.updated_at,
  });
}

/** Queue-only access to a job owner's current Base CV and base score. */
export function supabaseTailorAdmin(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY">) {
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async baseCv(userId: string) {
      const { data, error } = await db.from("base_cvs").select("content").eq("user_id", userId).maybeSingle();
      if (error) throw new Error(`base_cvs select failed: ${error.message}`);
      return data ? storedCv(data.content) : null;
    },
    tailorRepo(userId: string) {
      return {
        async getScore(jobId: string) {
          const { data, error } = await db.from("match_scores").select(SCORE_COLUMNS)
            .eq("user_id", userId).eq("job_id", jobId).eq("target", "base").is("tailored_cv_id", null)
            .order("created_at", { ascending: false }).limit(1).maybeSingle();
          if (error) throw new Error(`match_scores select failed: ${error.message}`);
          return data ? scoreOf(data) : null;
        },
        async saveScore(jobId: string, score: MatchScore) {
          const { error } = await db.from("match_scores").insert({
            user_id: userId, job_id: jobId, target: "base", tailored_cv_id: null, ...scoreRow(score),
          });
          if (error) throw new Error(`match_scores insert failed: ${error.message}`);
        },
        similarVerdicts: (keys: string[]) => similarVerdictsIn(db, keys, userId),
        saveSimilarVerdicts: (rows: SimilarVerdict[]) => saveSimilarIn(db, userId, rows),
      };
    },
  };
}
