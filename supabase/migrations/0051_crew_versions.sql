-- A cheap "has anything changed?" for crew pages.
--
-- An open crew page used to re-read everything every few seconds: each game's
-- board every 10 s, and the whole crew (every round ever played, with every
-- entry) every 20 s, whether anything had changed or not. Now it asks
-- crew_version every 10 s, one tiny row, and only re-reads when the answer
-- changes.
--
-- The version is two parts:
--   * a counter bumped by triggers whenever something a crew page shows is
--     written: entries, voids, rounds, members, games, custom games, the crew
--     itself, join requests, removal notices, and members' names;
--   * how many of the crew's rounds have closed, since a round's results show
--     when it closes, which isn't a write.
--
-- Safe to run again.

create table if not exists public.crew_versions (
  crew_id uuid primary key references public.crews (id) on delete cascade,
  version bigint not null default 0
);
-- Only reachable through crew_version and the triggers below.
alter table public.crew_versions enable row level security;

-- Bumps a crew's counter. A crew that's gone (e.g. being deleted, its rows
-- cascading) is skipped.
create or replace function public.bump_crew_version(p_crew uuid) returns void
language sql security definer set search_path = public as $$
  insert into crew_versions (crew_id, version)
  select id, 1 from crews where id = p_crew
  on conflict (crew_id) do update set version = crew_versions.version + 1;
$$;
revoke execute on function public.bump_crew_version(uuid) from public, anon, authenticated;

create or replace function public.crew_version_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec  record;
  v_id uuid;
begin
  if tg_op = 'DELETE' then rec := old; else rec := new; end if;

  if tg_table_name = 'profiles' then
    -- A member's name (or guest tag) shows in every crew they're in.
    for v_id in select crew_id from crew_members where user_id = rec.id loop
      perform bump_crew_version(v_id);
    end loop;
    return null;
  end if;

  if tg_table_name = 'crews' then
    v_id := rec.id;
  elsif tg_table_name in ('entries', 'voided_entries') then
    select crew_id into v_id from rounds where id = rec.round_id;
  else
    v_id := rec.crew_id;
  end if;
  if v_id is not null then perform bump_crew_version(v_id); end if;
  return null;
end $$;
revoke execute on function public.crew_version_trigger() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['entries', 'voided_entries', 'rounds', 'crew_members', 'crew_games',
                           'custom_games', 'crew_join_requests', 'crew_removals'] loop
    execute format('drop trigger if exists crew_version on public.%I', t);
    execute format(
      'create trigger crew_version after insert or update or delete on public.%I
       for each row execute function public.crew_version_trigger()', t);
  end loop;
end $$;

-- The crew itself: settings, name, owner. (Deleting it takes its version too.)
drop trigger if exists crew_version on public.crews;
create trigger crew_version after update on public.crews
  for each row execute function public.crew_version_trigger();

drop trigger if exists crew_version on public.profiles;
create trigger crew_version after update of display_name, is_guest on public.profiles
  for each row
  when (old.display_name is distinct from new.display_name or old.is_guest is distinct from new.is_guest)
  execute function public.crew_version_trigger();

-- What a crew page polls. Null when you're not in the crew (left, removed, or
-- it's gone), which the page takes as a change: its reload then finds out which.
create or replace function public.crew_version(p_crew uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when is_crew_member(p_crew) then
    coalesce((select version from crew_versions where crew_id = p_crew), 0)::text
    || ':' || (select count(*) from rounds where crew_id = p_crew and closes_at <= now())::text
  end;
$$;
revoke execute on function public.crew_version(uuid) from public, anon, authenticated;
grant execute on function public.crew_version(uuid) to authenticated;

notify pgrst, 'reload schema';
