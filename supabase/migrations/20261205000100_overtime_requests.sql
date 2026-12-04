-- SQL 65 · Overtime: alert, reason from the staff member, HR decision.
--  · Every 5 minutes: anyone still clocked in one OT block (ot_block_min, 30 min) past their shift end
--    (scheduled start, or pay-profile shift start, or their time-in when neither is set, + shift_hours) gets a poke, once per day.
--  · Staff give a reason (10+ characters) and, if they like, who asked them to stay. They can edit it until HR decides.
--  · Owner / HR (Finance) approve or decline in Payroll. Approving writes ot_approved_min into hr_days for that day,
--    which payroll already pays; declining writes 0 (OT stays unpaid). Each decision pokes the staff member.
-- Safe to run more than once.

create table if not exists ot_requests (
  id              bigserial primary key,
  employee_id     uuid not null references employees(id) on delete cascade,
  work_date       date not null,
  minutes_claimed int,
  reason          text check (reason is null or length(btrim(reason)) >= 10),
  asked_by        text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  alerted_at      timestamptz,
  filed_at        timestamptz,
  decided_by      uuid references profiles(id),
  decided_at      timestamptz,
  approved_min    int,
  hr_note         text,
  created_at      timestamptz not null default now(),
  unique (employee_id, work_date)
);
alter table ot_requests enable row level security;   -- read and written only through the functions below
drop policy if exists "own or hr" on ot_requests;
create policy "own or hr" on ot_requests for select using (hr_can() or employee_id = my_employee());

-- Shift times for one person's day: scheduled start → pay-profile start → their own time-in
create or replace function ot_shift(p_emp uuid, p_day date, out first_in timestamptz, out last_out timestamptz, out shift_end timestamptz, out claim_min int)
language plpgsql stable security definer set search_path = public as $$
declare st time; hrs numeric; blk int; s jsonb;
begin
  select coalesce(x.s, '{}') into s from hr_settings x limit 1;
  hrs := coalesce(nullif(s ->> 'shift_hours', '')::numeric, 9); blk := greatest(coalesce(nullif(s ->> 'ot_block_min', '')::int, 30), 1);
  select min(punched_at) into first_in from time_punches
  where employee_id = p_emp and kind = 'in' and (punched_at at time zone 'Asia/Manila')::date = p_day;
  if first_in is null then return; end if;
  select min(punched_at) into last_out from time_punches
  where employee_id = p_emp and kind = 'out' and punched_at > first_in and punched_at < first_in + interval '20 hours';
  select case when x.kind = 'off' then null else x.start_at end into st from sched x where x.employee_id = p_emp and x.day = p_day;
  if st is null and not exists (select 1 from sched x where x.employee_id = p_emp and x.day = p_day and x.kind = 'off') then
    select shift_start into st from hr_pay_profiles where employee_id = p_emp;
  end if;
  shift_end := coalesce((p_day + st) at time zone 'Asia/Manila', first_in) + make_interval(mins => round(hrs * 60)::int);
  claim_min := greatest(0, floor(extract(epoch from (coalesce(last_out, now()) - shift_end)) / 60 / blk)::int * blk);
end $$;
revoke all on function ot_shift(uuid, date) from public, anon, authenticated;

-- The 5-minute check
create or replace function ot_alerts() returns int language plpgsql security definer set search_path = public as $$
declare r record; sh record; k uuid; owner uuid; n int := 0; blk int;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  select greatest(coalesce(nullif(s ->> 'ot_block_min', '')::int, 30), 1) into blk from hr_settings limit 1;
  blk := coalesce(blk, 30);
  for r in
    -- still clocked in: the latest in/out punch in the last 20 hours is a time-in
    select distinct on (p.employee_id) p.employee_id, p.punched_at, p.kind, e.profile_id
    from time_punches p join employees e on e.id = p.employee_id and e.active
    where p.kind in ('in', 'out') and p.punched_at > now() - interval '20 hours'
    order by p.employee_id, p.punched_at desc
  loop
    continue when r.kind <> 'in';
    sh := ot_shift(r.employee_id, (r.punched_at at time zone 'Asia/Manila')::date);
    continue when sh.shift_end is null or now() < sh.shift_end + make_interval(mins => blk);
    continue when exists (select 1 from ot_requests o where o.employee_id = r.employee_id
                          and o.work_date = (r.punched_at at time zone 'Asia/Manila')::date and o.alerted_at is not null);
    insert into ot_requests(employee_id, work_date, minutes_claimed, alerted_at)
    values (r.employee_id, (r.punched_at at time zone 'Asia/Manila')::date, sh.claim_min, now())
    on conflict (employee_id, work_date) do update set alerted_at = now(), minutes_claimed = excluded.minutes_claimed;
    if r.profile_id is not null and owner is not null then
      insert into pokes(from_user, body, to_label, push_pending, urgent)
      values (owner, 'You are past your shift end. If you are working overtime, tell us why: open My attendance and add an overtime reason.', 'You', true, true)
      returning id into k;
      insert into poke_to(poke_id, user_id) values (k, r.profile_id) on conflict do nothing;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function ot_alerts() from public, anon, authenticated;

