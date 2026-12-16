-- Tailoring questions (design 2026-12-09, 6.8 and 6.10):
-- * answer_bank keeps each answer a person gave to a tailoring question once, under one key per tool or skill
--   ("use"), language ("level") or certificate ("holds"), so it is not asked again for the next job. job_id names the
--   job the answer was last given for, and is emptied when that job is deleted: the answer stays.
-- * question_drafts keeps the questions prepared for one job while its page is open, with the hashes of the CV text
--   and the ad they were built from and the language they were written in. The app rebuilds a draft at any time, so it
--   is no part of the account export.
-- Both are the person's own: row level security, their own rows only, and a row may only name their own job.

create table public.answer_bank (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key         text not null check (char_length(key) between 1 and 200),
  kind        text not null check (kind in ('use', 'level', 'holds')),
  name        text not null check (char_length(name) between 1 and 200),
  answer      text not null,
  role_ids    jsonb not null default '[]' check (jsonb_typeof(role_ids) = 'array'),
  job_id      uuid references public.jobs (id) on delete set null,
  updated_at  timestamptz not null default now(),
  unique (user_id, key),
  -- "No" for any kind; "yes" for a tool, skill or certificate; a level for a language.
  constraint answer_bank_answer_fits_kind check (
    answer = 'no'
    or (kind in ('use', 'holds') and answer = 'yes')
    or (kind = 'level' and answer in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2'))
  )
);
create index answer_bank_job on public.answer_bank (job_id);

create table public.question_drafts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  job_id      uuid not null references public.jobs (id) on delete cascade,
  cv_hash     text not null check (char_length(cv_hash) <= 64),
  ad_hash     text not null check (char_length(ad_hash) <= 64),
  language    text not null check (language in ('ro', 'en', 'fr', 'de', 'es', 'it')),
  rows        jsonb not null check (jsonb_typeof(rows) = 'array'),
  updated_at  timestamptz not null default now(),
  unique (user_id, job_id)
);
create index question_drafts_job on public.question_drafts (job_id);

alter table public.answer_bank enable row level security;
alter table public.question_drafts enable row level security;
revoke all on table public.answer_bank, public.question_drafts from anon, authenticated;
grant select, insert, update, delete on table public.answer_bank, public.question_drafts to authenticated;

create policy "own answer bank: read" on public.answer_bank
  for select to authenticated using (user_id = auth.uid());
create policy "own answer bank: create" on public.answer_bank
  for insert to authenticated with check (
    user_id = auth.uid()
    and (job_id is null or exists (select 1 from public.jobs j where j.id = answer_bank.job_id and j.user_id = auth.uid()))
  );
create policy "own answer bank: update" on public.answer_bank
  for update to authenticated using (user_id = auth.uid()) with check (
    user_id = auth.uid()
    and (job_id is null or exists (select 1 from public.jobs j where j.id = answer_bank.job_id and j.user_id = auth.uid()))
  );
create policy "own answer bank: delete" on public.answer_bank
  for delete to authenticated using (user_id = auth.uid());

create policy "own question drafts: read" on public.question_drafts
  for select to authenticated using (user_id = auth.uid());
create policy "own question drafts: create" on public.question_drafts
  for insert to authenticated with check (
    user_id = auth.uid()
    and exists (select 1 from public.jobs j where j.id = question_drafts.job_id and j.user_id = auth.uid())
  );
create policy "own question drafts: update" on public.question_drafts
  for update to authenticated using (user_id = auth.uid()) with check (
    user_id = auth.uid()
    and exists (select 1 from public.jobs j where j.id = question_drafts.job_id and j.user_id = auth.uid())
  );
create policy "own question drafts: delete" on public.question_drafts
  for delete to authenticated using (user_id = auth.uid());
