-- SQL 71: food trays and food packs no longer get the 30-minute set-up buffer.
-- Their jump-off is the delivery time minus the drive; packing/plating and loading come before that.
-- Buffets keep the set-up buffer. Safe to run again.

-- Jump-off (leave the kitchen) for an event, from the saved drive time; null when there's no drive time yet
create or replace function event_jumpoff(p_event uuid) returns timestamptz language sql stable security definer set search_path = public as $$
  select ((e.event_date + e.serve_time) at time zone 'Asia/Manila')
         - make_interval(mins => case when e.kind = 'buffet' then coalesce((select nullif(value, '')::int from app_config where key = 'setup_mins'), 30) else 0 end + t.mins)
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
  -- the set-up buffer is for buffets only; trays and packs are handed over as they arrive
  setup := case when e.kind = 'buffet' then coalesce((select nullif(value, '')::int from app_config where key = 'setup_mins'), 30) else 0 end;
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

