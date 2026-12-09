-- SQL 80 · Fewer, shorter pokes.
--   1. Two daily digests to the whole team replace one poke per event:
--        7:00 AM "Today: …"  and  6:00 PM "Tomorrow: …"  (events, trays/packs, tastings and restaurant reservations, one line each)
--   2. "Confirmed" no longer pokes the whole team for every booking. It only does when the booking is for a day whose
--      digest already went out (a same-day or next-day booking confirmed late). The event team still hears about every
--      confirmation through the change alerts (SQL 77).
--   3. The "Event in 3 hours" poke to everyone is gone (the morning digest covers it). The food-ready poke to the kitchen stays.
--   4. Marking an event done (or in preparation) no longer sends an "Updated" alert.
--   5. The owner no longer gets the kitchen food-ready pokes or restaurant reservation pokes meant for those teams.
-- Safe to run more than once.

create table if not exists poke_digests (day date not null, kind text not null check (kind in ('today', 'tomorrow')), sent_at timestamptz not null default now(), primary key (day, kind));
alter table poke_digests enable row level security;

-- One line per booking, short
create or replace function digest_line(e events) returns text language sql stable security definer set search_path = public as $$
  select coalesce(to_char(e.serve_time, 'FMHH12:MI AM'), 'No time') || ' '
    || coalesce((select nullif(btrim(c.name), '') from clients c where c.id = e.client_id), e.title, 'Client')
    || case e.kind when 'trays' then ' · trays, ' || lower(coalesce(nullif(e.sheet->>'fulfil', ''), 'pick-up'))
                   when 'packs' then ' · packs, ' || lower(coalesce(nullif(e.sheet->>'fulfil', ''), 'pick-up'))
                   when 'tasting' then ' · tasting'
                   else coalesce(' · ' || e.pax || ' pax', '') end
    || coalesce(' · ' || nullif(split_part(btrim(e.venue), ',', 1), ''), '')
    || case when nullif(btrim(e.sheet->>'allergy'), '') is not null then ' · ALLERGY' else '' end
$$;

create or replace function daily_digest(p_which text) returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date + case when p_which = 'tomorrow' then 1 else 0 end;
        owner uuid; k uuid; lines text; res text; nev int; nres int; msg text;
