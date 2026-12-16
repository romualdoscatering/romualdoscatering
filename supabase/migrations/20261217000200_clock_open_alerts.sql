-- SQL 93 · Fewer missed punches on the time clock.
-- 1) Open break: past 30 min (lunch 75) the staff member gets a poke; past 45 min (lunch 90) the managers and the owner too.
-- 2) Open shift: 10 hours after time-in with no time-out, the staff member and the managers get a poke (once).
-- 3) 4 AM: one list of everyone still clocked in goes to the owner and HR (Finance role). Nothing is sent when nobody is.
-- 4) The clock tells a staff member at their next time-in when an earlier day still has no time-out and no fix sent.
-- Each alert is sent once per punch. Runs every 5 minutes. Run AFTER SQL 92. Safe to run more than once.

create table if not exists punch_alerts (
  punch_id bigint not null,
  level text not null,
  sent_at timestamptz not null default now(),
  primary key (punch_id, level)
);
alter table punch_alerts enable row level security;   -- only the functions below touch it

-- send one poke to a list of people (skips empty lists)
create or replace function clock_poke(p_from uuid, p_body text, p_label text, p_to uuid[], p_urgent boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare k uuid;
begin
  if p_to is null or cardinality(array_remove(p_to, null)) = 0 then return; end if;
  insert into pokes(from_user, body, to_label, push_pending, urgent) values (p_from, left(p_body, 500), p_label, true, p_urgent) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(p_to) u where u is not null on conflict do nothing;
end $$;

create or replace function clock_bosses() returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct p.id), '{}') from profiles p
   where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'manager')) $$;

create or replace function clock_open_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare r record; owner uuid; n int := 0; m int; lunch boolean; t text; lim1 int; lim2 int; wh text; back text; first text;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  for r in
    with last as (
      select distinct on (tp.employee_id) tp.employee_id, tp.id, tp.kind, tp.punched_at
        from time_punches tp where tp.punched_at > now() - interval '20 hours'
       order by tp.employee_id, tp.punched_at desc)
    select l.*, e.full_name, e.profile_id,
           (select i.id from time_punches i where i.employee_id = l.employee_id and i.kind = 'in' and i.punched_at <= l.punched_at
              and i.punched_at > now() - interval '20 hours' order by i.punched_at desc limit 1) as in_id,
           (select i.punched_at from time_punches i where i.employee_id = l.employee_id and i.kind = 'in' and i.punched_at <= l.punched_at
              and i.punched_at > now() - interval '20 hours' order by i.punched_at desc limit 1) as in_at
      from last l join employees e on e.id = l.employee_id
     where l.kind <> 'out' and e.active
  loop
    -- open break or lunch
    if r.kind in ('break_out', 'lunch_out') then
      lunch := r.kind = 'lunch_out'; m := floor(extract(epoch from now() - r.punched_at) / 60);
      lim1 := 30; lim2 := 45; wh := 'break'; back := 'Back from break';
      if lunch then lim1 := 75; lim2 := 90; wh := 'lunch'; back := 'Back from lunch'; end if;
      t := to_char(r.punched_at at time zone 'Asia/Manila', 'FMHH12:MI AM');
      if m >= lim1 and not exists (select 1 from punch_alerts where punch_id = r.id and level = 'brk1') then
        if r.profile_id is not null then
          perform clock_poke(owner, 'You are still on ' || wh || ' since ' || t || ' (' || m || ' min). Tap '
            || back || ' on the time clock when you return. Already left? Send a fix from My attendance.',
            'You', array[r.profile_id]);
        end if;
        insert into punch_alerts(punch_id, level) values (r.id, 'brk1') on conflict do nothing; n := n + 1;
      end if;
      if m >= lim2 and not exists (select 1 from punch_alerts where punch_id = r.id and level = 'brk2') then
        perform clock_poke(owner, 'Still on ' || wh || ': ' || r.full_name || ' since ' || t || ' (' || m || ' min), no punch back in.',
          'Managers', array_remove(clock_bosses(), r.profile_id));
        insert into punch_alerts(punch_id, level) values (r.id, 'brk2') on conflict do nothing; n := n + 1;
      end if;
    end if;
    -- open shift: 10 hours since time-in, no time-out
    if r.in_id is not null and r.in_at < now() - interval '10 hours' and not exists (select 1 from punch_alerts where punch_id = r.in_id and level = 'shift10') then
      t := to_char(r.in_at at time zone 'Asia/Manila', 'FMHH12:MI AM');
      if r.profile_id is not null then
        perform clock_poke(owner, 'You are still clocked in since ' || t || ' (' || floor(extract(epoch from now() - r.in_at) / 3600) || ' hours). Tap Time out on the time clock. Already left? Send a fix from My attendance.', 'You', array[r.profile_id]);
      end if;
      perform clock_poke(owner, 'Still clocked in after ' || floor(extract(epoch from now() - r.in_at) / 3600) || ' hours: ' || r.full_name || ', in since ' || t || ', no time-out.', 'Managers', array_remove(clock_bosses(), r.profile_id));
      insert into punch_alerts(punch_id, level) values (r.in_id, 'shift10') on conflict do nothing; n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 4 AM: everyone still clocked in, in one poke to the owner and HR
