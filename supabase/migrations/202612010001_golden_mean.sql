-- Golden Mean: one shared daily question, with anonymous aggregate voting.
-- Daily boundaries use Asia/Seoul. Past vote rows are retained for possible
-- future aggregate analysis; the public RPCs expose only today's summary.

begin;

create schema if not exists extensions;

do $setup_pgcrypto$
declare
  v_schema text;
begin
  select n.nspname
    into v_schema
    from pg_catalog.pg_extension as e
    join pg_catalog.pg_namespace as n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto';

  if v_schema is null then
    execute 'create extension pgcrypto with schema extensions';
  end if;
end;
$setup_pgcrypto$;

create table if not exists public.gm_questions (
  id smallint primary key,
  question_order smallint not null unique,
  prompt text not null,
  context text not null,
  unit text not null,
  min_value numeric(10, 2) not null,
  max_value numeric(10, 2) not null,
  step_value numeric(10, 2) not null,
  is_active boolean not null default true,
  constraint gm_questions_range_check check (min_value <= max_value),
  constraint gm_questions_step_check check (
    step_value > 0 and pg_catalog.mod(max_value - min_value, step_value) = 0
  )
);

insert into public.gm_questions (
  id, question_order, prompt, context, unit, min_value, max_value, step_value
)
values
  (1, 1, 'How many cups of coffee feel like enough for one day?',
   'Share your personal sweet spot. This is a crowd poll, not health guidance.',
   'cups per day', 0, 12, 0.5),
  (2, 2, 'How far would you choose to walk on a sunny day?',
   'Picture pleasant weather, a comfortable route, and whatever pace feels right to you.',
   'kilometers', 0, 30, 0.5),
  (3, 3, 'How long feels right for an everyday lunch break?',
   'Think about an ordinary day, not a special occasion.',
   'minutes', 0, 180, 5),
  (4, 4, 'How many minutes early feels considerate when meeting a friend?',
   'Choose the amount of buffer that feels natural to you.',
   'minutes early', 0, 60, 1),
  (5, 5, 'How much screen-free quiet time feels good on a typical day?',
   'Count time that you would personally find restorative.',
   'hours per day', 0, 12, 0.5),
  (6, 6, 'How many books makes a satisfying reading year?',
   'Any format counts; choose a number that feels rewarding rather than demanding.',
   'books per year', 0, 100, 1),
  (7, 7, 'How many minutes of breathing room do you like between tasks?',
   'Think of the gap that helps your day feel manageable.',
   'minutes', 0, 60, 5),
  (8, 8, 'How many days a week feels like enough time for a hobby?',
   'Count the days you would enjoy making space for it.',
   'days per week', 0, 7, 1)
on conflict (id) do update set
  question_order = excluded.question_order,
  prompt = excluded.prompt,
  context = excluded.context,
  unit = excluded.unit,
  min_value = excluded.min_value,
  max_value = excluded.max_value,
  step_value = excluded.step_value;

create table if not exists public.gm_votes (
  voting_date date not null,
  question_id smallint not null references public.gm_questions (id),
  participant_hash text not null check (participant_hash ~ '^[0-9a-f]{64}$'),
  value numeric(10, 2) not null,
  primary key (voting_date, question_id, participant_hash)
);

alter table public.gm_questions enable row level security;
alter table public.gm_votes enable row level security;

revoke all on table public.gm_questions from public, anon, authenticated;
revoke all on table public.gm_votes from public, anon, authenticated;
grant usage on schema public to anon;

comment on table public.gm_votes is
  'Pseudonymous daily answers retained for possible future aggregate analysis.';
comment on column public.gm_votes.participant_hash is
  'SHA-256 of a browser token scoped to one question and KST date; the raw token is not stored.';

create or replace function public.gm_hash_daily_token(p_payload text)
returns text
language plpgsql
set search_path = ''
as $function$
declare
  v_extension_schema text;
  v_hash text;
begin
  select n.nspname
    into v_extension_schema
    from pg_catalog.pg_extension as e
    join pg_catalog.pg_namespace as n on n.oid = e.extnamespace
   where e.extname = 'pgcrypto';

  if v_extension_schema is null then
    raise exception 'The pgcrypto extension is not installed';
  end if;

  execute pg_catalog.format(
    'select pg_catalog.encode(%I.digest(pg_catalog.convert_to($1, ''UTF8''), ''sha256''), ''hex'')',
    v_extension_schema
  )
  into v_hash
  using p_payload;

  return v_hash;
end;
$function$;

