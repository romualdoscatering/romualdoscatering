-- Restaurant floor plan for the POS (tables you tap to open or continue an order) and the kitchen screen's
-- time colours (minutes before a ticket turns amber / red). Run after SQL 30. Safe to run more than once.

-- Tables and labels (counter, door, kitchen…) placed on the floor; x, y, w, h are % of the floor area
create table if not exists pos_tables (
  id      uuid primary key default gen_random_uuid(),
  area    text not null default 'Dining' check (length(trim(area)) between 1 and 30),
  kind    text not null default 'table' check (kind in ('table', 'label')),
  label   text not null check (length(trim(label)) between 1 and 30),
  seats   int check (seats is null or seats between 1 and 40),
  shape   text not null default 'square' check (shape in ('square', 'round', 'long')),
  x       numeric(6,2) not null default 5  check (x between 0 and 100),
  y       numeric(6,2) not null default 5  check (y between 0 and 100),
  w       numeric(6,2) not null default 10 check (w between 2 and 100),
  h       numeric(6,2) not null default 12 check (h between 2 and 100),
  sort    int not null default 0,
  updated_at timestamptz not null default now()
);
alter table pos_tables enable row level security;
drop policy if exists "read" on pos_tables;
create policy "read" on pos_tables for select using (member_of('restaurant') or is_admin());
revoke insert, update, delete on pos_tables from anon, authenticated;
grant select on pos_tables to authenticated;

-- Save the whole layout at once (rows not in the list are removed). Owner and restaurant managers.
create or replace function floor_save(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; rid uuid; n int := 0; keep uuid[] := '{}';
begin
  if not (is_admin() or has_role('restaurant', array['manager']::app_role[])) then raise exception 'Only the owner or a restaurant manager can change the floor plan'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(p_items, '[]'))) > 200 then raise exception 'Too many items on the floor'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) j where j ->> 'kind' is distinct from 'label'
             group by lower(trim(j ->> 'label')) having count(*) > 1) then
    raise exception 'Two tables have the same number or name';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    n := n + 1;
    insert into pos_tables(id, area, kind, label, seats, shape, x, y, w, h, sort, updated_at)
    values (coalesce(nullif(it ->> 'id', '')::uuid, gen_random_uuid()), coalesce(nullif(trim(it ->> 'area'), ''), 'Dining'),
            coalesce(nullif(it ->> 'kind', ''), 'table'), trim(it ->> 'label'), nullif(it ->> 'seats', '')::int,
            coalesce(nullif(it ->> 'shape', ''), 'square'),
            greatest(least((it ->> 'x')::numeric, 100), 0), greatest(least((it ->> 'y')::numeric, 100), 0),
            greatest(least((it ->> 'w')::numeric, 100), 2), greatest(least((it ->> 'h')::numeric, 100), 2), n, now())
    on conflict (id) do update set area = excluded.area, kind = excluded.kind, label = excluded.label, seats = excluded.seats, shape = excluded.shape,
      x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, sort = excluded.sort, updated_at = now()
    returning id into rid;
    keep := keep || rid;
  end loop;
  delete from pos_tables where not (id = any(keep));
  return n;
end $$;

-- Kitchen screen timing: amber after kds_warn minutes, red after kds_late minutes
alter table pos_settings add column if not exists kds_warn int not null default 10 check (kds_warn between 1 and 120);
alter table pos_settings add column if not exists kds_late int not null default 20 check (kds_late between 2 and 240);

create or replace function kds_set_times(p_warn int, p_late int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('restaurant', array['manager', 'head_chef']::app_role[])) then raise exception 'Only the owner, a restaurant manager or the head chef can change this'; end if;
  if p_warn is null or p_late is null or p_warn < 1 or p_late <= p_warn or p_late > 240 then raise exception 'Red must come after amber (for example 10 and 20 minutes)'; end if;
  update pos_settings set kds_warn = p_warn, kds_late = p_late where id = 1;
end $$;

-- The kitchen board also returns the timing, so every kitchen tablet uses the same colours
create or replace function kitchen_times() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('warn', coalesce(kds_warn, 10), 'late', coalesce(kds_late, 20)) from pos_settings where id = 1 $$;

revoke all on function floor_save(jsonb), kds_set_times(int, int), kitchen_times() from public, anon;
grant execute on function floor_save(jsonb), kds_set_times(int, int), kitchen_times() to authenticated;
