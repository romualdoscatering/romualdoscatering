-- Floor plan walls and dividers: thin lines drawn on the floor plan. Run after SQL 31. Safe to run more than once.
alter table pos_tables drop constraint if exists pos_tables_kind_check;
alter table pos_tables add constraint pos_tables_kind_check check (kind in ('table', 'label', 'wall'));
alter table pos_tables drop constraint if exists pos_tables_shape_check;
alter table pos_tables add constraint pos_tables_shape_check check (shape in ('square', 'round', 'long', 'wall', 'divider'));
alter table pos_tables drop constraint if exists pos_tables_w_check;
alter table pos_tables add constraint pos_tables_w_check check (w between 0.3 and 100);
alter table pos_tables drop constraint if exists pos_tables_h_check;
alter table pos_tables add constraint pos_tables_h_check check (h between 0.3 and 100);

-- Same save as before; only tables need a unique number (labels and walls can repeat)
create or replace function floor_save(p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare it jsonb; rid uuid; n int := 0; keep uuid[] := '{}';
begin
  if not (is_admin() or has_role('restaurant', array['manager']::app_role[])) then raise exception 'Only the owner or a restaurant manager can change the floor plan'; end if;
  if (select count(*) from jsonb_array_elements(coalesce(p_items, '[]'))) > 300 then raise exception 'Too many items on the floor'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]')) j where coalesce(j ->> 'kind', 'table') = 'table'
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
            greatest(least((it ->> 'w')::numeric, 100), 0.3), greatest(least((it ->> 'h')::numeric, 100), 0.3), n, now())
    on conflict (id) do update set area = excluded.area, kind = excluded.kind, label = excluded.label, seats = excluded.seats, shape = excluded.shape,
      x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, sort = excluded.sort, updated_at = now()
    returning id into rid;
    keep := keep || rid;
  end loop;
  delete from pos_tables where not (id = any(keep));
  return n;
end $$;
revoke all on function floor_save(jsonb) from public, anon;
grant execute on function floor_save(jsonb) to authenticated;
