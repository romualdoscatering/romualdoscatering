-- 41 · Floor plan layouts: Default, Variation 1, Variation 2 for the L-shaped 80 m² dining room.
-- The POS shows the layout in use; managers switch it in Floor plan. Safe to run more than once.
alter table pos_tables add column if not exists layout text not null default 'Default';
alter table pos_settings add column if not exists floor_layout text not null default 'Default';

-- Save one layout (the others are left as they are)
drop function if exists floor_save(jsonb);
create or replace function floor_save(p_items jsonb, p_layout text default 'Default') returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; rid uuid; n int := 0; keep uuid[] := '{}'; lay text := coalesce(nullif(trim(p_layout), ''), 'Default');
begin
  if not (is_admin() or has_role('restaurant', array['manager']::app_role[])) then raise exception 'Only the owner or a restaurant manager can change the floor plan'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(p_items, '[]'))) > 300 then raise exception 'Too many items on the floor'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) j where coalesce(j ->> 'kind', 'table') = 'table'
             group by lower(trim(j ->> 'label')) having count(*) > 1) then
    raise exception 'Two tables have the same number or name';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    n := n + 1;
    insert into pos_tables(id, layout, area, kind, label, seats, shape, x, y, w, h, sort, updated_at)
    values (coalesce(nullif(it ->> 'id', '')::uuid, gen_random_uuid()), lay, coalesce(nullif(trim(it ->> 'area'), ''), 'Dining'),
            coalesce(nullif(it ->> 'kind', ''), 'table'), trim(it ->> 'label'), nullif(it ->> 'seats', '')::int,
            coalesce(nullif(it ->> 'shape', ''), 'square'),
            greatest(least((it ->> 'x')::numeric, 100), 0), greatest(least((it ->> 'y')::numeric, 100), 0),
            greatest(least((it ->> 'w')::numeric, 100), 0.3), greatest(least((it ->> 'h')::numeric, 100), 0.3), n, now())
    on conflict (id) do update set layout = excluded.layout, area = excluded.area, kind = excluded.kind, label = excluded.label, seats = excluded.seats, shape = excluded.shape,
      x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, sort = excluded.sort, updated_at = now()
    returning id into rid;
    keep := keep || rid;
  end loop;
  delete from pos_tables where layout = lay and not (id = any(keep));
  return n;
end $$;
revoke all on function floor_save(jsonb, text) from public, anon;
grant execute on function floor_save(jsonb, text) to authenticated;

-- Which layout the POS uses
create or replace function floor_use(p_layout text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or has_role('restaurant', array['manager']::app_role[])) then raise exception 'Only the owner or a restaurant manager can change the floor plan'; end if;
  if not exists (select 1 from pos_tables where layout = p_layout and kind = 'table') then raise exception 'That layout has no tables yet: save it first'; end if;
  update pos_settings set floor_layout = p_layout where id = 1;
  return p_layout;
end $$;
revoke all on function floor_use(text) from public, anon;
grant execute on function floor_use(text) to authenticated;

