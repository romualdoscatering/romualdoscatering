-- SQL 62 · Drive time worked out by itself with Google Maps, and the jump-off time in the reminders.
--  · The every-minute job asks Google Maps (with traffic) for the drive of events in the next 2 days that go out
--    (buffets and deliveries): first time, every 6 hours, and every 20 minutes in the 3 hours before the jump-off.
--  · If Google can't do it, the reason is saved so the event page can show it.
--  · The day-before reminder (to everyone) now says when the food must be ready, the jump-off and the drive.
-- Run AFTER SQL 61. Safe to run more than once.

alter table event_travel alter column mins drop not null;
alter table event_travel add column if not exists google_error text;
alter table event_travel add column if not exists tried_at timestamptz;

-- Jump-off (leave the kitchen) for an event, from the saved drive time; null when there's no drive time yet
create or replace function event_jumpoff(p_event uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select ((e.event_date + e.serve_time) at time zone 'Asia/Manila')
         - make_interval(mins => coalesce((select nullif(value, '')::int from app_config where key = 'setup_mins'), 30) + t.mins)
  from events e join event_travel t on t.event_id = e.id
  where e.id = p_event and e.serve_time is not null and t.mins is not null $$;
create or replace function event_jumpoff_txt(p_event uuid) returns text language sql stable security definer set search_path = public as $$
  select to_char(event_jumpoff(p_event) at time zone 'Asia/Manila', 'FMHH12:MI AM') $$;
revoke all on function event_jumpoff(uuid), event_jumpoff_txt(uuid) from public, anon;
grant execute on function event_jumpoff(uuid), event_jumpoff_txt(uuid) to authenticated;

-- The day's timeline for an event: drive (Google Maps, else the app's estimate), jump-off, and when the food must be ready.
-- Pick-ups: food ready 15 minutes before the pick-up time, no jump-off.
create or replace function event_plan(p_event uuid, out mins int, out src text, out jump timestamptz, out ready timestamptz, out goes_out boolean)
language plpgsql stable security definer set search_path = public as $$
declare e events; serve timestamptz; setup int; loadm int; kit jsonb; km numeric;
begin
  select * into e from events where id = p_event;
  if e.id is null or e.serve_time is null then return; end if;
  serve := (e.event_date + e.serve_time) at time zone 'Asia/Manila';
  goes_out := e.kind = 'buffet' or coalesce(e.sheet->>'fulfil', '') = 'Delivery';
  if not goes_out then ready := serve - interval '15 minutes'; return; end if;
  setup := coalesce((select nullif(value, '')::int from app_config where key = 'setup_mins'), 30);
  loadm := coalesce((select nullif(value, '')::int from app_config where key = 'load_mins'), 15);
  select t.mins into mins from event_travel t where t.event_id = e.id and t.mins is not null and t.source = 'google';
  if mins is not null then src := 'Google Maps';
  elsif e.venue_lat is not null then
    begin
      select x into kit from jsonb_array_elements(coalesce((select nullif(value, '')::jsonb from app_config where key = 'kitchens'), '[]')) x
      order by (x->>'id' = e.kitchen) desc nulls last limit 1;
    exception when others then kit := null; end;
    if kit is not null and kit->>'lat' is not null then
      km := 2 * 6371 * asin(sqrt(power(sin(radians(e.venue_lat - (kit->>'lat')::numeric) / 2), 2)
            + cos(radians((kit->>'lat')::numeric)) * cos(radians(e.venue_lat)) * power(sin(radians(e.venue_lng - (kit->>'lng')::numeric) / 2), 2)));
      if km <= 150 then mins := ceil((km * 1.4 / 28 * 60 + 5) / 5) * 5; src := 'app estimate'; end if;
    end if;
  end if;
  if mins is null then mins := 30; src := 'about 30 min, location not pinned'; end if;
  jump := serve - make_interval(mins => setup + mins);
  ready := jump - make_interval(mins => loadm);
end $$;
revoke all on function event_plan(uuid) from public, anon;
grant execute on function event_plan(uuid) to authenticated;

