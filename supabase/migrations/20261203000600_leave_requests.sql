-- SQL 58 · Leave requests.
-- Staff file leave from Team & HR (vacation, sick, emergency, or unpaid). HR (owner + Finance) approves or declines,
-- choosing paid or unpaid. Approving marks each day as Paid leave / Unpaid leave in payroll (the same day status HR
-- already sets by hand) and as a day off on the schedule with a "Leave" note. Paid leave used this year is shown
-- against the yearly allowance (default 5 days, the Service Incentive Leave). Run AFTER SQL 56. Safe to run more than once.

create table if not exists leave_requests (
  id            bigint generated always as identity primary key,
  employee_id   uuid not null references employees(id),
  kind          text not null check (kind in ('vacation', 'sick', 'emergency', 'unpaid')),
  from_day      date not null,
  to_day        date not null,
  days          numeric(4,1) not null check (days > 0 and days <= 60),
  reason        text not null check (length(btrim(reason)) between 3 and 300),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  paid          boolean,
  filed_by      uuid references profiles(id) default auth.uid(),
  filed_at      timestamptz not null default now(),
  decided_by    uuid references profiles(id),
  decided_at    timestamptz,
  decision_note text,
  check (to_day >= from_day)
);
create index if not exists leave_requests_emp_idx on leave_requests (employee_id, from_day);
alter table leave_requests enable row level security;
revoke all on leave_requests from anon, authenticated;     -- only through the functions below

-- yearly paid-leave allowance lives in the payroll settings (s.leave_days); 5 if not set
create or replace function leave_allowance() returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(nullif((select s ->> 'leave_days' from hr_settings limit 1), '')::numeric, 5) $$;

create or replace function leave_used(p_emp uuid, p_year int) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(days), 0) from leave_requests
  where employee_id = p_emp and status = 'approved' and paid and extract(year from from_day) = p_year $$;

-- Staff: my leave (list + balance)
create or replace function my_leave() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := my_employee(); y int := extract(year from (now() at time zone 'Asia/Manila'))::int;
begin
  if me is null then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object('linked', true, 'allowance', leave_allowance(), 'used', leave_used(me, y), 'year', y,
    'hired_on', (select hired_on from hr_pay_profiles where employee_id = me),
    'list', coalesce((select jsonb_agg(to_jsonb(l) - 'filed_by' - 'decided_by' order by l.from_day desc) from leave_requests l
                      where l.employee_id = me and l.from_day > (now() at time zone 'Asia/Manila')::date - 400), '[]'));
end $$;

create or replace function my_leave_request(p_from date, p_to date, p_kind text, p_reason text, p_half boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); rid bigint; k uuid; nm text; n numeric;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if p_to < p_from then raise exception 'The last day is before the first day'; end if;
  if p_from < (now() at time zone 'Asia/Manila')::date - 14 then raise exception 'That is more than 2 weeks ago. Talk to HR directly.'; end if;
  if p_to - p_from > 30 then raise exception 'For more than a month of leave, talk to HR directly.'; end if;
  if exists (select 1 from leave_requests where employee_id = me and status in ('pending', 'approved') and from_day <= p_to and to_day >= p_from) then
    raise exception 'You already have leave filed for some of those days.'; end if;
  n := case when coalesce(p_half, false) and p_from = p_to then 0.5 else (p_to - p_from + 1) end;
  insert into leave_requests(employee_id, kind, from_day, to_day, days, reason)
  values (me, p_kind, p_from, p_to, n, left(btrim(p_reason), 300)) returning id into rid;
  select full_name into nm from employees where id = me;
  insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left(nm || ' filed ' || case p_kind when 'unpaid' then 'unpaid leave' else p_kind || ' leave' end
      || ': ' || to_char(p_from, 'Dy, Mon FMDD') || case when p_to > p_from then ' to ' || to_char(p_to, 'Dy, Mon FMDD') else '' end
      || ' (' || trim(to_char(n, 'FM990.0')) || ' day' || case when n = 1 then '' else 's' end || '). Reason: ' || left(btrim(p_reason), 150) || '. Open Team & HR → Leave requests.', 500), 'HR', true)
  returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> auth.uid()
    and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
  on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  return rid;