create or replace function public.gm_get_daily_state(p_browser_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_today date := (pg_catalog.now() at time zone 'Asia/Seoul')::date;
  v_question_count integer;
  v_question_offset integer;
  v_question public.gm_questions%rowtype;
  v_browser_hash text;
  v_state jsonb;
begin
  if p_browser_token is null or p_browser_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid browser token' using errcode = '22023';
  end if;

  select pg_catalog.count(*)::integer
    into v_question_count
    from public.gm_questions
   where is_active;

  if v_question_count = 0 then
    raise exception 'No daily questions are configured';
  end if;

  v_question_offset := (v_today - date '2020-01-01') % v_question_count;

  select q.*
    into v_question
    from public.gm_questions as q
   where q.is_active
   order by q.question_order
   offset v_question_offset
   limit 1;

  v_browser_hash := public.gm_hash_daily_token(
    p_browser_token || '|' || v_today::text || '|' || v_question.id::text
  );

  with ranked_votes as (
    select
      vote.value,
      vote.participant_hash,
      pg_catalog.row_number() over (order by vote.value, vote.participant_hash) as vote_rank,
      pg_catalog.count(*) over () as total_responses
    from public.gm_votes as vote
    where vote.voting_date = v_today
      and vote.question_id = v_question.id
  )
  select pg_catalog.jsonb_build_object(
    'date', v_today,
    'expires_at', ((v_today + 1)::timestamp at time zone 'Asia/Seoul'),
    'question', pg_catalog.jsonb_build_object(
      'id', v_question.id,
      'prompt', v_question.prompt,
      'context', v_question.context,
      'unit', v_question.unit,
      'min', v_question.min_value,
      'max', v_question.max_value,
      'step', v_question.step_value
    ),
    'results', (
      select pg_catalog.jsonb_build_object(
        'count', pg_catalog.count(*),
        'mean', case when pg_catalog.count(*) >= 3
          then pg_catalog.round(pg_catalog.avg(value), 2)
          else null
        end,
        'median', case when pg_catalog.count(*) >= 3
          then pg_catalog.round(
            pg_catalog.avg(value) filter (
              where vote_rank in ((total_responses + 1) / 2, (total_responses + 2) / 2)
            ),
            2
          )
          else null
        end,
        'my_vote', pg_catalog.max(value) filter (
          where participant_hash = v_browser_hash
        )
      )
      from ranked_votes
    )
  )
    into v_state;

  return v_state;
end;
$function$;

create or replace function public.gm_cast_daily_vote(
  p_browser_token text,
  p_expected_question_id smallint,
  p_expected_date date,
  p_value numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_today date := (pg_catalog.now() at time zone 'Asia/Seoul')::date;
  v_question_count integer;
  v_question_offset integer;
  v_question public.gm_questions%rowtype;
  v_browser_hash text;
begin
  if p_browser_token is null or p_browser_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid browser token' using errcode = '22023';
  end if;

  select pg_catalog.count(*)::integer
    into v_question_count
    from public.gm_questions
   where is_active;

  if v_question_count = 0 then
    raise exception 'No daily questions are configured';
  end if;

  v_question_offset := (v_today - date '2020-01-01') % v_question_count;

  select q.*
    into v_question
    from public.gm_questions as q
   where q.is_active
   order by q.question_order
   offset v_question_offset
   limit 1;

  if p_expected_date is distinct from v_today
     or p_expected_question_id is distinct from v_question.id then
    raise exception 'This question has ended. Refresh to see the current one.'
      using errcode = 'P0001';
  end if;

  if p_value is null
     or p_value < v_question.min_value
     or p_value > v_question.max_value
     or pg_catalog.mod(p_value - v_question.min_value, v_question.step_value) <> 0 then
    raise exception 'Choose a number in range using the allowed step.'
      using errcode = '22023';
  end if;

  v_browser_hash := public.gm_hash_daily_token(
    p_browser_token || '|' || v_today::text || '|' || v_question.id::text
  );

  insert into public.gm_votes (
    voting_date, question_id, participant_hash, value
  )
  values (
    v_today, v_question.id, v_browser_hash, p_value
  )
  on conflict (voting_date, question_id, participant_hash)
  do update set value = excluded.value;

  return public.gm_get_daily_state(p_browser_token);
end;
$function$;

revoke all on function public.gm_hash_daily_token(text) from public, anon, authenticated;
revoke all on function public.gm_get_daily_state(text) from public, anon, authenticated;
revoke all on function public.gm_cast_daily_vote(text, smallint, date, numeric) from public, anon, authenticated;
grant execute on function public.gm_get_daily_state(text) to anon;
grant execute on function public.gm_cast_daily_vote(text, smallint, date, numeric) to anon;

commit;
