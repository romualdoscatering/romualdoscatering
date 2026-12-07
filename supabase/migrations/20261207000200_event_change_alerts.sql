-- SQL 77 · Alerts to event specialists, catering managers and the owner:
--   * a new website inquiry: right away
--   * a new booking (event) or new details on an upcoming event: one poke per event after 10 quiet minutes,
--     so a burst of edits (details, then the menu, then ingredients) becomes a single message
-- The person who made the change doesn't get their own alert. Confirming a booking already pokes the whole team
-- (SQL 54), so a status change to Confirmed is not repeated here. Prices are never mentioned. Safe to run more than once.

alter table events add column if not exists alert_since timestamptz;     -- first unsent change
alter table events add column if not exists alert_last timestamptz;      -- latest unsent change
alter table events add column if not exists alert_new boolean not null default false;
alter table events add column if not exists alert_parts text[] not null default '{}';
alter table events add column if not exists alert_by uuid[] not null default '{}';

-- The "last changed by" stamp ignores these bookkeeping columns, so sending alerts and reminders
-- never looks like someone edited the event
create or replace function events_touch() returns trigger
language plpgsql as $$
declare skip constant text[] := array['updated_at', 'updated_by', 'alert_since', 'alert_last', 'alert_new', 'alert_parts', 'alert_by',
  'confirmed_poked_at', 'check_poked_at', 'check_poked2_at', 'dayb4_poked_at', 'event_poked_at', 'kitchen_poked_at'];
begin
  if (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
    new.updated_at := now();
    new.updated_by := coalesce(auth.uid(), new.updated_by);
  end if;
  return new;
end $$;

-- Who gets these alerts
create or replace function event_alert_team() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct p.id), '{}') from profiles p
  where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering'
                                            and m.role in ('event_specialist', 'manager')))
$$;

-- Note what changed on the event row (runs before the row is saved, so it never loops)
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
  if new.status is distinct from old.status and new.status <> 'confirmed' then parts := array_append(parts, 'status'::text); end if;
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
drop trigger if exists event_alert_mark on events;
create trigger event_alert_mark before insert or update on events for each row execute function event_alert_mark();

-- Menu and off-menu ingredient changes
create or replace function event_alert_child() returns trigger language plpgsql security definer set search_path = public as $$
declare eid uuid := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
        part text := case when tg_table_name = 'event_menu' then 'menu' else 'ingredients' end;
begin
  update events set alert_parts = array(select distinct x from unnest(alert_parts || part) x),
                    alert_since = coalesce(alert_since, now()), alert_last = now(),
                    alert_by = case when auth.uid() is null or auth.uid() = any(alert_by) then alert_by else alert_by || auth.uid() end
  where id = eid;
  return null;
end $$;
drop trigger if exists event_alert_child on event_menu;
create trigger event_alert_child after insert or update or delete on event_menu for each row execute function event_alert_child();
drop trigger if exists event_alert_child on event_extra_needs;
create trigger event_alert_child after insert or update or delete on event_extra_needs for each row execute function event_alert_child();

-- Every 2 minutes: send the alerts whose event has had 10 quiet minutes
create or replace function event_change_alerts() returns int language plpgsql security definer set search_path = public as $$
declare e record; who text; msg text; sender uuid; k uuid; team uuid[]; n int := 0; by_names text; parts text;
  fmt_t constant text := 'FMHH12:MI AM';
  st constant jsonb := '{"inquiry":"Inquiry","draft":"Draft","for_client_approval":"For client approval","confirmed":"Confirmed","in_prep":"In preparation","done":"Done","closed":"Closed","cancelled":"Cancelled"}';
begin
  team := event_alert_team();
  for e in select * from events where alert_since is not null and alert_last < now() - interval '10 minutes' order by alert_since for update skip locked loop
    -- past events and empty changes: just clear
    if e.event_date >= (now() at time zone 'Asia/Manila')::date and (e.alert_new or cardinality(e.alert_parts) > 0) then
      select coalesce(nullif(btrim(c.name), ''), e.title) into who from clients c where c.id = e.client_id;
      who := coalesce(who, e.title, 'Client');
      select string_agg(coalesce(nullif(btrim(p.nickname), ''), split_part(p.full_name, ' ', 1)), ', ') into by_names
        from profiles p where p.id = any(e.alert_by);
      parts := (select string_agg(case x when 'guests' then 'guests (now ' || coalesce(e.pax::text, '?') || ')'
                                         when 'status' then 'status (now ' || coalesce(st->>e.status::text, e.status::text) || ')'
                                         when 'venue' then 'venue (now ' || coalesce(nullif(btrim(e.venue), ''), 'blank') || ')'
                                         when 'date/time' then 'date/time' else x end, ', ' order by x)
                from unnest(e.alert_parts) x);
      if e.alert_new then
        msg := 'New booking: ' || who
          || case when e.kind = 'trays' then ' · food trays' when e.kind = 'packs' then ' · food packs' else coalesce(' · ' || nullif(btrim(e.event_type), ''), '') end
          || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || coalesce(' · ' || e.pax || ' pax', '') || coalesce(' · ' || nullif(btrim(e.venue), ''), '')
          || ' · ' || coalesce(st->>e.status::text, e.status::text) || ' (' || e.ref || ')';
      else
        msg := case when e.status = 'cancelled' and 'status' = any(e.alert_parts) then 'Cancelled: ' else 'Updated: ' end || who
          || ' · ' || to_char(e.event_date, 'Dy, Mon FMDD') || coalesce(' ' || to_char(e.serve_time, fmt_t), '')
          || ' (' || e.ref || ') · changed: ' || coalesce(parts, 'details');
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
revoke all on function event_change_alerts(), event_alert_team() from public, anon, authenticated;

-- New website inquiry: right away
create or replace function inquiry_alert() returns trigger language plpgsql security definer set search_path = public as $$
declare sender uuid; k uuid; msg text;
begin
  sender := coalesce(auth.uid(), (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;
  msg := 'New inquiry' || case when coalesce(new.source, '') ilike '%web%' or new.website_ref is not null then ' from the website' else '' end
    || ': ' || coalesce(nullif(btrim(new.client_name), ''), 'no name')
    || coalesce(' · ' || nullif(btrim(new.event_type), ''), '')
    || coalesce(' · ' || to_char(new.event_date, 'Dy, Mon FMDD'), '')
    || coalesce(' · ' || new.pax || ' pax', '')
    || coalesce(' (' || new.ref || ')', '') || ' · see Inquiries';
  insert into pokes(from_user, body, to_label, push_pending) values (sender, left(msg, 500), 'Event team', true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u where u <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000') on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  return new;
end $$;
drop trigger if exists inquiry_alert on bookings;
create trigger inquiry_alert after insert on bookings for each row execute function inquiry_alert();

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'event-change-alerts') then perform cron.unschedule('event-change-alerts'); end if;
end $$;
select cron.schedule('event-change-alerts', '*/2 * * * *', $job$ select public.event_change_alerts() $job$);
select jobname, schedule, active from cron.job where jobname = 'event-change-alerts';
