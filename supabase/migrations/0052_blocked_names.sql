-- Offensive names: hate slurs and explicit sexual terms are refused as crew
-- names and display names. Mild swearing is allowed (friends' crews).
--
-- Checked by triggers, so every way a name is set is covered: create_crew and
-- update_crew_settings (crews), renaming yourself (profiles, straight from the
-- API), and new accounts (handle_new_user, where a blocked name becomes
-- "Player" instead of failing the sign-up). Like the emoji rule (0045), only
-- names being set or changed are checked: existing ones keep working.
--
-- The list is a table nobody can read through the API, so it isn't handed to
-- browsers, and terms can be added later with a plain insert:
--   insert into blocked_name_terms (term, anywhere) values ('...', false);
--
-- Matching, after lowercasing and undoing common look-alikes (0→o, 1→i, !→i,
-- 3→e, 4→a, @→a, 5→s, $→s, 7→t):
--   anywhere = true:  the term anywhere in the name with spaces and
--                     punctuation removed ("f.a.g.g.o.t", "xNiggerx").
--   anywhere = false: a whole word (or the word plus "s"), or the whole name
--                     once spaced-out letters are joined ("c u n t"). For
--                     terms that hide inside innocent words: Scunthorpe,
--                     cockatoo, grape, analysis, cucumber, raccoon, therapist.
-- No filter catches everything; this stops the casual cases.
--
-- Safe to run again (like the others).

create table if not exists public.blocked_name_terms (
  term     text primary key check (term ~ '^[a-z]+$'),
  anywhere boolean not null
);
alter table public.blocked_name_terms enable row level security;
-- No policies: not readable or writable through the API.
revoke all on public.blocked_name_terms from anon, authenticated;

insert into public.blocked_name_terms (term, anywhere) values
  -- Hate slurs and symbols.
  ('nigger', true), ('nigga', true), ('faggot', true), ('wetback', true), ('tranny', true),
  ('raghead', true), ('towelhead', true), ('jigaboo', true), ('porchmonkey', true),
  ('hitler', true), ('kkk', true), ('siegheil', true), ('retard', true),
  ('fag', false), ('kike', false), ('chink', false), ('spic', false), ('coon', false),
  ('gook', false), ('dyke', false), ('beaner', false), ('paki', false),
  ('nazi', false), ('heil', false),
  -- Explicit sexual terms.
  ('penis', true), ('vagina', true), ('whore', true), ('slut', true), ('cumshot', true),
  ('blowjob', true), ('handjob', true), ('rimjob', true), ('dildo', true), ('porn', true),
  ('hentai', true), ('titties', true), ('jizz', true), ('milf', true), ('orgasm', true),
  ('pedophile', true), ('paedophile', true), ('molest', true),
  ('incest', true), ('bestiality', true),
  ('cunt', false), ('cock', false), ('dick', false), ('pussy', false), ('twat', false),
  ('cum', false), ('anal', false), ('anus', false), ('boob', false),
  ('orgy', false), ('rape', false), ('rapist', false), ('pedo', false), ('paedo', false)
on conflict (term) do nothing;

create or replace function public.name_is_blocked(p_name text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_norm   text := translate(lower(coalesce(p_name, '')), '01!|3@45$7', 'oiiieaasst');
  v_joined text := regexp_replace(v_norm, '[^a-z]', '', 'g');
  v_words  text[] := regexp_split_to_array(trim(regexp_replace(v_norm, '[^a-z]+', ' ', 'g')), ' ');
begin
  return exists (
    select 1 from blocked_name_terms t
    where (t.anywhere and position(t.term in v_joined) > 0)
       or (not t.anywhere and (v_joined = t.term or v_joined = t.term || 's'
                               or t.term = any(v_words) or t.term || 's' = any(v_words)))
  );
end $$;
-- Only the triggers below use it (0017: private unless granted).
revoke execute on function public.name_is_blocked(text) from public, anon, authenticated;

-- Crews: refuse the name on create and rename. Security definer so it can
-- read the list whoever's asking.
create or replace function public.check_crew_name_blocked() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' or new.name is distinct from old.name) and name_is_blocked(new.name) then
    raise exception 'That crew name isn''t allowed. Please pick another.';
  end if;
  return new;
end $$;

drop trigger if exists crews_name_blocked on public.crews;
create trigger crews_name_blocked before insert or update of name on public.crews
  for each row execute function public.check_crew_name_blocked();

-- Profiles: a rename is refused; a new account's name becomes "Player".
create or replace function public.check_display_name_blocked() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if name_is_blocked(new.display_name) then new.display_name := 'Player'; end if;
  elsif new.display_name is distinct from old.display_name and name_is_blocked(new.display_name) then
    raise exception 'That display name isn''t allowed. Please pick another.';
  end if;
  return new;
end $$;

drop trigger if exists profiles_display_name_blocked on public.profiles;
create trigger profiles_display_name_blocked before insert or update of display_name on public.profiles
  for each row execute function public.check_display_name_blocked();

notify pgrst, 'reload schema';
