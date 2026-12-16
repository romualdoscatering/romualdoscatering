-- SQL 92 · Inquiries keep their own status, gentle reminders for unanswered ones, no duplicate sends.
-- 1) An inquiry turns Won by itself when its event is Confirmed (or later), and Lost when its event is Cancelled.
--    Fixes the ones already done.
-- 2) Inquiries still "New" (nobody has replied yet) after 6 hours: at most two short reminder pokes a day, at 9 AM and 3 PM,
--    to the event team, listing all of them in one poke. Nothing is sent when there are none. If one has waited more than
--    2 days, the managers get that poke too (marked urgent). No reply-time promise is made to customers.
-- 3) The same person sending the same request again within an hour keeps one copy (they get the first reference back).
-- Safe to run more than once.

-- 1) Status follows the event
create or replace function inquiry_follow_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.booking_id is null or (tg_op = 'UPDATE' and new.status is not distinct from old.status) then return new; end if;
  if new.status in ('confirmed', 'in_prep', 'done', 'closed') then
    update bookings set status = 'won' where id = new.booking_id and status in ('new', 'contacted', 'quoted', 'lost');
  elsif new.status = 'cancelled' then
    update bookings set status = 'lost' where id = new.booking_id and status in ('new', 'contacted', 'quoted', 'won');
  end if;
  return new;
end $$;
drop trigger if exists inquiry_follow_event on events;
create trigger inquiry_follow_event after insert or update of status on events
  for each row execute function inquiry_follow_event();

-- Fix the ones already there
update bookings b set status = 'won' from events e
 where e.booking_id = b.id and e.status in ('confirmed', 'in_prep', 'done', 'closed') and b.status in ('new', 'contacted', 'quoted');
update bookings b set status = 'lost' from events e
 where e.booking_id = b.id and e.status = 'cancelled' and b.status in ('new', 'contacted', 'quoted');
-- An inquiry whose event was already made counts as replied to
update bookings b set status = 'contacted' where b.status = 'new' and b.event_id is not null;

-- 2) Reminders for inquiries nobody has answered yet
create or replace function inquiry_waiting_reminder() returns int
language plpgsql security definer set search_path = public as $$
declare owner uuid; k uuid; n int; old int; names text; msg text;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  select count(*), count(*) filter (where received_at < now() - interval '2 days'),
         string_agg(coalesce(nullif(btrim(client_name), ''), 'No name') || coalesce(' (' || nullif(btrim(event_type), '') || ')', ''), ', ' order by received_at)
    into n, old, names
    from bookings where status = 'new' and received_at < now() - interval '6 hours'
                    and (event_date is null or event_date >= current_date);
  if n = 0 then return 0; end if;
  msg := case when n = 1 then '1 inquiry is still waiting for a first reply: ' else n || ' inquiries are still waiting for a first reply: ' end
      || names || '. Open Inquiries, reply to the customer, then set it to Contacted.';
  insert into pokes(from_user, body, to_label, push_pending, urgent)
  values (owner, left(msg, 500), case when old > 0 then 'Event team + managers' else 'Event team' end, true, old > 0) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(event_alert_team()) u where u <> owner on conflict do nothing;
  if old > 0 then
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active and p.id <> owner
      and exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'manager')
    on conflict do nothing;
    insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;
  end if;
  if not exists (select 1 from poke_to where poke_id = k) then insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing; end if;
  return n;
end $$;
revoke all on function inquiry_waiting_reminder() from public, anon, authenticated;

create extension if not exists pg_cron;
do $$ begin
  perform cron.unschedule('inquiry-waiting-reminder') where exists (select 1 from cron.job where jobname = 'inquiry-waiting-reminder');
end $$;
-- 9 AM and 3 PM Manila (01:00 and 07:00 UTC)
select cron.schedule('inquiry-waiting-reminder', '0 1,7 * * *', $job$ select public.inquiry_waiting_reminder() $job$);

-- 3) Same request sent twice: keep one copy
create or replace function submit_booking(p jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare r text; wref text := left(p ->> 'ref', 40); ph text := left(p #>> '{customer,phone}', 40);
        dt date := case when (p #>> '{event,date}') ~ '^\d{4}-\d{2}-\d{2}$' then (p #>> '{event,date}')::date end;
        kd text := left(p #>> '{plan,kind}', 20);
begin
  if length(p::text) > 20000 then raise exception 'Too large'; end if;
  if coalesce(p ->> 'website', '') <> '' then return 'ok'; end if;                       -- honeypot filled = bot
  if coalesce(btrim(p #>> '{customer,name}'), '') = '' or coalesce(btrim(ph), '') = '' then raise exception 'Name and mobile are required'; end if;
  if (select count(*) from bookings where received_at > now() - interval '1 hour' and source = 'website') >= 60 then raise exception 'Too many inquiries right now'; end if;
  if wref is not null then
    select ref into r from bookings where website_ref = wref and phone is not distinct from ph limit 1;
    if r is not null then return r; end if;                                               -- retried send
  end if;
  -- same mobile, same date, same kind of request within the hour = sent twice
  select ref into r from bookings
   where received_at > now() - interval '1 hour'
     and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(coalesce(ph, ''), '\D', '', 'g'), 10)
     and event_date is not distinct from dt and kind is not distinct from kd
     and coalesce(event_type, '') = coalesce(left(p #>> '{event,type}', 60), '')
   order by received_at limit 1;
  if r is not null then return r; end if;
  r := next_doc_no('BK');
  insert into bookings(ref, website_ref, kind, payload, client_name, phone, email, event_date, pax, event_type)
  values (r, wref, kd, p - 'website', left(p #>> '{customer,name}', 120), ph, left(p #>> '{customer,email}', 120), dt,
          case when (p #>> '{event,pax}') ~ '^\d{1,5}$' then (p #>> '{event,pax}')::int end,
          left(p #>> '{event,type}', 60));
  return r;
end $$;
revoke all on function submit_booking(jsonb) from public;
grant execute on function submit_booking(jsonb) to anon, authenticated;
