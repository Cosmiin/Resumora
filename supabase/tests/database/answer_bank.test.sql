-- Tailoring questions: answer_bank keeps a person's answers once, for every job; question_drafts keeps the questions
-- prepared for one job. Both are read and changed only by their owner, and a row names only the owner's own job.
-- Run with `npm run db:test` (local stack must be running).
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

insert into public.jobs (id, source, url, url_normalized) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'link', 'https://example.test/1', 'https://example.test/1'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'link', 'https://example.test/3', 'https://example.test/3');

-- The owner keeps answers: a tool, a language level, a certificate.
select lives_ok(
  $$ insert into public.answer_bank (key, kind, name, answer, role_ids, job_id)
     values ('sql', 'use', 'SQL', 'yes', '["role-1","role-2"]', 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  'a person keeps a yes to a tool, with the roles and the job it was given for');
select results_eq(
  $$ select user_id, answer, role_ids, job_id from public.answer_bank where key = 'sql' $$,
  $$ values ('11111111-1111-1111-1111-111111111111'::uuid, 'yes'::text, '["role-1","role-2"]'::jsonb,
             'aaaaaaaa-0000-0000-0000-000000000001'::uuid) $$,
  'and reads it back as their own');
select lives_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('lang:english', 'level', 'English', 'B2') $$,
  'a language level is kept, with no job and no roles');
select is(
  (select role_ids from public.answer_bank where key = 'lang:english'), '[]'::jsonb,
  'the roles of a row that names none are an empty list');
select lives_ok(
  $$ insert into public.answer_bank (key, kind, name, answer)
     values ('cert:pmp', 'holds', 'PMP', 'yes'), ('lang:german', 'level', 'German', 'no'), ('excel', 'use', 'Excel', 'no') $$,
  'a certificate is kept, and a no for any kind');
select isnt_empty(
  $$ update public.answer_bank set answer = 'no', role_ids = '[]', updated_at = now() where key = 'sql' returning id $$,
  'a person changes their own answer');

-- The app saves with one statement, which replaces the answer a key already has.
select lives_ok(
  $$ insert into public.answer_bank (user_id, key, kind, name, answer, role_ids, job_id, updated_at)
     values ('11111111-1111-1111-1111-111111111111', 'sql', 'use', 'SQL Server', 'yes', '["role-3"]',
             'aaaaaaaa-0000-0000-0000-000000000003', now()),
            ('11111111-1111-1111-1111-111111111111', 'jira', 'use', 'Jira', 'no', '[]', null, now())
     on conflict (user_id, key) do update set kind = excluded.kind, name = excluded.name, answer = excluded.answer,
       role_ids = excluded.role_ids, job_id = excluded.job_id, updated_at = excluded.updated_at $$,
  'a person saves a key they have and a new one in one statement');
select results_eq(
  $$ select key, name, answer, role_ids, job_id from public.answer_bank where key in ('sql', 'jira') order by key $$,
  $$ values ('jira'::text, 'Jira'::text, 'no'::text, '[]'::jsonb, null::uuid),
            ('sql', 'SQL Server', 'yes', '["role-3"]', 'aaaaaaaa-0000-0000-0000-000000000003') $$,
  'the key they had is replaced, not doubled, and the new one is added');
delete from public.answer_bank where key = 'jira';

-- One answer per key, and an answer that fits its kind.
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('sql', 'use', 'SQL', 'yes') $$,
  '23505', null, 'a key has one answer per person');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('jira', 'maybe', 'Jira', 'yes') $$,
  '23514', null, 'a kind is use, level or holds');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('jira', 'use', 'Jira', 'B2') $$,
  '23514', null, 'a tool has no level');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('lang:french', 'level', 'French', 'yes') $$,
  '23514', null, 'a language is answered with a level, not with yes');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('lang:french', 'level', 'French', 'C3') $$,
  '23514', null, 'a level is one of A1 to C2');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer, role_ids) values ('jira', 'use', 'Jira', 'yes', '{"a":1}') $$,
  '23514', null, 'the roles are a list');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('', 'use', 'Jira', 'yes') $$,
  '23514', null, 'a key is not empty');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values (repeat('k', 201), 'use', 'Jira', 'yes') $$,
  '23514', null, 'a key has at most 200 letters');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer) values ('jira', 'use', '', 'yes') $$,
  '23514', null, 'a name is not empty');

