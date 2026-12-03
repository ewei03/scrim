-- Lets the guest sign-in form refuse an offensive name before the account is
-- made. Without it, 0052 quietly turns a blocked new-account name into
-- "Player" (it can't refuse there: an error would fail the sign-up with
-- Supabase's generic "Database error saving new user"), so the form looked
-- like it had accepted the name.
--
-- Callable signed out, since the form runs before there's an account. It
-- says only whether one name is allowed; the list itself stays unreadable.
-- 0052's triggers still enforce the rule whatever the page does.
--
-- Safe to run again (like the others).

create or replace function public.display_name_allowed(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select not name_is_blocked(p_name);
$$;

revoke execute on function public.display_name_allowed(text) from public;
grant execute on function public.display_name_allowed(text) to anon, authenticated;

notify pgrst, 'reload schema';
