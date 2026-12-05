-- SQL 72: tidy dish (recipe) and ingredient names: capital first letter of each word, single spaces.
-- Small joining words stay lowercase in the middle of a name (Sinigang na Baboy, Pork with Gata).
-- Only the first letter of a word is changed, so BBQ, Romualdo's and 3-Cheese stay as typed.
-- New and edited names are tidied the same way from now on. Safe to run again.

create or replace function tidy_name(p text) returns text language plpgsql immutable as $$
declare w text[]; out text := ''; i int; x text;
  small text[] := array['na', 'sa', 'ng', 'at', 'ni', 'kay', 'with', 'and', 'of', 'in', 'on', 'or', 'a', 'the', 'w/', 'de', 'la', 'con', 'al'];
begin
  if p is null then return null; end if;
  w := regexp_split_to_array(btrim(regexp_replace(p, '\s+', ' ', 'g')), ' ');
  for i in 1 .. coalesce(array_length(w, 1), 0) loop
    x := w[i];
    if i > 1 and lower(x) = any(small) then x := lower(x);
    elsif lower(x) in ('bbq', 'bbq,') then x := upper(x);
    else
      -- first letter of the word, and of each part after a hyphen, slash or bracket
      x := regexp_replace(x, '(^|[-/(])([a-zñ])', '\1§§\2', 'g');
      while position('§§' in x) > 0 loop
        x := overlay(x placing upper(substr(x, position('§§' in x) + 2, 1)) from position('§§' in x) for 3);
      end loop;
    end if;
    out := out || case when i > 1 then ' ' else '' end || x;
  end loop;
  return out;
end $$;

-- 1. Dishes (recipe names). A name that would clash with another dish is left alone and listed below.
update dishes d set name = tidy_name(d.name)
where d.name is distinct from tidy_name(d.name)
  and not exists (select 1 from dishes o where o.id <> d.id and o.name = tidy_name(d.name));

-- 2. Ingredients (store items)
update items i set name = tidy_name(i.name)
where i.name is distinct from tidy_name(i.name)
  and not exists (select 1 from items o where o.id <> i.id and o.name = tidy_name(i.name));

-- Keep them tidy from now on
create or replace function tidy_name_trg() returns trigger language plpgsql as $$
begin
  new.name := tidy_name(new.name);
  return new;
end $$;
drop trigger if exists tidy_name on dishes;
create trigger tidy_name before insert or update of name on dishes for each row execute function tidy_name_trg();
drop trigger if exists tidy_name on items;
create trigger tidy_name before insert or update of name on items for each row execute function tidy_name_trg();

-- Names that could not be tidied because the tidy version already exists (same dish typed twice).
-- Merge or rename these by hand.
select 'dish' as what, d.name as typed, tidy_name(d.name) as same_as from dishes d
where d.name is distinct from tidy_name(d.name)
union all
select 'ingredient', i.name, tidy_name(i.name) from items i
where i.name is distinct from tidy_name(i.name);
