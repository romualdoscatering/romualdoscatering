-- SQL 57 · After-event check reminders.
-- About 2 hours after a confirmed catering event ends (pull-out time, else serving time + 4 hours) with no after-event
-- check filed, the on-call staff and the event's coordinator get a poke (on their phones within a minute).
-- If it is still missing the next morning at 9, a second poke also goes to the managers. Runs every 15 minutes.
-- Run AFTER SQL 47 (event checks) and SQL 54 (team pokes). Safe to run more than once.

alter table events add column if not exists check_poked_at timestamptz;
alter table events add column if not exists check_poked2_at timestamptz;

create or replace function after_check_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; k uuid; owner uuid; n int := 0; who text; ends timestamptz; nowm timestamptz := now();
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  for e in
    select ev.*, coalesce(c.name, ev.title) as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.kind = 'buffet' and ev.status in ('confirmed', 'in_prep', 'done')
      and ev.event_date between current_date - 3 and current_date
      and not exists (select 1 from event_checks x where x.event_id = ev.id)
      and (ev.check_poked_at is null or ev.check_poked2_at is null)
  loop
    ends := case
      when nullif(e.sheet->>'pull', '') ~ '^\d{1,2}:\d{2}' then (e.event_date + (e.sheet->>'pull')::time) at time zone 'Asia/Manila'
      when e.serve_time is not null then ((e.event_date + e.serve_time) at time zone 'Asia/Manila') + interval '4 hours'
      else ((e.event_date + time '18:00') at time zone 'Asia/Manila') end;
    if ends < ((e.event_date + coalesce(e.serve_time, time '00:00')) at time zone 'Asia/Manila') then ends := ends + interval '1 day'; end if;   -- pull-out after midnight
    who := e.client_name || coalesce(' · ' || nullif(btrim(e.event_type), ''), '') || ' (' || to_char(e.event_date, 'Dy, Mon FMDD') || ', ' || e.ref || ')';
    -- first reminder: 2 hours after the event ends
    if e.check_poked_at is null and nowm >= ends + interval '2 hours' then
      insert into pokes(from_user, body, to_label, push_pending, event_id)
      values (owner, left('After-event check needed: ' || who || '. Open After-event checks in the app and fill it in (guests served, leftovers, equipment, client mood).', 500), 'On-call', true, e.id)
      returning id into k;
      insert into poke_to(poke_id, user_id)
      select k, p.id from profiles p where p.active and p.id <> owner and (p.id = e.coordinator
        or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'on_call'))
      on conflict do nothing;
      if not exists (select 1 from poke_to where poke_id = k) then
        insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;   -- nobody on call: the owner gets it
      end if;
      update events set check_poked_at = nowm where id = e.id; n := n + 1;
    -- second reminder: still missing at 9 AM the next day → also the managers
    elsif e.check_poked_at is not null and e.check_poked2_at is null
      and nowm >= ((e.event_date + 1 + time '09:00') at time zone 'Asia/Manila') and nowm >= ends + interval '6 hours'
      and nowm >= e.check_poked_at + interval '3 hours' then
      insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
      values (owner, left('Still no after-event check: ' || who || '. Please file it today.', 500), 'On-call + managers', true, e.id, true)
      returning id into k;
      insert into poke_to(poke_id, user_id)
      select k, p.id from profiles p where p.active and p.id <> owner and (p.id = e.coordinator
        or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role in ('on_call', 'manager')))
      on conflict do nothing;
      insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;
      update events set check_poked2_at = nowm where id = e.id; n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke all on function after_check_reminders() from public, anon, authenticated;

-- events that already ended before today don't get a burst of old reminders
update events set check_poked_at = coalesce(check_poked_at, now()), check_poked2_at = coalesce(check_poked2_at, now())
where event_date < current_date - 1;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'after-check-reminders') then perform cron.unschedule('after-check-reminders'); end if;
end $$;
select cron.schedule('after-check-reminders', '*/15 * * * *', $job$ select public.after_check_reminders() $job$);

select jobname, schedule, active from cron.job where jobname = 'after-check-reminders';
