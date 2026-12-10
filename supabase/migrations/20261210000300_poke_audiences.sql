-- SQL 83 · Each automatic poke goes only to the people who act on it.
--   Catering bookings (7 AM today, 6 PM tomorrow, "Added today / tomorrow"):
--       the catering crew who prepare, cook, deliver or serve: event specialists, coordinators, managers, chefs,
--       drivers, waiters, on-call, utility, storekeeper, purchaser, and the owner. Not finance or HR, and not restaurant-only staff.
--   Restaurant reservations: restaurant staff get a short 7 AM list, only on days with reservations.
--   Unchanged and already targeted: food-ready (kitchen), reservation reminders (restaurant), kitchen count (stock team),
--   borrow check (kitchen leads), Z-reading (cashier, manager), alerts on bookings (event team), late and overtime
--   notices (the staff member only), time clock items (owner and finance), after-event check (coordinator / on-call).
-- Safe to run more than once.

create or replace function catering_crew() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct p.id), '{}') from profiles p
  where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering'
          and m.role in ('event_specialist', 'coordinator', 'manager', 'chef', 'head_chef', 'rnd_chef', 'driver', 'waiter', 'on_call', 'utility', 'storekeeper', 'purchaser')))
$$;
create or replace function restaurant_crew() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct p.id), '{}') from profiles p
  where p.active and not p.is_admin and exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'restaurant')
$$;
revoke all on function catering_crew(), restaurant_crew() from public, anon, authenticated;

create or replace function daily_digest(p_which text) returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date + case when p_which = 'tomorrow' then 1 else 0 end;
        owner uuid; k uuid; lines text; res text; nev int; nres int; msg text; crew uuid[] := catering_crew(); n int := 0;
begin
  if exists (select 1 from poke_digests where day = d and kind = p_which) then return 0; end if;
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  select count(*), string_agg(digest_line(e), E'\n' order by e.serve_time nulls last, e.ref) into nev, lines
    from events e where e.event_date = d and e.status in ('confirmed', 'in_prep');
  select count(*), string_agg(coalesce(to_char(r.time_in, 'FMHH12:MI AM') || ' ', '') || r.guest || coalesce(' · ' || r.pax || ' pax', '')
                               || case when r.time_in is null then ' · time to follow' else '' end
                               || case when r.status = 'tentative' then ' · not confirmed' else '' end
                               || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY' else '' end, E'\n' order by r.time_in nulls last)
    into nres, res
    from reservations r where r.res_date = d and r.status in ('tentative', 'confirmed');
  insert into poke_digests(day, kind) values (d, p_which) on conflict do nothing;

  -- Catering crew: the bookings
  if nev > 0 then
    msg := case when p_which = 'today' then 'Today' else 'Tomorrow' end || ', ' || to_char(d, 'Dy Mon FMDD') || ': '
        || nev || ' booking' || case when nev = 1 then '' else 's' end || E'\n' || lines;
    insert into pokes(from_user, body, to_label, push_pending, auto) values (owner, left(msg, 1500), 'Catering team', true, true) returning id into k;
    insert into poke_to(poke_id, user_id) select k, u from unnest(crew) u on conflict do nothing;
    n := n + 1;
  end if;
  -- Restaurant staff: today's reservations only
  if p_which = 'today' and nres > 0 then
    msg := 'Reservations today, ' || to_char(d, 'Dy Mon FMDD') || ': ' || nres || E'\n' || res;
    insert into pokes(from_user, body, to_label, push_pending, auto) values (owner, left(msg, 1500), 'Restaurant team', true, true) returning id into k;
    insert into poke_to(poke_id, user_id) select k, u from unnest(restaurant_crew()) u on conflict do nothing;
    if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; else n := n + 1; end if;
  end if;
  return n;
end $$;
revoke all on function daily_digest(text) from public, anon, authenticated;

create or replace function booking_confirmed_poke() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender uuid; k uuid; msg text; tday date := (now() at time zone 'Asia/Manila')::date;
begin
  if new.status <> 'confirmed' or new.confirmed_poked_at is not null or new.event_date < tday then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'confirmed' then return new; end if;
  if not exists (select 1 from poke_digests g where g.day = new.event_date
                   and g.kind = case when new.event_date = tday then 'today' else 'tomorrow' end) then
    return new;   -- the summary for that day will list it
  end if;
  sender := coalesce(auth.uid(), new.updated_by, new.coordinator, new.created_by,
                     (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;
  msg := 'Added ' || case when new.event_date = tday then 'today' else 'tomorrow' end || ': ' || digest_line(new) || ' (' || new.ref || ')';
  insert into pokes(from_user, body, to_label, push_pending, event_id, auto)
  values (sender, left(msg, 500), 'Catering team', true, new.id, true) returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, u from unnest(catering_crew()) u where u <> sender
  on conflict do nothing;
  update events set confirmed_poked_at = now() where id = new.id;
  return new;
end $$;

select array_length(catering_crew(), 1) as catering_crew, array_length(restaurant_crew(), 1) as restaurant_crew;
