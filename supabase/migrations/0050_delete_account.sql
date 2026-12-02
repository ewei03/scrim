-- Delete my account, from the profile page (it used to take a GitHub issue).
--
-- Deleting the auth user takes the profile, and with it everything that
-- cascades from it: crew memberships, every result (finished days too, so
-- they leave crews' history and rankings), voids, extension tokens, game
-- claims, join requests and game order. On top of that:
--   * Crews you own go to their longest-standing signed-in member (guests
--     can't own crews, 0024), or are deleted when there isn't one.
--     delete_account_plan says which, before you confirm.
--   * Your feedback goes too (it may hold the email address you gave).
--   * Crews you're in see that you left, as with removed guests (0037); that
--     notice keeps only your name, for a week.
--
-- Safe to run again.

-- Who'd take over a crew if its owner left: the signed-in member (not the
-- owner) who joined first. Null when there's none.
create or replace function public.crew_successor(p_crew uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select m.user_id
  from crew_members m
  join crews c on c.id = m.crew_id
  join profiles p on p.id = m.user_id
  where m.crew_id = p_crew and m.user_id <> c.created_by and not p.is_guest
  order by m.joined_at, m.user_id
  limit 1;
$$;
revoke execute on function public.crew_successor(uuid) from public, anon, authenticated;

-- What deleting your account would do to the crews you own.
create or replace function public.delete_account_plan()
returns table (crew_id uuid, crew_name text, outcome text, new_owner_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  return query
  select c.id, c.name,
         case when s.id is null then 'deleted' else 'transferred' end,
         s.display_name
  from crews c
  left join profiles s on s.id = crew_successor(c.id)
  where c.created_by = auth.uid()
  order by c.created_at;
end $$;
revoke execute on function public.delete_account_plan() from public, anon, authenticated;
grant execute on function public.delete_account_plan() to authenticated;

-- Deletes your account and everything in it. There's no undo.
create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  c      crews;
  v_next uuid;
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  -- Crews you own: handed on, or deleted with everything in them.
  for c in select * from crews where created_by = v_user loop
    v_next := crew_successor(c.id);
    if v_next is null then
      delete from crews where id = c.id;
    else
      update crews set created_by = v_next where id = c.id;
    end if;
  end loop;

  -- The crews you're still in hear that you left.
  insert into crew_removals (crew_id, user_id, display_name)
  select m.crew_id, null, p.display_name
  from crew_members m
  join profiles p on p.id = m.user_id
  where m.user_id = v_user;

  delete from game_suggestions where user_id = v_user;

  -- The rest cascades from here. Unlike the guest cleanup, a failure here
  -- isn't swallowed: nobody should be told their account is gone when it isn't.
  delete from auth.users where id = v_user;
  if not found then raise exception 'Couldn''t find your account'; end if;
end $$;
revoke execute on function public.delete_account() from public, anon, authenticated;
grant execute on function public.delete_account() to authenticated;

notify pgrst, 'reload schema';