begin
  if exists (select 1 from poke_digests where day = d and kind = p_which) then return 0; end if;
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  select count(*), string_agg(digest_line(e), E'\n' order by e.serve_time nulls last, e.ref) into nev, lines
    from events e where e.event_date = d and e.status in ('confirmed', 'in_prep');
  select count(*), string_agg(coalesce(to_char(r.time_in, 'FMHH12:MI AM'), 'No time') || ' ' || r.guest || coalesce(' · ' || r.pax || ' pax', '')
                               || case when r.status = 'tentative' then ' · not confirmed' else '' end
                               || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY' else '' end, E'\n' order by r.time_in nulls last)
    into nres, res
    from reservations r where r.res_date = d and r.status in ('tentative', 'confirmed');
  insert into poke_digests(day, kind) values (d, p_which) on conflict do nothing;
  if nev = 0 and nres = 0 then return 0; end if;
  msg := case when p_which = 'today' then 'Today' else 'Tomorrow' end || ', ' || to_char(d, 'Dy Mon FMDD') || ': '
      || case when nev > 0 then nev || ' booking' || case when nev = 1 then '' else 's' end else 'no catering' end
      || case when nres > 0 then ', ' || nres || ' reservation' || case when nres = 1 then '' else 's' end else '' end
      || coalesce(E'\n' || lines, '') || coalesce(E'\nResto: ' || replace(res, E'\n', E'\nResto: '), '');
  insert into pokes(from_user, body, to_label, push_pending) values (owner, left(msg, 1500), 'Whole team', true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, p.id from profiles p where p.active on conflict do nothing;
  return 1;
end $$;
revoke all on function daily_digest(text), digest_line(events) from public, anon, authenticated;

-- Confirmed: whole team only when that day's digest has already gone out
create or replace function booking_confirmed_poke() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender uuid; k uuid; who text; msg text; tday date := (now() at time zone 'Asia/Manila')::date;
begin
  if new.status <> 'confirmed' or new.confirmed_poked_at is not null or new.event_date < tday then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'confirmed' then return new; end if;
  if not exists (select 1 from poke_digests g where g.day = new.event_date
                   and g.kind = case when new.event_date = tday then 'today' else 'tomorrow' end) then
    return new;   -- the digest for that day will list it
  end if;
  sender := coalesce(auth.uid(), new.updated_by, new.coordinator, new.created_by,
                     (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;
  msg := 'Added ' || case when new.event_date = tday then 'today' else 'tomorrow' end || ': ' || digest_line(new) || ' (' || new.ref || ')';
  insert into pokes(from_user, body, to_label, push_pending, event_id)
  values (sender, left(msg, 500), 'Whole team', true, new.id) returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> sender
  on conflict do nothing;
  update events set confirmed_poked_at = now() where id = new.id;
  return new;
end $$;

-- Change alerts: confirmations reach the event team; done / in preparation / closed don't send anything
create or replace function event_alert_mark() returns trigger language plpgsql as $$
declare parts text[] := '{}';
begin
  if tg_op = 'INSERT' then
    new.alert_new := true; new.alert_since := now(); new.alert_last := now();
    new.alert_by := array_remove(array[auth.uid()], null); new.alert_parts := '{}';
    return new;
  end if;
  if new.event_date is distinct from old.event_date or new.serve_time is distinct from old.serve_time then parts := array_append(parts, 'date/time'::text); end if;
  if new.pax is distinct from old.pax then parts := array_append(parts, 'guests'::text); end if;
  if new.venue is distinct from old.venue or new.venue_place is distinct from old.venue_place then parts := array_append(parts, 'venue'::text); end if;
  if new.status is distinct from old.status and new.status not in ('done', 'in_prep', 'closed') then parts := array_append(parts, 'status'::text); end if;
  if new.client_id is distinct from old.client_id or new.title is distinct from old.title or new.event_type is distinct from old.event_type
     or new.kind is distinct from old.kind then parts := array_append(parts, 'client/event type'::text); end if;
  if new.sheet is distinct from old.sheet then parts := array_append(parts, 'event details'::text); end if;
  if new.kitchen is distinct from old.kitchen then parts := array_append(parts, 'kitchen'::text); end if;
  if new.coordinator is distinct from old.coordinator then parts := array_append(parts, 'coordinator'::text); end if;
  if cardinality(parts) = 0 then return new; end if;
  new.alert_parts := array(select distinct x from unnest(old.alert_parts || parts) x);
  new.alert_since := coalesce(old.alert_since, now()); new.alert_last := now();
  if auth.uid() is not null and not (auth.uid() = any(old.alert_by)) then new.alert_by := old.alert_by || auth.uid(); end if;
  return new;
end $$;

-- Event reminders: no more "Event in 3 hours" to everyone; food-ready to the kitchen only; reservations to the restaurant team only
create or replace function upcoming_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; r record; k uuid; owner uuid; n int := 0; pl record; nowm timestamptz := now();
        tday date := (now() at time zone 'Asia/Manila')::date; serve timestamptz;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;

  for e in
    select ev.*, coalesce(c.name, ev.title, 'Event') as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.status in ('confirmed', 'in_prep') and ev.serve_time is not null and ev.event_date between tday and tday + 1
      and ev.kitchen_poked_at is null
  loop
    serve := (e.event_date + e.serve_time) at time zone 'Asia/Manila';
    pl := event_plan(e.id);
    if pl.ready is not null and nowm >= pl.ready - interval '1 hour' and nowm < coalesce(pl.jump, serve) then
      insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
      values (owner, left('Food ready ' || to_char(pl.ready at time zone 'Asia/Manila', 'FMHH12:MI AM') || ': ' || e.client_name
          || case when pl.goes_out then ' · leave ' || to_char(pl.jump at time zone 'Asia/Manila', 'FMHH12:MI AM')
                  else ' · pick-up ' || to_char(e.serve_time, 'FMHH12:MI AM') end, 300), 'Kitchen', true, e.id, true)
      returning id into k;
      insert into poke_to(poke_id, user_id)
      select k, p.id from profiles p where p.active and not p.is_admin
        and exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role in ('chef', 'head_chef', 'rnd_chef', 'utility'))
      on conflict do nothing;
      if not exists (select 1 from poke_to where poke_id = k) then insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing; end if;
      update events set kitchen_poked_at = nowm, event_poked_at = coalesce(event_poked_at, nowm) where id = e.id; n := n + 1;
    end if;
  end loop;

  for r in
    select * from reservations
    where status in ('tentative', 'confirmed') and remind_poked_at is null and res_date between tday and tday + 1
  loop
    serve := (r.res_date + coalesce(r.time_in, time '12:00')) at time zone 'Asia/Manila';
    continue when nowm < case when r.time_in is null then (r.res_date + time '09:00') at time zone 'Asia/Manila' else serve - interval '2 hours' end
               or nowm >= serve + interval '30 minutes';
    insert into pokes(from_user, body, to_label, push_pending)
    values (owner, left('Reservation ' || coalesce(to_char(r.time_in, 'FMHH12:MI AM'), 'today') || ': ' || r.guest
        || coalesce(' · ' || r.pax || ' pax', '') || ' · ' || r.area
        || case when r.status = 'tentative' then ' · not confirmed' else '' end
        || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY: ' || r.allergy else '' end, 300), 'Restaurant team', true)
    returning id into k;
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active and not p.is_admin
      and (exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'restaurant')
           or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'waiter'))
    on conflict do nothing;
    if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
    update reservations set remind_poked_at = nowm where id = r.id; n := n + 1;
  end loop;
  return n;
end $$;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'digest-today') then perform cron.unschedule('digest-today'); end if;
  if exists (select 1 from cron.job where jobname = 'digest-tomorrow') then perform cron.unschedule('digest-tomorrow'); end if;
end $$;
select cron.schedule('digest-today', '0 23 * * *', $job$ select public.daily_digest('today') $job$);        -- 23:00 UTC = 7 AM Manila
select cron.schedule('digest-tomorrow', '0 10 * * *', $job$ select public.daily_digest('tomorrow') $job$);  -- 10:00 UTC = 6 PM Manila
select jobname, schedule, active from cron.job where jobname like 'digest-%' order by 1;
