-- SQL 86 (Dec 12, 2026): three reminders the team asked for, and fewer "Changed:" pokes.
--  1. 9:30 PM: storekeepers get one poke if tonight's kitchen count (sold portions) isn't in yet. Not on Tuesdays (closed).
--  2. 3:00 PM: the event team gets one list of tomorrow's bookings that are still missing something
--     (not confirmed, no menu, no serving time, no guest count). Nothing is sent when everything is complete.
--  3. "Changed:" pokes go out right away only for events today or tomorrow. Changes to later events are collected
--     and sent as one list at 6:05 PM. "Confirmed:" and "Cancelled:" still go out right away for every date.
-- Safe to run more than once.

-- 1. Kitchen count reminder ------------------------------------------------------------------------------
create or replace function kitchen_count_reminder() returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date; who uuid[];
begin
  if extract(isodow from d) = 2 then return 0; end if;   -- closed on Tuesday
  if exists (select 1 from dish_day_counts where count_date = d and sold > 0) then return 0; end if;
  who := array(select distinct m.user_id from memberships m join profiles p on p.id = m.user_id
               where p.active and not p.is_admin and m.ws = 'restaurant' and m.role in ('storekeeper', 'head_chef'));
  if coalesce(array_length(who, 1), 0) = 0 then who := array(select kitchen_leads('restaurant')); end if;
  if coalesce(array_length(who, 1), 0) = 0 then return 0; end if;
  perform borrow_poke(who, 'Kitchen count not in yet: ' || to_char(d, 'Dy Mon DD')
    || ' · before you leave, enter what was sold and pulled out in Kitchen stocks so tomorrow starts from the right numbers.', 'Storekeepers', null);
  return 1;
end $$;
revoke all on function kitchen_count_reminder() from public, anon, authenticated;

