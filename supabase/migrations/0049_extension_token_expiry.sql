-- Extension tokens expire, and can be revoked one at a time.
--
-- Until now a token worked forever: signing out only made the extension
-- forget it, and every re-connect minted another, so old ones piled up and
-- any copy of one kept posting scores. Now:
--   * A token unused for 90 days stops working (and is cleared out daily).
--     An extension that's still in use never notices: each call counts as
--     use. One that's been idle reconnects the next time Scrim is opened,
--     like any disconnected extension (see ExtensionAutoConnect).
--   * The extension revokes its own token when it disconnects, and its old
--     one when it re-connects (extension_disconnect).
--   * Every extension RPC checks tokens the same way (token_user), and use is
--     written at most once an hour, not on every call.
--
-- Safe to run again.

-- ---------------------------------------------------------------------------
-- The one token check
-- ---------------------------------------------------------------------------

-- Whose token this is. Raises if it's unknown, revoked or expired; the
-- extension disconnects itself on "not connected".
create or replace function public.token_user(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t extension_tokens;
begin
  select * into t from extension_tokens
  where token_hash = hash_token(p_token)
    and coalesce(last_used_at, created_at) > now() - interval '90 days';
  if not found then raise exception 'Extension is not connected to a Scrim account'; end if;
  if t.last_used_at is null or t.last_used_at < now() - interval '1 hour' then
    update extension_tokens set last_used_at = now() where token_hash = t.token_hash;
  end if;
  return t.user_id;
end $$;
-- Internal: only the extension RPCs below call it.
revoke execute on function public.token_user(text) from public, anon, authenticated;

-- Forgets one token: the extension's own, when it disconnects. Idempotent,
-- and says nothing about whether the token existed.
create or replace function public.extension_disconnect(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from extension_tokens where token_hash = hash_token(p_token);
$$;
revoke execute on function public.extension_disconnect(text) from public, anon, authenticated;
grant execute on function public.extension_disconnect(text) to anon, authenticated;

-- Clears out expired tokens. Daily, with pg_cron (see 0012).
create or replace function public.remove_expired_extension_tokens() returns void
language sql security definer set search_path = public as $$
  delete from extension_tokens where coalesce(last_used_at, created_at) <= now() - interval '90 days';
$$;
revoke execute on function public.remove_expired_extension_tokens() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('scrim-remove-expired-extension-tokens', '23 4 * * *',
                          'select public.remove_expired_extension_tokens()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- The extension RPCs, now checking tokens with token_user. Unchanged
-- otherwise, except that they're no longer "stable" (they record use).
-- ---------------------------------------------------------------------------

create or replace function public.extension_submit(
  p_token text, p_game text, p_result jsonb, p_raw text default null, p_player text default null
)
returns table (crew_code text, crew_name text, outcome text)
language plpgsql security definer set search_path = public as $$
declare
  v_user   uuid;
  v_owner  uuid;
  v_puzzle text := p_result ->> 'puzzle';
  c        crews;
begin
  v_user := token_user(p_token);

  if not is_supported_game(p_game) then raise exception 'Unsupported game: %', p_game; end if;

  if p_player is not null then
    if p_player !~ '^[0-9a-f]{64}$' then raise exception 'Invalid player'; end if;
    if v_puzzle is null or v_puzzle !~ '^[0-9]{1,6}$' then raise exception 'Invalid puzzle number'; end if;
    delete from game_claims where claimed_at < now() - interval '7 days';
    insert into game_claims (player, game, puzzle, user_id)
    values (p_player, p_game, v_puzzle, v_user)
    on conflict do nothing;
    select user_id into v_owner from game_claims where player = p_player and game = p_game and puzzle = v_puzzle;
    if v_owner <> v_user then
      crew_code := null;
      crew_name := null;
      outcome := 'not-yours';
      return next;
      return;
    end if;
  end if;

  for c in
    select cr.* from crews cr
    join crew_members m on m.crew_id = cr.id and m.user_id = v_user
    join crew_games g on g.crew_id = cr.id and g.game = p_game
    order by cr.created_at
  loop
    crew_code := c.invite_code;
    crew_name := c.name;
    outcome := record_entry(v_user, c.id, p_game, p_result, p_raw, 'extension');
    return next;
  end loop;
end $$;

revoke execute on function public.extension_submit(text, text, jsonb, text, text) from public;
grant execute on function public.extension_submit(text, text, jsonb, text, text) to anon, authenticated;

drop function if exists public.extension_rankings(text);

create function public.extension_rankings(p_token text)
returns table (
  crew_code    text,
  crew_name    text,
  game         text,
  game_name    text,
  user_id      uuid,
  display_name text,
  is_me        boolean,
  played       int,
  wins         int,
  streak       int,
  max_streak   int
)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_user uuid;
begin
  v_user := token_user(p_token);

  return query
  with my_crews as (
    select c.* from crews c join crew_members m on m.crew_id = c.id and m.user_id = v_user
  ),
  scored as (
    select r.crew_id, r.game, r.id as round_id, r.closes_at, e.user_id,
           case when cg.id is not null then custom_points(cg, e.result)
                else result_points(r.game, e.result) end as pts,
           case when cg.id is not null then not coalesce((e.result ->> 'failed')::boolean, false)
                else result_can_win(r.game, e.result) end as can_win
    from rounds r
    join my_crews c on c.id = r.crew_id
    join entries e on e.round_id = r.id
    left join custom_games cg on cg.crew_id = r.crew_id and 'custom:' || cg.id = r.game
    where r.closes_at <= now()
      -- Only days after the owner last reset the rankings.
      and (c.rankings_reset_at is null or r.closes_at > c.rankings_reset_at)
  ),
  judged as (
    -- Ties share the win, as long as the result can win at all.
    select s.*,
           s.can_win and s.pts = min(s.pts) over (partition by s.round_id) as won
    from scored s
  ),
  days as (
    -- Every finished round, for every current member: won, lost or skipped.
    select r.crew_id, r.game, r.id as round_id, m.user_id,
           j.round_id is not null as played,
           coalesce(j.won, false) as won,
           row_number() over (partition by r.crew_id, r.game, m.user_id order by r.closes_at desc) as rn
    from rounds r
    join my_crews c on c.id = r.crew_id
    join crew_members m on m.crew_id = r.crew_id
    left join judged j on j.round_id = r.id and j.user_id = m.user_id
    where r.closes_at <= now()
      and (c.rankings_reset_at is null or r.closes_at > c.rankings_reset_at)
  ),
  runs as (
    -- Days in one unbroken run of wins (or not) share a run id.
    select d.*,
           d.rn - row_number() over (partition by d.crew_id, d.game, d.user_id, d.won order by d.rn) as run_id
    from days d
  ),
  run_lengths as (
    select r.crew_id, r.game, r.user_id, count(*)::int as len
    from runs r
    where r.won
    group by r.crew_id, r.game, r.user_id, r.run_id
  ),
  per_player as (
    select d.crew_id, d.game, d.user_id,
           (count(*) filter (where d.played))::int as played,
           (count(*) filter (where d.won))::int as wins,
           -- Wins in a row, counting back from the latest day; a skip ends it.
           coalesce(min(d.rn) filter (where not d.won) - 1, count(*))::int as streak,
           -- Longest run of wins in a row.
           coalesce((select max(l.len) from run_lengths l
                     where l.crew_id = d.crew_id and l.game = d.game and l.user_id = d.user_id), 0) as max_streak
    from days d
    group by d.crew_id, d.game, d.user_id
    having count(*) filter (where d.played) > 0
  )
  select c.invite_code, c.name, p.game, coalesce(cg.name, initcap(p.game)), p.user_id, pr.display_name,
         p.user_id = v_user, p.played, p.wins, p.streak, p.max_streak
  from per_player p
  join my_crews c on c.id = p.crew_id
  join profiles pr on pr.id = p.user_id
  left join custom_games cg on cg.crew_id = p.crew_id and 'custom:' || cg.id = p.game
  order by c.created_at, p.game,
           p.wins desc, p.wins::numeric / p.played desc, p.played desc;
end $$;
revoke execute on function public.extension_rankings(text) from public, anon, authenticated;
grant execute on function public.extension_rankings(text) to anon, authenticated;

create or replace function public.extension_games(p_token text)
returns table (
  game      text,
  game_name text,
  url       text
)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_user uuid;
begin
  v_user := token_user(p_token);

  return query
  select g.game, cg.name, cg.url
  from crew_games g
  join crew_members m on m.crew_id = g.crew_id and m.user_id = v_user
  left join custom_games cg on cg.crew_id = g.crew_id and 'custom:' || cg.id = g.game
  group by g.game, cg.name, cg.url
  order by min(g.added_at), g.game;
end $$;
revoke execute on function public.extension_games(text) from public, anon, authenticated;
grant execute on function public.extension_games(text) to anon, authenticated;

create or replace function public.extension_results(p_token text, p_puzzles jsonb)
returns table (game text, puzzle text, result jsonb, crews int, submitted_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare v_user uuid;
begin
  v_user := token_user(p_token);
  if jsonb_typeof(p_puzzles) is distinct from 'object' then raise exception 'Invalid puzzles'; end if;

  return query
  select r.game, r.puzzle_id,
         -- The same result goes to every crew; the latest one if they differ.
         (array_agg(e.result order by e.submitted_at desc))[1],
         count(distinct r.crew_id)::int,
         max(e.submitted_at)
  from entries e
  join rounds r on r.id = e.round_id
  join crew_members m on m.crew_id = r.crew_id and m.user_id = v_user
  join jsonb_each_text(p_puzzles) p (game, puzzle) on p.game = r.game and p.puzzle = r.puzzle_id
  where e.user_id = v_user
  group by r.game, r.puzzle_id
  order by max(e.submitted_at) desc;
end $$;
revoke execute on function public.extension_results(text, jsonb) from public, anon, authenticated;
grant execute on function public.extension_results(text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
