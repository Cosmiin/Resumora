-- Score policy match/2 (design 2026-12-09):
-- * match_scores keeps the hash of the CV text a score read, so the same CV and the same ad give back the same score. Its
--   own nullable column, not a key in the JSON `parts`: the API of before, after a rollback, still reads every row.
-- * similar_pairs keeps the second check's verdict on a "similar" pair (a CV's term and a job's term), per person, and
--   the person's own "Nu e similar"; a verdict is reused for every job.
-- * log_ai_call accepts tailor_similar. Same body, security and grants as 20261207090000; only the list changes.

alter table public.match_scores add column cv_hash text;

create table public.similar_pairs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pair_key    text not null check (char_length(pair_key) <= 300),
  cv_term     text not null check (char_length(cv_term) <= 120),
  job_term    text not null check (char_length(job_term) <= 120),
  verdict     text not null check (verdict in ('same', 'similar', 'unrelated')),
  decided_by  text not null check (decided_by in ('ai', 'person')),
  updated_at  timestamptz not null default now(),
  unique (user_id, pair_key)
);

alter table public.similar_pairs enable row level security;
revoke all on table public.similar_pairs from anon, authenticated;
grant select, insert, update, delete on table public.similar_pairs to authenticated;

create policy "own similar pairs: read" on public.similar_pairs
  for select to authenticated using (user_id = auth.uid());
create policy "own similar pairs: create" on public.similar_pairs
  for insert to authenticated with check (user_id = auth.uid());
create policy "own similar pairs: update" on public.similar_pairs
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own similar pairs: delete" on public.similar_pairs
  for delete to authenticated using (user_id = auth.uid());

create or replace function public.log_ai_call(
  p_task text, p_provider text, p_model text, p_status text, p_error text,
  p_duration_ms int, p_input_tokens int, p_output_tokens int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_task not in (
    'cv_admit', 'cv_extract',
    'enrich_score', 'enrich_rewrite_role', 'enrich_rewrite_summary', 'enrich_skills', 'enrich_voice',
    'enrich_improve_bullet', 'enrich_brain_dump', 'enrich_role_facts',
    'enrich_role_description', 'enrich_achievements', 'enrich_item_lines',
    'enrich_companies', 'enrich_tools', 'project_questions', 'project_write',
    'enrich_shape', 'enrich_use_answers',
    'enrich_better_line', 'enrich_whole_role',
    'job_extract', 'job_keywords',
    'tailor_score', 'tailor_questions', 'tailor_section', 'tailor_verify', 'tailor_translate', 'tailor_letter',
    'tailor_tone_examples', 'tailor_similar'
  ) then
    raise exception 'unknown ai task' using errcode = '22023';
  end if;

  insert into public.ai_calls (user_id, task, provider, model, status, error, duration_ms, input_tokens, output_tokens)
    values (v_user, p_task, p_provider, p_model, p_status, left(p_error, 500), p_duration_ms, p_input_tokens, p_output_tokens);
end;
$$;

revoke execute on function public.log_ai_call(text, text, text, text, text, int, int, int) from public, anon;
grant execute on function public.log_ai_call(text, text, text, text, text, int, int, int) to authenticated;
