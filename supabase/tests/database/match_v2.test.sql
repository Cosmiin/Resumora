-- Score policy match/2: match_scores keeps the hash of the CV a score read; similar_pairs keeps each person's verdicts
-- on "similar" pairs, readable and changeable only by them; log_ai_call accepts tailor_similar and every earlier name.
-- Run with `npm run db:test` (local stack must be running).
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test');

select has_column('public', 'match_scores', 'cv_hash', 'match_scores keeps the hash of the CV a score read');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select lives_ok(
  $$ insert into public.similar_pairs (pair_key, cv_term, job_term, verdict, decided_by)
     values ('kissflow ↔ make.com', 'Make.com', 'Kissflow', 'similar', 'ai') $$,
  'a person adds a verdict on a pair');
select is(
  (select verdict from public.similar_pairs where pair_key = 'kissflow ↔ make.com'),
  'similar', 'and reads it back');
select throws_ok(
  $$ insert into public.similar_pairs (pair_key, cv_term, job_term, verdict, decided_by)
     values ('kissflow ↔ make.com', 'Make.com', 'Kissflow', 'same', 'person') $$,
  '23505', null, 'a pair has one verdict per person');
select throws_ok(
  $$ insert into public.similar_pairs (pair_key, cv_term, job_term, verdict, decided_by)
     values ('asana ↔ jira', 'Jira', 'Asana', 'maybe', 'ai') $$,
  '23514', null, 'a verdict is same, similar or unrelated');

set local request.jwt.claims to '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select count(*)::int from public.similar_pairs), 0, 'another person reads none of them');
update public.similar_pairs set verdict = 'same';
delete from public.similar_pairs;
select throws_ok(
  $$ insert into public.similar_pairs (user_id, pair_key, cv_term, job_term, verdict, decided_by)
     values ('11111111-1111-1111-1111-111111111111', 'asana ↔ jira', 'Jira', 'Asana', 'similar', 'ai') $$,
  '42501', null, 'nor adds one in the first person''s name');

set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
select is(
  (select string_agg(verdict, ',') from public.similar_pairs),
  'similar', 'the other person could neither change nor delete the first person''s verdict');

select lives_ok(
  $$ select public.log_ai_call('tailor_similar', 'p', 'm', 'ok', null, 1, 1, 1) $$,
  'the similar check can be logged');
select lives_ok(
  $$ do $d$
     declare t text;
     begin
       foreach t in array array[
         'cv_admit', 'cv_extract',
         'enrich_score', 'enrich_rewrite_role', 'enrich_rewrite_summary', 'enrich_skills', 'enrich_voice',
         'enrich_improve_bullet', 'enrich_brain_dump', 'enrich_role_facts',
         'enrich_role_description', 'enrich_achievements', 'enrich_item_lines',
         'enrich_companies', 'enrich_tools', 'project_questions', 'project_write',
         'enrich_shape', 'enrich_use_answers',
         'enrich_better_line', 'enrich_whole_role',
         'job_extract', 'job_keywords',
         'tailor_score', 'tailor_questions', 'tailor_section', 'tailor_verify', 'tailor_translate', 'tailor_letter',
         'tailor_tone_examples'
       ] loop
         perform public.log_ai_call(t, 'p', 'm', 'ok', null, 1, 1, 1);
       end loop;
     end $d$ $$,
  'every earlier task name is still accepted');
select throws_ok(
  $$ select public.log_ai_call('tailor_made_up', 'p', 'm', 'ok', null, 1, 1, 1) $$,
  '22023', 'unknown ai task', 'an unknown task is still refused');

reset role;
select is(
  (select count(*)::int from public.ai_calls where user_id = '11111111-1111-1111-1111-111111111111' and task = 'tailor_similar'),
  1, 'the similar check is stored as a row of the signed-in user');

select * from finish();
rollback;
