-- SQL 61 · Reminders before upcoming bookings, to the whole team (on their phones within a minute).
--  · Catering events (confirmed / in prep): the day before at 9 AM → everyone in the app.
--    Confirmed later than that? The reminder goes out at the next check (every 15 minutes), as long as the event hasn't started.
--  · Restaurant reservations (tentative / confirmed): 3 hours before the time in → the restaurant team and the owner.
--    No time in? At 9 AM that day. Booked less than 3 hours ahead? Right away.
-- Run AFTER SQL 54 (team pokes) and SQL 57. Safe to run more than once.

alter table events       add column if not exists dayb4_poked_at timestamptz;
alter table reservations add column if not exists remind_poked_at timestamptz;

create or replace function upcoming_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; r record; k uuid; owner uuid; n int := 0; nowm timestamptz := now();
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
    insert into pokes(from_user, body, to_label, push_pending, event_id)
    values (owner, left(case when e.event_date = tday then 'Today: ' else 'Tomorrow: ' end || e.client_name
        || coalesce(' · ' || nullif(btrim(e.event_type), ''), '')
        || coalesce(' · ' || e.pax || ' guests', '')
        || coalesce(' · serve ' || to_char(e.serve_time, 'FMHH12:MI AM'), '')
        || coalesce(' · ' || nullif(btrim(e.venue), ''), '')
        || ' (' || e.ref || '). Check your tasks, the menu and the send-off time in the app.', 500), 'Whole team', true, e.id)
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

-- Moving a booking to another date or time sends the reminder again for the new time
create or replace function reset_upcoming_reminder() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'events' then
    if new.event_date is distinct from old.event_date or new.serve_time is distinct from old.serve_time then new.dayb4_poked_at := null; end if;
  elsif new.res_date is distinct from old.res_date or new.time_in is distinct from old.time_in then new.remind_poked_at := null; end if;
  return new;
end $$;
drop trigger if exists events_reset_dayb4 on events;
create trigger events_reset_dayb4 before update of event_date, serve_time on events for each row execute function reset_upcoming_reminder();
drop trigger if exists reservations_reset_remind on reservations;
create trigger reservations_reset_remind before update of res_date, time_in on reservations for each row execute function reset_upcoming_reminder();

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'upcoming-reminders') then perform cron.unschedule('upcoming-reminders'); end if;
end $$;
select cron.schedule('upcoming-reminders', '*/15 * * * *', $job$ select public.upcoming_reminders() $job$);

select jobname, schedule, active from cron.job where jobname = 'upcoming-reminders';