-- The owner keeps the questions prepared for a job.
select lives_ok(
  $$ insert into public.question_drafts (job_id, cv_hash, ad_hash, language, rows)
     values ('aaaaaaaa-0000-0000-0000-000000000001', 'cv-1', 'ad-1', 'en', '[{"id":"q1"}]'),
            ('aaaaaaaa-0000-0000-0000-000000000003', 'cv-1', 'ad-3', 'ro', '[]') $$,
  'a person keeps the questions prepared for their own jobs');
select results_eq(
  $$ select user_id, language, rows from public.question_drafts where job_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  $$ values ('11111111-1111-1111-1111-111111111111'::uuid, 'en'::text, '[{"id":"q1"}]'::jsonb) $$,
  'and reads them back as their own');
select isnt_empty(
  $$ update public.question_drafts set cv_hash = 'cv-2', rows = '[]', updated_at = now()
     where job_id = 'aaaaaaaa-0000-0000-0000-000000000001' returning id $$,
  'a person replaces their own prepared questions');
select lives_ok(
  $$ insert into public.question_drafts (user_id, job_id, cv_hash, ad_hash, language, rows, updated_at)
     values ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001', 'cv-3', 'ad-2', 'en',
             '[{"id":"q2"}]', now())
     on conflict (user_id, job_id) do update set cv_hash = excluded.cv_hash, ad_hash = excluded.ad_hash,
       language = excluded.language, rows = excluded.rows, updated_at = excluded.updated_at $$,
  'the app replaces a job''s prepared questions in one statement');
select results_eq(
  $$ select cv_hash, ad_hash, rows from public.question_drafts where job_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  $$ values ('cv-3'::text, 'ad-2'::text, '[{"id":"q2"}]'::jsonb) $$,
  'and the job still has one set, the new one');
select throws_ok(
  $$ insert into public.question_drafts (job_id, cv_hash, ad_hash, language, rows)
     values ('aaaaaaaa-0000-0000-0000-000000000001', 'cv-3', 'ad-1', 'en', '[]') $$,
  '23505', null, 'a job has one set of prepared questions per person');
select throws_ok(
  $$ update public.question_drafts set language = 'nl' $$,
  '23514', null, 'an unsupported language is refused');
select throws_ok(
  $$ update public.question_drafts set rows = '{"id":"q1"}' $$,
  '23514', null, 'the prepared questions are a list');
select throws_ok(
  $$ update public.question_drafts set cv_hash = repeat('h', 65) $$,
  '23514', null, 'a hash has at most 64 letters');

-- Another person reads and changes none of it.
set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select count(*)::int from public.answer_bank), 0, 'another person reads none of the answers');
select is((select count(*)::int from public.question_drafts), 0, 'nor any of the prepared questions');
select is_empty($$ update public.answer_bank set answer = 'no' returning id $$, 'another person changes none of the answers');
select is_empty($$ delete from public.answer_bank returning id $$, 'and deletes none');
select is_empty($$ update public.question_drafts set language = 'fr' returning id $$,
  'another person changes none of the prepared questions');
select is_empty($$ delete from public.question_drafts returning id $$, 'and deletes none');
select throws_ok(
  $$ insert into public.answer_bank (user_id, key, kind, name, answer)
     values ('11111111-1111-1111-1111-111111111111', 'jira', 'use', 'Jira', 'yes') $$,
  '42501', null, 'nor adds an answer in the first person''s name');
select throws_ok(
  $$ insert into public.answer_bank (key, kind, name, answer, job_id)
     values ('jira', 'use', 'Jira', 'yes', 'aaaaaaaa-0000-0000-0000-000000000001') $$,
  '42501', null, 'an answer cannot name another person''s job');
select throws_ok(
  $$ insert into public.question_drafts (job_id, cv_hash, ad_hash, language, rows)
     values ('aaaaaaaa-0000-0000-0000-000000000001', 'cv-9', 'ad-9', 'en', '[]') $$,
  '42501', null, 'questions cannot be prepared for another person''s job');

insert into public.jobs (id, source, url, url_normalized) values
  ('aaaaaaaa-0000-0000-0000-000000000002', 'link', 'https://example.test/2', 'https://example.test/2');