-- Events whose drive time is due for a Google Maps check (read by the every-minute job, 3 at a time)
create or replace function routes_due() returns setof uuid language sql stable security definer set search_path = public as $$
  select e.id from events e left join event_travel t on t.event_id = e.id
  where e.status in ('for_client_approval', 'confirmed', 'in_prep') and e.serve_time is not null
    and e.venue_lat is not null and e.venue_lng is not null
    and (e.kind = 'buffet' or coalesce(e.sheet->>'fulfil', '') = 'Delivery')
    and e.event_date between (now() at time zone 'Asia/Manila')::date and (now() at time zone 'Asia/Manila')::date + 2
    and ((e.event_date + e.serve_time) at time zone 'Asia/Manila') > now()
    and (t.tried_at is null or t.tried_at < now() - interval '20 minutes')
    and (t.event_id is null or t.source <> 'google' or t.mins is null
         or t.computed_at < now() - interval '6 hours'
         or (coalesce(event_jumpoff(e.id), now() + interval '1 day') < now() + interval '3 hours' and t.computed_at < now() - interval '20 minutes'))
  order by e.event_date, e.serve_time limit 3 $$;
revoke all on function routes_due() from public, anon, authenticated;
grant execute on function routes_due() to service_role;

create or replace function upcoming_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; r record; k uuid; owner uuid; n int := 0; pl record; nowm timestamptz := now();
        tday date := (now() at time zone 'Asia/Manila')::date; starts timestamptz; due timestamptz;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;

  -- 1) Catering: tomorrow's events (and today's, if confirmed too late for yesterday's reminder)
  for e in
    select ev.*, coalesce(c.name, ev.title, 'Event') as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.status in ('confirmed', 'in_prep') and ev.dayb4_poked_at is null and ev.event_date between tday and tday + 1
  loop
    starts := (e.event_date + coalesce(e.serve_time, time '08:00')) at time zone 'Asia/Manila';
    due := ((e.event_date - 1) + time '09:00') at time zone 'Asia/Manila';
    continue when nowm < due or nowm >= starts;
    pl := event_plan(e.id);
    insert into pokes(from_user, body, to_label, push_pending, event_id)
    values (owner, left(case when e.event_date = tday then 'Today: ' else 'Tomorrow: ' end || e.client_name
        || coalesce(' · ' || nullif(btrim(e.event_type), ''), '') || coalesce(' · ' || e.pax || ' guests', '')
        || coalesce(' · ' || nullif(btrim(e.venue), ''), '') || ' (' || e.ref || '). '
        || coalesce('Food cooked, plated and ready by ' || to_char(pl.ready at time zone 'Asia/Manila', 'FMHH12:MI AM'), '')
        || case when pl.goes_out then coalesce(' · jump-off ' || to_char(pl.jump at time zone 'Asia/Manila', 'FMHH12:MI AM')
             || ' (' || pl.mins || ' min drive, ' || pl.src || ')', '') else ' · client pick-up' end
        || coalesce(' · serve ' || to_char(e.serve_time, 'FMHH12:MI AM'), '') || '. Check your tasks and the menu in the app.', 500), 'Whole team', true, e.id)
    returning id into k;
    insert into poke_to(poke_id, user_id) select k, p.id from profiles p where p.active on conflict do nothing;
    update events set dayb4_poked_at = nowm where id = e.id; n := n + 1;
  end loop;

  -- 2) Restaurant: reservations 3 hours before the time in
  for r in
    select * from reservations
    where status in ('tentative', 'confirmed') and remind_poked_at is null and res_date between tday and tday + 1
  loop
    starts := (r.res_date + coalesce(r.time_in, time '12:00')) at time zone 'Asia/Manila';
    due := case when r.time_in is null then (r.res_date + time '09:00') at time zone 'Asia/Manila' else starts - interval '3 hours' end;
    continue when nowm < due or nowm >= starts + interval '30 minutes';
    insert into pokes(from_user, body, to_label, push_pending)
    values (owner, left('Reservation ' || case when r.time_in is null then 'today' else 'at ' || to_char(r.time_in, 'FMHH12:MI AM') end
        || ': ' || r.guest || coalesce(' · ' || r.pax || ' pax', '') || ' · ' || r.area || coalesce(' (table ' || nullif(btrim(r.table_no), '') || ')', '')
        || coalesce(' · ' || nullif(btrim(r.occasion), ''), '')
        || case when r.status = 'tentative' then ' · not yet confirmed' else '' end
        || case when nullif(btrim(r.preorder), '') is not null then ' · has a pre-order' else '' end
        || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY: ' || r.allergy else '' end
        || ' (' || r.ref || '). Prepare the table.', 500), 'Restaurant team', true)
    returning id into k;
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active
      and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'restaurant')
           or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'waiter'))
    on conflict do nothing;
    update reservations set remind_poked_at = nowm where id = r.id; n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function upcoming_reminders() from public, anon, authenticated;