end $$;

create or replace function my_leave_cancel(p_id bigint) returns void language sql security definer set search_path = public as $$
  update leave_requests set status = 'cancelled' where id = p_id and employee_id = my_employee() and status = 'pending' $$;

-- HR: every request (pending first) with name and this year's paid leave used
create or replace function hr_leave_requests(p_days int default 120) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(l) - 'filed_by' - 'decided_by' || jsonb_build_object('name', e.full_name, 'code', to_jsonb(e) ->> 'code',
           'used', leave_used(l.employee_id, extract(year from l.from_day)::int), 'allowance', leave_allowance(),
           'decided_name', (select full_name from profiles where id = l.decided_by))
         order by (l.status = 'pending') desc, l.from_day desc), '[]')
  from leave_requests l join employees e on e.id = l.employee_id
  where hr_can() and (l.status = 'pending' or l.filed_at > now() - make_interval(days => p_days)) $$;

-- HR decides. Approve → payroll day status + schedule day off for each day; decline → note only.
create or replace function hr_leave_decide(p_id bigint, p_approve boolean, p_paid boolean default true, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leave_requests; d date; who uuid; k uuid; owner uuid := auth.uid();
begin
  if not hr_can() then raise exception 'Only the owner and Finance can decide leave'; end if;
  select * into l from leave_requests where id = p_id for update;
  if l.id is null then raise exception 'Leave request not found'; end if;
  if l.status <> 'pending' then raise exception 'This request was already %', l.status; end if;
  update leave_requests set status = case when p_approve then 'approved' else 'declined' end,
         paid = case when p_approve then coalesce(p_paid, true) and l.kind <> 'unpaid' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 200), '')
  where id = p_id;
  if p_approve then
    for d in select generate_series(l.from_day, l.to_day, interval '1 day')::date loop
      insert into hr_days(employee_id, work_date, status, note)
      values (l.employee_id, d, case when coalesce(p_paid, true) and l.kind <> 'unpaid' then 'paid_leave' else 'unpaid_leave' end,
              left(initcap(l.kind) || ' leave (request #' || l.id || ')', 200))
      on conflict (employee_id, work_date) do update set status = excluded.status, note = excluded.note;
      insert into sched(employee_id, day, kind, note) values (l.employee_id, d, 'off', 'Leave')
      on conflict (employee_id, day) do update set kind = 'off', start_at = null, end_at = null, note = 'Leave';
    end loop;
  end if;
  -- tell the person, if they use the app
  select profile_id into who from employees where id = l.employee_id;
  if who is not null and who <> owner then
    insert into pokes(from_user, body, to_label, push_pending) values (owner, left('Your leave for ' || to_char(l.from_day, 'Dy, Mon FMDD')
        || case when l.to_day > l.from_day then ' to ' || to_char(l.to_day, 'Dy, Mon FMDD') else '' end || ' was '
        || case when p_approve then 'approved' || case when coalesce(p_paid, true) and l.kind <> 'unpaid' then ' (paid)' else ' (unpaid)' end else 'not approved' end
        || coalesce('. Note: ' || nullif(btrim(coalesce(p_note, '')), ''), '') || '.', 500), 'Leave', true) returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
end $$;

revoke all on function leave_allowance(), leave_used(uuid, int), my_leave(), my_leave_request(date, date, text, text, boolean), my_leave_cancel(bigint),
  hr_leave_requests(int), hr_leave_decide(bigint, boolean, boolean, text) from public, anon;
grant execute on function my_leave(), my_leave_request(date, date, text, text, boolean), my_leave_cancel(bigint),
  hr_leave_requests(int), hr_leave_decide(bigint, boolean, boolean, text) to authenticated;
