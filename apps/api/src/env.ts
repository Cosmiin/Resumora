import type { JobMessage } from "./jobs/repo.ts";

export type Env = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  /** Used only by the queue consumers, the ai_calls log and deleting the caller's own account. Never sent to the browser. */
  SUPABASE_SERVICE_ROLE_KEY: string;
  APP_ORIGIN: string;
  OPENROUTER_API_KEY: string;
  OPENROUTER_MODEL: string;
  OPENROUTER_MODEL_STRONG?: string;
  OPENAI_API_KEY: string;
  OPENAI_MODEL: string;
  OPENAI_MODEL_STRONG?: string;
  /** Claude, tried after the two above unless AI_PROVIDER_ORDER says otherwise. Without a key and a model it is skipped. */
  ANTHROPIC_API_KEY?: string;
  ANTHROPIC_MODEL?: string;
  ANTHROPIC_MODEL_STRONG?: string;
  /**
   * The order the AI providers are tried in: comma-separated names (openrouter, openai, anthropic). The providers it
   * leaves out follow in the usual order: OpenRouter, OpenAI, Claude. Set in wrangler.jsonc.
   */
  AI_PROVIDER_ORDER?: string;
  /** Queue of imports to process (Cloudflare Queues; simulated locally by wrangler dev). */
  IMPORTS: Queue<{ importId: string; userId: string }>;
  JOBS: Queue<JobMessage>;
};

/** The signed-in user making the request. `token` is their Supabase access token. */
export type AuthUser = { id: string; token: string };

/** What code acting as the signed-in user needs. */
export type SupabaseEnv = Pick<Env, "SUPABASE_URL" | "SUPABASE_ANON_KEY">;