-- 2. Day-before event check -----------------------------------------------------------------------------
create or replace function event_day_before_check() returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date + 1; lines text; n int; owner uuid; k uuid;
begin
  select count(*), string_agg(line, E'\n' order by st nulls last, ref) into n, lines from (
    select e.serve_time st, e.ref,
      coalesce(nullif(btrim(c.name), ''), e.title, 'Client') || coalesce(' ' || to_char(e.serve_time, 'FMHH12:MI AM'), '') || ' (' || e.ref || '): '
      || array_to_string(array_remove(array[
           case when e.status in ('inquiry', 'draft', 'for_client_approval') then 'not confirmed yet' end,
           case when not exists (select 1 from event_menu m where m.event_id = e.id) then 'no menu' end,
           case when e.serve_time is null then 'no serving time' end,
           case when coalesce(e.pax, 0) = 0 and e.kind not in ('trays', 'packs') then 'no guest count' end], null), ', ') as line
    from events e left join clients c on c.id = e.client_id
    where e.event_date = d and e.status not in ('cancelled', 'closed', 'done')
      and (e.status in ('inquiry', 'draft', 'for_client_approval') or e.serve_time is null
           or (coalesce(e.pax, 0) = 0 and e.kind not in ('trays', 'packs'))
           or not exists (select 1 from event_menu m where m.event_id = e.id))) x;
  if coalesce(n, 0) = 0 then return 0; end if;
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  insert into pokes(from_user, body, to_label, push_pending, auto)
  values (owner, left('Check before tomorrow, ' || to_char(d, 'Dy Mon FMDD') || ': ' || n || ' booking' || case when n = 1 then '' else 's' end
                      || ' still missing something' || E'\n' || lines, 1500), 'Event team', true, true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; return 0; end if;
  return 1;
end $$;
revoke all on function event_day_before_check() from public, anon, authenticated;

-- 3. Changes to later events: collected, sent once in the evening -------------------------------------------
create table if not exists event_change_queue (
  id bigserial primary key,
  event_id uuid not null references events(id) on delete cascade,
  line text not null,
  by_users uuid[] not null default '{}',
  at timestamptz not null default now());
alter table event_change_queue enable row level security;   -- only the server reads and writes it

create or replace function event_change_alerts() returns integer language plpgsql security definer set search_path = public as $function$
declare e record; who text; msg text; sender uuid; k uuid; team uuid[]; n int := 0; by_names text; parts text; rest text[];
  fmt_t constant text := 'FMHH12:MI AM'; d0 date := (now() at time zone 'Asia/Manila')::date;
begin
  team := event_alert_team();
  for e in select * from events where alert_since is not null and alert_last < now() - interval '10 minutes' order by alert_since for update skip locked loop
    -- the whole team already got "Added today / tomorrow" for this booking: drop the new / confirmed part
    rest := case when e.confirmed_poked_at is not null and e.confirmed_poked_at >= e.alert_since - interval '1 minute'
                 then array_remove(e.alert_parts, 'status') else e.alert_parts end;
    if e.event_date >= d0
       and ((e.alert_new and not (e.confirmed_poked_at is not null and e.confirmed_poked_at >= e.alert_since - interval '1 minute')) or cardinality(rest) > 0) then
      select coalesce(nullif(btrim(c.name), ''), e.title) into who from clients c where c.id = e.client_id;
      who := coalesce(who, e.title, 'Client');
      select string_agg(coalesce(nullif(btrim(p.nickname), ''), split_part(p.full_name, ' ', 1)), ', ') into by_names
        from profiles p where p.id = any(e.alert_by);
      parts := (select string_agg(case x when 'guests' then 'guests now ' || coalesce(e.pax::text, '?')
                                         when 'venue' then 'venue now ' || coalesce(nullif(btrim(e.venue), ''), 'blank')
                                         else x end, ', ' order by x)
                from unnest(array_remove(rest, 'status')) x);
      msg := null;
      if e.alert_new or ('status' = any(rest) and e.status in ('confirmed', 'in_prep')) then
        msg := 'Confirmed: ' || who
          || case e.kind when 'trays' then ' · trays' when 'packs' then ' · packs' when 'tasting' then ' · tasting' else coalesce(' · ' || nullif(btrim(e.event_type), ''), '') end
          || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || coalesce(' · ' || e.pax || ' pax', '') || coalesce(' · ' || nullif(split_part(btrim(e.venue), ',', 1), ''), '')
          || ' (' || e.ref || ')';
      elsif e.status = 'cancelled' and 'status' = any(rest) then
        msg := 'Cancelled: ' || who || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || ' (' || e.ref || ')';
      elsif e.event_date > d0 + 1 then
        -- a change to a later event: one line for the evening list instead of a poke now
        insert into event_change_queue(event_id, line, by_users)
        values (e.id, who || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || ' · ' || coalesce(parts, 'details') || ' (' || e.ref || ')'
                      || coalesce(' · by ' || by_names, ''), e.alert_by);
      else
        msg := 'Changed: ' || who || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || ' · ' || coalesce(parts, 'details') || ' (' || e.ref || ')';
      end if;
      if msg is not null then
        msg := msg || coalesce(' · by ' || by_names, '');
        sender := coalesce(e.alert_by[1], e.updated_by, e.created_by, (select id from profiles where is_admin and active order by created_at limit 1));
        if sender is not null then
          insert into pokes(from_user, body, to_label, push_pending, event_id)
          values (sender, left(msg, 500), 'Event team', true, e.id) returning id into k;
          insert into poke_to(poke_id, user_id)
          select k, u from unnest(team) u where not (u = any(e.alert_by)) on conflict do nothing;
          if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; else n := n + 1; end if;
        end if;
      end if;
    end if;
    update events set alert_since = null, alert_last = null, alert_new = false, alert_parts = '{}', alert_by = '{}' where id = e.id;
  end loop;
  return n;
end $function$;

create or replace function event_change_digest() returns int language plpgsql security definer set search_path = public as $$
declare owner uuid; k uuid; n int; lines text; d0 date := (now() at time zone 'Asia/Manila')::date;
begin
  -- one line per event (its latest change), only events still ahead and not cancelled
  select count(*), string_agg(q.line, E'\n' order by e.event_date, e.ref) into n, lines
  from (select distinct on (event_id) event_id, line from event_change_queue order by event_id, at desc) q
  join events e on e.id = q.event_id where e.event_date > d0 and e.status <> 'cancelled';
  delete from event_change_queue;
  if coalesce(n, 0) = 0 then return 0; end if;
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  insert into pokes(from_user, body, to_label, push_pending, auto)
  values (owner, left('Changes today to later bookings: ' || n || E'\n' || lines, 1500), 'Event team', true, true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; return 0; end if;
  return 1;
end $$;
revoke all on function event_change_digest() from public, anon, authenticated;

-- Schedules (times in UTC; Manila is UTC+8) ----------------------------------------------------------------
create extension if not exists pg_cron;
do $$ declare j text; begin
  foreach j in array array['kitchen-count-reminder', 'event-day-before-check', 'event-change-digest'] loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end $$;
select cron.schedule('kitchen-count-reminder', '30 13 * * *', $job$ select public.kitchen_count_reminder() $job$);   -- 9:30 PM
select cron.schedule('event-day-before-check', '0 7 * * *',  $job$ select public.event_day_before_check() $job$);   -- 3:00 PM
select cron.schedule('event-change-digest',    '5 10 * * *', $job$ select public.event_change_digest() $job$);      -- 6:05 PM
select jobname, schedule, active from cron.job where jobname in ('kitchen-count-reminder', 'event-day-before-check', 'event-change-digest') order by jobname;
