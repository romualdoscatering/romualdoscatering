-- SQL 81 · Only important changes send a poke.
--   Pokes:  a booking is confirmed or cancelled · date or time · guests · venue · order type or client · allergies
--           · menu or ingredient changes within 3 days of the event
--   Silent (still in the event's Edit history): drafts and "for client approval" saves, contact person, motif, table setup,
--           equipment, prepared by, notes, kitchen, coordinator, menu changes more than 3 days ahead, and anything after the event.
--   No double poke: if the whole team already got "Added today / tomorrow", the event team doesn't also get "New booking".
--   Daily summary lines read better when there is no time yet ("ANFLOCOR · 300 pax · time to follow").
-- Safe to run more than once.

create or replace function digest_line(e events) returns text language sql stable security definer set search_path = public as $$
  select coalesce(to_char(e.serve_time, 'FMHH12:MI AM') || ' ', '')
    || coalesce((select nullif(btrim(c.name), '') from clients c where c.id = e.client_id), e.title, 'Client')
    || case e.kind when 'trays' then ' · trays, ' || lower(coalesce(nullif(e.sheet->>'fulfil', ''), 'pick-up'))
                   when 'packs' then ' · packs, ' || lower(coalesce(nullif(e.sheet->>'fulfil', ''), 'pick-up'))
                   when 'tasting' then ' · tasting'
                   else coalesce(' · ' || e.pax || ' pax', '') end
    || coalesce(' · ' || nullif(split_part(btrim(e.venue), ',', 1), ''), '')
    || case when e.serve_time is null then ' · time to follow' else '' end
    || case when nullif(btrim(e.sheet->>'allergy'), '') is not null then ' · ALLERGY' else '' end
$$;

create or replace function event_alert_mark() returns trigger language plpgsql as $$
declare parts text[] := '{}';
begin
  if tg_op = 'INSERT' then
    -- a new booking only counts once it is confirmed; drafts and inquiries stay quiet
    if new.status in ('confirmed', 'in_prep') then
      new.alert_new := true; new.alert_since := now(); new.alert_last := now();
      new.alert_by := array_remove(array[auth.uid()], null); new.alert_parts := '{}';
    end if;
    return new;
  end if;
  if old.status in ('done', 'closed') and new.status in ('done', 'closed') then return new; end if;   -- after the event
  if new.status is distinct from old.status and new.status in ('confirmed', 'cancelled') and old.status not in ('confirmed', 'in_prep', 'done') then
    parts := array_append(parts, 'status'::text);
  end if;
  if new.status in ('confirmed', 'in_prep') then   -- details only matter once the booking is confirmed
    if new.event_date is distinct from old.event_date or new.serve_time is distinct from old.serve_time then parts := array_append(parts, 'date/time'::text); end if;
    if new.pax is distinct from old.pax then parts := array_append(parts, 'guests'::text); end if;
    if new.venue is distinct from old.venue or new.venue_place is distinct from old.venue_place then parts := array_append(parts, 'venue'::text); end if;
    if new.client_id is distinct from old.client_id or new.kind is distinct from old.kind then parts := array_append(parts, 'client/order type'::text); end if;
    if coalesce(new.sheet->>'allergy', '') is distinct from coalesce(old.sheet->>'allergy', '') then parts := array_append(parts, 'allergies'::text); end if;
  end if;
  if new.status = 'cancelled' and old.status in ('confirmed', 'in_prep') then parts := array_append(parts, 'status'::text); end if;
  if cardinality(parts) = 0 then return new; end if;
  new.alert_parts := array(select distinct x from unnest(old.alert_parts || parts) x);
  new.alert_since := coalesce(old.alert_since, now()); new.alert_last := now();
  if auth.uid() is not null and not (auth.uid() = any(old.alert_by)) then new.alert_by := old.alert_by || auth.uid(); end if;
  return new;
end $$;

-- Menu and off-menu ingredients: only for a confirmed booking within 3 days
create or replace function event_alert_child() returns trigger language plpgsql security definer set search_path = public as $$
declare eid uuid := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
        part text := case when tg_table_name = 'event_menu' then 'menu' else 'ingredients' end;
begin
  update events set alert_parts = array(select distinct x from unnest(alert_parts || part) x),
                    alert_since = coalesce(alert_since, now()), alert_last = now(),
                    alert_by = case when auth.uid() is null or auth.uid() = any(alert_by) then alert_by else alert_by || auth.uid() end
  where id = eid and status in ('confirmed', 'in_prep')
    and event_date <= (now() at time zone 'Asia/Manila')::date + 3;
  return null;
end $$;

create or replace function event_change_alerts() returns int language plpgsql security definer set search_path = public as $$
declare e record; who text; msg text; sender uuid; k uuid; team uuid[]; n int := 0; by_names text; parts text; rest text[];
  fmt_t constant text := 'FMHH12:MI AM';
begin
  team := event_alert_team();
  for e in select * from events where alert_since is not null and alert_last < now() - interval '10 minutes' order by alert_since for update skip locked loop
    -- the whole team already got "Added today / tomorrow" for this booking: drop the new / confirmed part
    rest := case when e.confirmed_poked_at is not null and e.confirmed_poked_at >= e.alert_since - interval '1 minute'
                 then array_remove(e.alert_parts, 'status') else e.alert_parts end;
    if e.event_date >= (now() at time zone 'Asia/Manila')::date
       and ((e.alert_new and not (e.confirmed_poked_at is not null and e.confirmed_poked_at >= e.alert_since - interval '1 minute')) or cardinality(rest) > 0) then
      select coalesce(nullif(btrim(c.name), ''), e.title) into who from clients c where c.id = e.client_id;
      who := coalesce(who, e.title, 'Client');
      select string_agg(coalesce(nullif(btrim(p.nickname), ''), split_part(p.full_name, ' ', 1)), ', ') into by_names
        from profiles p where p.id = any(e.alert_by);
      parts := (select string_agg(case x when 'guests' then 'guests now ' || coalesce(e.pax::text, '?')
                                         when 'venue' then 'venue now ' || coalesce(nullif(btrim(e.venue), ''), 'blank')
                                         else x end, ', ' order by x)
                from unnest(array_remove(rest, 'status')) x);
      if e.alert_new or ('status' = any(rest) and e.status in ('confirmed', 'in_prep')) then
        msg := 'Confirmed: ' || who
          || case e.kind when 'trays' then ' · trays' when 'packs' then ' · packs' when 'tasting' then ' · tasting' else coalesce(' · ' || nullif(btrim(e.event_type), ''), '') end
          || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || coalesce(' · ' || e.pax || ' pax', '') || coalesce(' · ' || nullif(split_part(btrim(e.venue), ',', 1), ''), '')
          || ' (' || e.ref || ')';
      elsif e.status = 'cancelled' and 'status' = any(rest) then
        msg := 'Cancelled: ' || who || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || ' (' || e.ref || ')';
      else
        msg := 'Changed: ' || who || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || ' · ' || coalesce(parts, 'details') || ' (' || e.ref || ')';
      end if;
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
    update events set alert_since = null, alert_last = null, alert_new = false, alert_parts = '{}', alert_by = '{}' where id = e.id;
  end loop;
  return n;
end $$;
revoke all on function event_change_alerts() from public, anon, authenticated;

-- Clear anything minor already waiting to be sent
update events set alert_since = null, alert_last = null, alert_new = false, alert_parts = '{}', alert_by = '{}'
where alert_since is not null and not alert_new
  and not (alert_parts && array['date/time', 'guests', 'venue', 'client/order type', 'allergies', 'status']);
select 'ok' as result;