create or replace function clock_still_in_daily() returns int
language plpgsql security definer set search_path = public as $$
declare owner uuid; names text; n int; hr uuid[];
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  with last as (
    select distinct on (tp.employee_id) tp.employee_id, tp.kind, tp.punched_at
      from time_punches tp where tp.punched_at > now() - interval '24 hours'
     order by tp.employee_id, tp.punched_at desc)
  select count(*), string_agg(e.full_name || ' (' || case l.kind when 'break_out' then 'on break since ' when 'lunch_out' then 'at lunch since ' else 'last punch ' end
           || to_char(l.punched_at at time zone 'Asia/Manila', 'Dy FMHH12:MI AM') || ')', '; ' order by e.full_name)
    into n, names
    from last l join employees e on e.id = l.employee_id where l.kind <> 'out' and e.active;
  if n = 0 then return 0; end if;
  select coalesce(array_agg(distinct p.id), '{}') into hr from profiles p
   where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'));
  perform clock_poke(owner, 'Still clocked in at 4 AM (' || n || '): ' || names || '. Each needs a time-out fix: Payroll → Today.', 'Owner + HR', hr || owner);
  return n;
end $$;

revoke all on function clock_poke(uuid, text, text, uuid[], boolean), clock_bosses(), clock_open_alerts(), clock_still_in_daily() from public, anon, authenticated;

create extension if not exists pg_cron;
do $$ begin
  perform cron.unschedule(j) from unnest(array['clock-open-alerts', 'clock-still-in-4am']) j where exists (select 1 from cron.job where jobname = j);
end $$;
select cron.schedule('clock-open-alerts', '*/5 * * * *', $job$ select public.clock_open_alerts() $job$);
select cron.schedule('clock-still-in-4am', '0 20 * * *', $job$ select public.clock_still_in_daily() $job$);   -- 20:00 UTC = 4 AM Manila

-- 4) Earlier days with no time-out and no fix sent (last 7 days), for the clock to remind at the next time-in
create or replace function kiosk_missed(p_emp uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (
    select (punched_at at time zone 'Asia/Manila')::date as day, max(punched_at) as lastp
      from time_punches where employee_id = p_emp and punched_at > now() - interval '8 days'
     group by 1)
  select coalesce(jsonb_agg(d.day order by d.day), '[]'::jsonb) from d
   where d.day < (now() at time zone 'Asia/Manila')::date
     and (select kind from time_punches where employee_id = p_emp and punched_at = d.lastp limit 1) <> 'out'
     and not exists (select 1 from time_punches o where o.employee_id = p_emp and o.kind = 'out' and o.punched_at > d.lastp and o.punched_at < d.lastp + interval '14 hours')
     and not exists (select 1 from punch_requests q where q.employee_id = p_emp and q.work_date in (d.day, d.day + 1) and q.kind = 'out' and q.status in ('pending', 'approved'))
     and not exists (select 1 from hr_days h where h.employee_id = p_emp and h.work_date = d.day and (h.out_at is not null or h.status is not null))
$$;
revoke all on function kiosk_missed(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.kiosk_auth(p_code text, p_pin_hash text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare c jsonb;
begin
  perform kiosk_require_device();
  c := kiosk_check_pin(p_code, p_pin_hash);
  if c ? 'error' then return c; end if;
  return c || kiosk_state((c ->> 'id')::uuid) || jsonb_build_object('missed', kiosk_missed((c ->> 'id')::uuid));
end $function$;
