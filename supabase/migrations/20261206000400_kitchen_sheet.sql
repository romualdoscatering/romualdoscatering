-- SQL 75: data for the internal Kitchen sheet (one row per menu line).
-- Portions use the same rule as purchasing (menu_line_servings), so the sheet and the shopping list always agree.
-- Read-only; safe to run again.

create or replace function event_kitchen_lines(p_event uuid)
returns table (line_id uuid, servings numeric, recipe_status text, batch_serves numeric, tray_serves numeric)
language plpgsql stable security definer set search_path = public as $$
declare e events;
begin
  select * into e from events where id = p_event;
  if e.id is null then raise exception 'Event not found'; end if;
  if not (is_admin() or member_of('catering')) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select m.id, round(menu_line_servings(m, e), 1),
         case when m.pack_id is not null then 'pack'
              when m.dish_id is null then 'typed'
              when r.dish_id is null then 'none'
              else r.status::text end,
         r.batch_serves::numeric, d.tray_serves::numeric
  from event_menu m left join recipes r on r.dish_id = m.dish_id left join dishes d on d.id = m.dish_id
  where m.event_id = p_event;
end $$;
revoke all on function event_kitchen_lines(uuid) from public, anon;
grant execute on function event_kitchen_lines(uuid) to authenticated;