-- Starting arrangements from the owner's floor drawing (Dec 1, 2026).
-- The tables saved before today are kept, set aside as layout "Previous"; Variations are added only when empty.
do $$
begin
  if not exists (select 1 from pos_tables where layout = 'Default' and label = 'Hotel door') then
    update pos_tables set layout = 'Previous' where layout = 'Default';
    insert into pos_tables(layout, area, kind, label, seats, shape, x, y, w, h, sort) values
    ('Default', 'Dining', 'label', 'Entrance', null, 'square', 30, 0.5, 17, 6, 1),
    ('Default', 'Dining', 'label', 'Hotel door', null, 'square', 84, 13, 15.5, 6, 2),
    ('Default', 'Dining', 'label', 'Cashier', null, 'square', 35, 40, 15, 6, 3),
    ('Default', 'Dining', 'label', 'Kitchen door', null, 'square', 14, 40, 17, 6, 4),
    ('Default', 'Dining', 'table', '1', 4, 'square', 3, 6, 10, 14, 5),
    ('Default', 'Dining', 'table', '2', 4, 'square', 16, 6, 10, 14, 6),
    ('Default', 'Dining', 'table', '3', 4, 'square', 50, 6, 10, 14, 7),
    ('Default', 'Dining', 'table', '4', 4, 'square', 62, 6, 10, 14, 8),
    ('Default', 'Dining', 'table', '5', 4, 'square', 74, 6, 10, 14, 9),
    ('Default', 'Dining', 'table', '6', 4, 'square', 3, 24, 10, 14, 10),
    ('Default', 'Dining', 'table', '7', 4, 'square', 16, 24, 10, 14, 11),
    ('Default', 'Dining', 'table', '8', 2, 'square', 50, 25, 7, 11, 12),
    ('Default', 'Dining', 'table', '9', 2, 'square', 59, 25, 7, 11, 13),
    ('Default', 'Dining', 'table', '10', 2, 'square', 68, 25, 7, 11, 14),
    ('Default', 'Dining', 'table', '15', 9, 'round', 80, 24, 14, 22, 15),
    ('Default', 'Dining', 'table', '11', 4, 'square', 3, 49, 10, 14, 16),
    ('Default', 'Dining', 'table', '12', 4, 'square', 17, 49, 10, 14, 17),
    ('Default', 'Dining', 'table', '13', 4, 'square', 3, 65, 10, 14, 18),
    ('Default', 'Dining', 'table', '14', 4, 'square', 17, 65, 10, 14, 19);
  end if;
  if not exists (select 1 from pos_tables where layout = 'Variation 1') then
    insert into pos_tables(layout, area, kind, label, seats, shape, x, y, w, h, sort) values
    ('Variation 1', 'Dining', 'label', 'Entrance', null, 'square', 30, 0.5, 17, 6, 1),
    ('Variation 1', 'Dining', 'label', 'Hotel door', null, 'square', 84, 13, 15.5, 6, 2),
    ('Variation 1', 'Dining', 'label', 'Cashier', null, 'square', 35, 40, 15, 6, 3),
    ('Variation 1', 'Dining', 'label', 'Kitchen door', null, 'square', 14, 40, 17, 6, 4),
    ('Variation 1', 'Dining', 'table', '1', 10, 'long', 3, 6, 26, 13, 5),
    ('Variation 1', 'Dining', 'table', '2', 10, 'long', 50, 6, 26, 13, 6),
    ('Variation 1', 'Dining', 'table', '3', 10, 'long', 3, 24, 26, 13, 7),
    ('Variation 1', 'Dining', 'table', '4', 10, 'long', 50, 24, 26, 13, 8),
    ('Variation 1', 'Dining', 'table', '7', 9, 'round', 80, 22, 14, 22, 9),
    ('Variation 1', 'Dining', 'table', '5', 8, 'long', 3, 50, 24, 13, 10),
    ('Variation 1', 'Dining', 'table', '6', 8, 'long', 3, 64, 24, 13, 11);
  end if;
  if not exists (select 1 from pos_tables where layout = 'Variation 2') then
    insert into pos_tables(layout, area, kind, label, seats, shape, x, y, w, h, sort) values
    ('Variation 2', 'Dining', 'label', 'Entrance', null, 'square', 30, 0.5, 17, 6, 1),
    ('Variation 2', 'Dining', 'label', 'Hotel door', null, 'square', 84, 13, 15.5, 6, 2),
    ('Variation 2', 'Dining', 'label', 'Cashier', null, 'square', 35, 40, 15, 6, 3),
    ('Variation 2', 'Dining', 'label', 'Kitchen door', null, 'square', 14, 40, 17, 6, 4),
    ('Variation 2', 'Dining', 'label', 'Buffet', null, 'square', 3, 48, 26, 7, 5),
    ('Variation 2', 'Dining', 'table', '1', 6, 'round', 3, 5, 11, 17, 6),
    ('Variation 2', 'Dining', 'table', '2', 6, 'round', 19, 5, 11, 17, 7),
    ('Variation 2', 'Dining', 'table', '3', 6, 'round', 52, 5, 11, 17, 8),
    ('Variation 2', 'Dining', 'table', '4', 6, 'round', 68, 5, 11, 17, 9),
    ('Variation 2', 'Dining', 'table', '5', 6, 'round', 11, 23, 11, 17, 10),
    ('Variation 2', 'Dining', 'table', '6', 6, 'round', 56, 24, 11, 17, 11),
    ('Variation 2', 'Dining', 'table', '7', 9, 'round', 76, 24, 14, 22, 12),
    ('Variation 2', 'Dining', 'table', '8', 6, 'round', 3, 60, 11, 17, 13),
    ('Variation 2', 'Dining', 'table', '9', 6, 'round', 17, 60, 11, 17, 14);
  end if;
end $$;