-- Staff: my overtime days (last 45 days), with minutes worked past the shift worked out from the punches
create or replace function my_ot() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := my_employee();
begin
  if me is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'day', o.work_date, 'reason', o.reason, 'asked_by', o.asked_by, 'status', o.status,
      'minutes', coalesce((ot_shift(me, o.work_date)).claim_min, o.minutes_claimed), 'approved_min', o.approved_min, 'hr_note', o.hr_note,
      'alerted', o.alerted_at is not null) order by o.work_date desc)
    from ot_requests o where o.employee_id = me and o.work_date >= (now() at time zone 'Asia/Manila')::date - 45), '[]'::jsonb);
end $$;

create or replace function my_ot_save(p_day date, p_reason text, p_asked_by text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); sh record; nm text;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if p_day > (now() at time zone 'Asia/Manila')::date or p_day < (now() at time zone 'Asia/Manila')::date - 30 then raise exception 'Choose a day within the last 30 days'; end if;
  sh := ot_shift(me, p_day);
  if sh.first_in is null then raise exception 'There is no time-in on that day'; end if;
  if exists (select 1 from ot_requests where employee_id = me and work_date = p_day and status <> 'pending') then
    raise exception 'HR has already decided on this day';
  end if;
  insert into ot_requests(employee_id, work_date, minutes_claimed, reason, asked_by, filed_at)
  values (me, p_day, sh.claim_min, left(btrim(p_reason), 300), nullif(left(btrim(coalesce(p_asked_by, '')), 80), ''), now())
  on conflict (employee_id, work_date) do update set reason = excluded.reason, asked_by = excluded.asked_by,
    minutes_claimed = excluded.minutes_claimed, filed_at = now();
end $$;

-- HR: overtime in a date range (pending first)
create or replace function hr_ot_requests(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'emp', o.employee_id, 'name', e.full_name, 'code', e.code, 'day', o.work_date,
      'minutes', coalesce((ot_shift(o.employee_id, o.work_date)).claim_min, o.minutes_claimed), 'reason', o.reason, 'asked_by', o.asked_by,
      'status', o.status, 'approved_min', o.approved_min, 'hr_note', o.hr_note, 'alerted', o.alerted_at is not null, 'filed_at', o.filed_at,
      'decided_at', o.decided_at, 'decided_by', (select coalesce(nullif(p.nickname, ''), p.full_name) from profiles p where p.id = o.decided_by))
    order by (o.status = 'pending') desc, o.work_date desc, e.full_name)
    from ot_requests o join employees e on e.id = o.employee_id
    where o.work_date between p_from and p_to), '[]'::jsonb);
end $$;

create or replace function hr_ot_decide(p_id bigint, p_ok boolean, p_minutes int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o ot_requests; who uuid; k uuid; mins int;
begin
  if not hr_can() then raise exception 'Only the owner or HR can decide overtime'; end if;
  select * into o from ot_requests where id = p_id for update;
  if not found then raise exception 'Not found'; end if;
  mins := case when p_ok then greatest(0, coalesce(p_minutes, (ot_shift(o.employee_id, o.work_date)).claim_min, o.minutes_claimed, 0)) else 0 end;
  update ot_requests set status = case when p_ok then 'approved' else 'declined' end, approved_min = mins,
    hr_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now() where id = p_id;
  insert into hr_days(employee_id, work_date, ot_approved_min, updated_by, updated_at)
  values (o.employee_id, o.work_date, mins, auth.uid(), now())
  on conflict (employee_id, work_date) do update set ot_approved_min = excluded.ot_approved_min, updated_by = auth.uid(), updated_at = now();
  select profile_id into who from employees where id = o.employee_id;
  if who is not null then
    insert into pokes(from_user, body, to_label, push_pending)
    values (auth.uid(), left('Your overtime on ' || to_char(o.work_date, 'Dy, Mon FMDD') || case when p_ok
        then ' was approved: ' || trim(to_char(mins / 60.0, 'FM990.99')) || ' h.' else ' was not approved.' end
        || coalesce(' Note: ' || nullif(btrim(p_note), ''), ''), 400), 'You', true)
    returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
end $$;

revoke all on function my_ot(), my_ot_save(date, text, text), hr_ot_requests(date, date), hr_ot_decide(bigint, boolean, int, text) from public, anon;
grant execute on function my_ot(), my_ot_save(date, text, text), hr_ot_requests(date, date), hr_ot_decide(bigint, boolean, int, text) to authenticated;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'ot-alerts') then perform cron.unschedule('ot-alerts'); end if;
end $$;
select cron.schedule('ot-alerts', '*/5 * * * *', $job$ select public.ot_alerts() $job$);
select jobname, schedule, active from cron.job where jobname = 'ot-alerts';
