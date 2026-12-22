-- SQL 99: Medium tray option (kitchen only, not offered to clients)
-- A menu line's tray size: null = large (the standard tray), 'medium' = medium tray.
alter table public.event_menu add column if not exists tray_size text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'event_menu_tray_size_check') then
    alter table public.event_menu add constraint event_menu_tray_size_check check (tray_size is null or tray_size = 'medium');
  end if;
end $$;

-- Owner settings: how many guests a medium tray serves, and its specs for the kitchen
create or replace function public.admin_set_config(p_key text, p_value text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
begin
  if not is_admin() then raise exception 'Owner only'; end if;
  if p_key not in ('vapid_public', 'gmaps_key', 'origin', 'kitchens', 'setup_mins', 'load_mins', 'tray_medium_serves', 'tray_medium_spec') then raise exception 'Unknown setting'; end if;
  insert into app_config(key, value) values (p_key, p_value) on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end $function$;
insert into public.app_config(key, value) values ('tray_medium_serves', '5') on conflict (key) do nothing;

-- Portions: a medium tray counts as (medium serves / 10) of a large tray, for purchasing and prep
create or replace function public.menu_line_servings(m event_menu, e events)
 returns numeric language sql stable
as $function$
  select case
    when m.servings is not null then m.servings
    when m.qty is not null and m.dish_id is not null then m.qty * coalesce((select tray_serves from dishes where id = m.dish_id), 10)
      * case when m.tray_size = 'medium' then coalesce((select nullif(value, '')::numeric from app_config where key = 'tray_medium_serves'), 5) / 10 else 1 end
    when m.qty is not null and m.pack_id is not null then m.qty
    else coalesce(e.pax, 0) * coalesce((select share from course_rules where course = m.course), 1)
  end
$function$;

create or replace function public.events_board(p_from date, p_to date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not (is_admin() or is_active_user()) then raise exception 'Sign in to see the events board.'; end if;
  if p_to < p_from or p_to - p_from > 120 then raise exception 'Choose up to 120 days.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'ref', e.ref, 'title', e.title, 'client', coalesce(c.name, e.sheet ->> 'client', e.title),
      'event_type', e.event_type, 'kind', e.kind, 'event_date', e.event_date, 'serve_time', e.serve_time,
      'venue', e.venue, 'pax', e.pax, 'status', e.status, 'venue_lat', e.venue_lat, 'venue_lng', e.venue_lng, 'kitchen', e.kitchen,
      'travel_mins', t.mins, 'travel_km', t.km, 'travel_source', t.source,
      'run_status', r.status, 'run_left_at', r.left_at, 'run_arrived_at', r.arrived_at, 'run_done_at', r.done_at,
      'fulfil', e.sheet ->> 'fulfil', 'call', e.sheet ->> 'call', 'pull', e.sheet ->> 'pull', 'pkg', e.sheet ->> 'pkg',
      'motif', e.sheet ->> 'motif', 'setup', e.sheet ->> 'setup', 'allergy', e.sheet ->> 'allergy', 'special', e.sheet ->> 'special',
      'menu', coalesce((select jsonb_agg(jsonb_build_object('course', m.course, 'name', coalesce(nullif(m.custom_name, ''), d.name, p.name),
                                                            'qty', m.qty, 'tray_size', m.tray_size, 'servings', m.servings, 'note', m.note) order by m.sort, m.course)
                        from event_menu m left join dishes d on d.id = m.dish_id left join pack_sets p on p.id = m.pack_id
                        where m.event_id = e.id), '[]'::jsonb)
    ) order by e.event_date, e.serve_time nulls last)
    from events e left join clients c on c.id = e.client_id left join event_travel t on t.event_id = e.id left join event_runs r on r.event_id = e.id
    where e.event_date between p_from and p_to and e.status not in ('cancelled', 'closed')
  ), '[]'::jsonb);
end $function$;

create or replace function public.production_sheet(p_date date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if not (is_admin() or member_of('catering') or has_role('restaurant', array['manager', 'head_chef', 'chef']::app_role[])) then
    raise exception 'Only the kitchen and event teams can see the production sheet'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'event_id', e.id, 'ref', e.ref, 'client', coalesce(c.name, e.title), 'kind', e.kind, 'pax', e.pax, 'serve_time', e.serve_time,
      'event_date', e.event_date, 'status', e.status, 'kitchen', e.kitchen, 'fulfil', e.sheet ->> 'fulfil', 'allergy', e.sheet ->> 'allergy',
      'venue_lat', e.venue_lat, 'venue_lng', e.venue_lng, 'travel_mins', t.mins, 'travel_km', t.km, 'travel_source', t.source,
      'course', m.course, 'dish_id', m.dish_id, 'pack_id', m.pack_id,
      'name', coalesce(nullif(m.custom_name, ''), d.name, ps.name), 'qty', m.qty, 'tray_size', m.tray_size, 'servings', m.servings, 'note', m.note,
      'tray_serves', d.tray_serves
    ) order by e.serve_time nulls last, m.sort)
    from events e join event_menu m on m.event_id = e.id left join dishes d on d.id = m.dish_id left join pack_sets ps on ps.id = m.pack_id
    left join clients c on c.id = e.client_id left join event_travel t on t.event_id = e.id
    where e.event_date = p_date and e.status not in ('cancelled', 'closed', 'inquiry')
  ), '[]'::jsonb);
end $function$;
