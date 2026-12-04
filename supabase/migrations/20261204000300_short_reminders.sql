-- SQL 63 · Shorter reminders, in two kinds:
--  · Event reminder → everyone, 3 hours before serving:      "Event 2:30 PM: Malipero · 100 pax (EV-2026-0038)"
--  · Food-ready reminder → kitchen + owner, 1 hour before the food must be ready:
--      "Food ready by 1:22 PM · leave the kitchen 1:42 PM: Malipero (EV-2026-0038)"   (pick-ups: "… for pick-up 2:30 PM")
--  · Reservations → restaurant team, 3 hours before:          "Reservation 6 PM: Cruz · 8 pax · Private room (RS-2026-0003)"
-- Each goes out once; moving the date or time sends it again. Late bookings get it right away. The full details are in the app.
-- Run AFTER SQL 62. Safe to run more than once.

alter table events add column if not exists event_poked_at timestamptz;
alter table events add column if not exists kitchen_poked_at timestamptz;
-- events already reminded today don't get a second event reminder
update events set event_poked_at = coalesce(event_poked_at, now())
where dayb4_poked_at is not null and event_date <= (now() at time zone 'Asia/Manila')::date;

create or replace function upcoming_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; r record; k uuid; owner uuid; n int := 0; pl record; nowm timestamptz := now();
        tday date := (now() at time zone 'Asia/Manila')::date; serve timestamptz; who text;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;

  for e in
    select ev.*, coalesce(c.name, ev.title, 'Event') as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.status in ('confirmed', 'in_prep') and ev.serve_time is not null and ev.event_date between tday and tday + 1
      and (ev.event_poked_at is null or ev.kitchen_poked_at is null)
  loop
    serve := (e.event_date + e.serve_time) at time zone 'Asia/Manila';
    who := e.client_name || ' (' || e.ref || ')';

    -- 1) Event reminder: everyone, 3 hours before serving
    if e.event_poked_at is null and nowm >= serve - interval '3 hours' and nowm < serve then
      insert into pokes(from_user, body, to_label, push_pending, event_id)
      values (owner, left('Event ' || to_char(e.serve_time, 'FMHH12:MI AM') || ': ' || e.client_name
          || coalesce(' · ' || e.pax || ' pax', '') || ' (' || e.ref || ')', 300), 'Whole team', true, e.id)
      returning id into k;
      insert into poke_to(poke_id, user_id) select k, p.id from profiles p where p.active on conflict do nothing;
      update events set event_poked_at = nowm where id = e.id; n := n + 1;
    end if;

    -- 2) Food-ready reminder: kitchen, 1 hour before the food must be ready
    if e.kitchen_poked_at is null then
      pl := event_plan(e.id);
      if pl.ready is not null and nowm >= pl.ready - interval '1 hour' and nowm < coalesce(pl.jump, serve) then
        insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
        values (owner, left('Food ready by ' || to_char(pl.ready at time zone 'Asia/Manila', 'FMHH12:MI AM')
            || case when pl.goes_out then ' · leave the kitchen ' || to_char(pl.jump at time zone 'Asia/Manila', 'FMHH12:MI AM')
                    else ' for pick-up ' || to_char(e.serve_time, 'FMHH12:MI AM') end
            || ': ' || who, 300), 'Kitchen', true, e.id, true)
        returning id into k;
        insert into poke_to(poke_id, user_id)
        select k, p.id from profiles p where p.active
          and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering'
                                      and m.role in ('chef', 'head_chef', 'rnd_chef', 'utility')))
        on conflict do nothing;
        update events set kitchen_poked_at = nowm where id = e.id; n := n + 1;
      end if;
    end if;
  end loop;

  -- 3) Restaurant reservations: 3 hours before the time in (no time in: 9 AM that day)
  for r in
    select * from reservations
    where status in ('tentative', 'confirmed') and remind_poked_at is null and res_date between tday and tday + 1
  loop
    serve := (r.res_date + coalesce(r.time_in, time '12:00')) at time zone 'Asia/Manila';
    continue when nowm < case when r.time_in is null then (r.res_date + time '09:00') at time zone 'Asia/Manila' else serve - interval '3 hours' end
               or nowm >= serve + interval '30 minutes';
    insert into pokes(from_user, body, to_label, push_pending)
    values (owner, left('Reservation ' || coalesce(to_char(r.time_in, 'FMHH12:MI AM'), 'today') || ': ' || r.guest
        || coalesce(' · ' || r.pax || ' pax', '') || ' · ' || r.area
        || case when r.status = 'tentative' then ' · not confirmed' else '' end
        || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY: ' || r.allergy else '' end
        || ' (' || r.ref || ')', 300), 'Restaurant team', true)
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

-- Moving a booking to another date or time sends its reminders again
create or replace function reset_upcoming_reminder() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'events' then
    if new.event_date is distinct from old.event_date or new.serve_time is distinct from old.serve_time then
      new.dayb4_poked_at := null; new.event_poked_at := null; new.kitchen_poked_at := null;
    end if;
  elsif new.res_date is distinct from old.res_date or new.time_in is distinct from old.time_in then new.remind_poked_at := null; end if;
  return new;
end $$;