insert into public.answer_bank (key, kind, name, answer, job_id) values
  ('sql', 'use', 'SQL', 'yes', 'aaaaaaaa-0000-0000-0000-000000000002');
insert into public.question_drafts (job_id, cv_hash, ad_hash, language, rows) values
  ('aaaaaaaa-0000-0000-0000-000000000002', 'cv-b', 'ad-b', 'de', '[]');
select is((select count(*)::int from public.answer_bank), 1, 'the same key is another person''s own answer');
select throws_ok(
  $$ update public.answer_bank set job_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'an answer cannot be moved to another person''s job');
select throws_ok(
  $$ insert into public.answer_bank (user_id, key, kind, name, answer, job_id)
     values ('22222222-2222-2222-2222-222222222222', 'sql', 'use', 'SQL', 'no', 'aaaaaaaa-0000-0000-0000-000000000001')
     on conflict (user_id, key) do update set answer = excluded.answer, job_id = excluded.job_id $$,
  '42501', null, 'nor by saving the key again');
select throws_ok(
  $$ update public.question_drafts set job_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$,
  '42501', null, 'prepared questions cannot be moved to another person''s job');
select throws_ok(
  $$ insert into public.question_drafts (user_id, job_id, cv_hash, ad_hash, language, rows)
     values ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-0000-0000-0000-000000000001', 'cv-9', 'ad-9', 'en', '[]')
     on conflict (user_id, job_id) do update set cv_hash = excluded.cv_hash $$,
  '42501', null, 'nor saved for it in one statement');
select throws_ok(
  $$ update public.answer_bank set user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'an answer cannot be handed to another person');
select throws_ok(
  $$ update public.question_drafts set user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'prepared questions cannot be handed to another person');

-- The first person's rows are as they left them.
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select string_agg(key || '=' || answer, ',' order by key) from public.answer_bank),
  'cert:pmp=yes,excel=no,lang:english=B2,lang:german=no,sql=yes',
  'the other person changed and deleted none of the first person''s answers');
select is(
  (select string_agg(language, ',' order by language) from public.question_drafts), 'en,ro',
  'nor any of their prepared questions');

-- The owner deletes; a deleted job takes its prepared questions with it and leaves the answers.
select isnt_empty(
  $$ delete from public.answer_bank where key = 'excel' returning id $$, 'a person deletes their own answer');
select isnt_empty(
  $$ delete from public.question_drafts where job_id = 'aaaaaaaa-0000-0000-0000-000000000003' returning id $$,
  'a person deletes their own prepared questions');
update public.answer_bank set job_id = 'aaaaaaaa-0000-0000-0000-000000000001' where key = 'cert:pmp';
select isnt_empty(
  $$ delete from public.jobs where id = 'aaaaaaaa-0000-0000-0000-000000000001' returning id $$,
  'a person deletes the job');
select results_eq(
  $$ select count(*)::int, (select job_id from public.answer_bank where key = 'cert:pmp'),
            (select job_id from public.answer_bank where key = 'sql') from public.answer_bank $$,
  $$ values (4, null::uuid, 'aaaaaaaa-0000-0000-0000-000000000003'::uuid) $$,
  'deleting a job keeps its answers, which then name no job; an answer given for another job still names it');
select is_empty($$ select * from public.question_drafts $$, 'deleting a job removes its prepared questions');

-- A signed-out visitor reaches neither table.
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select * from public.answer_bank $$, '42501', null, 'a signed-out visitor cannot read answers');
select throws_ok($$ select * from public.question_drafts $$, '42501', null,
  'a signed-out visitor cannot read prepared questions');

-- Deleting the login removes both.
reset role;
delete from auth.users where id = '22222222-2222-2222-2222-222222222222';
select results_eq(
  $$ select (select count(*)::int from public.answer_bank where user_id = '22222222-2222-2222-2222-222222222222'),
            (select count(*)::int from public.question_drafts where user_id = '22222222-2222-2222-2222-222222222222') $$,
  $$ values (0, 0) $$,
  'deleting an account removes its answers and its prepared questions');
select is(
  (select count(*)::int from public.answer_bank where user_id = '11111111-1111-1111-1111-111111111111'), 4,
  'and leaves everyone else''s');

select * from finish();
rollback;
