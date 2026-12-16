-- SQL 95 · Cash advance limit and schedule.
-- A staff member can ask for up to a share (30%, the owner's choice) of what they have earned so far in this cut-off
-- (days worked × daily rate), less the cash advance deductions already due this cut-off. The owner/HR can still
-- approve more. The share is a payroll setting: Setup → Settings → "Cash advance limit".
-- Staff see the limit, how it is worked out, what they still owe and when the next deduction comes.
-- Run AFTER SQL 94. Safe to run more than once.

update hr_settings set s = s || '{"ca_limit_pct": 30}'::jsonb;   -- owner's choice: 30% (change later in Setup → Settings)

create or replace function cutoff_start_of(p date) returns date language sql immutable as $$
  select case when extract(day from p) between 11 and 25 then date_trunc('month', p)::date + 10
              when extract(day from p) >= 26 then date_trunc('month', p)::date + 25
              else (date_trunc('month', p) - interval '1 month')::date + 25 end $$;

create or replace function ca_limit(p_emp uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Manila')::date; c0 date := cutoff_start_of(t); c1 date := cutoff_end_of(t);
        cfg jsonb; P hr_pay_profiles; rate numeric; days int; leave int; pct numeric; earned numeric; due numeric; owed numeric; lim numeric;
begin
  select h.s into cfg from hr_settings h limit 1;
  select * into P from hr_pay_profiles where employee_id = p_emp;
  rate := case when P.pay_basis = 'monthly' then coalesce(P.monthly_rate, 0) * 12 / nullif((cfg ->> 'days_factor')::numeric, 0) else coalesce(P.daily_rate, 0) end;
  select count(distinct (punched_at at time zone 'Asia/Manila')::date) into days from time_punches
   where employee_id = p_emp and kind = 'in' and (punched_at at time zone 'Asia/Manila')::date between c0 and t;
  select count(*) into leave from hr_days where employee_id = p_emp and status = 'paid_leave' and work_date between c0 and t
     and not exists (select 1 from time_punches x where x.employee_id = p_emp and x.kind = 'in' and (x.punched_at at time zone 'Asia/Manila')::date = hr_days.work_date);
  pct := coalesce((cfg ->> 'ca_limit_pct')::numeric, 30);
  earned := round((days + leave) * coalesce(rate, 0), 2);
  -- deductions this cut-off from advances still open, and everything still owed
  select coalesce(sum(least(a.per_cutoff, greatest(0, a.amount - ca_paid(a.id)))) filter (where a.start_cutoff <= c1), 0),
         coalesce(sum(greatest(0, a.amount - ca_paid(a.id))), 0)
    into due, owed from hr_cash_advances a where a.employee_id = p_emp;
  lim := greatest(0, floor((earned * pct / 100 - due) / 50) * 50);   -- rounded down to the nearest 50
  return jsonb_build_object('cutoff_start', c0, 'cutoff_end', c1, 'days', days + leave, 'rate', round(coalesce(rate, 0), 2), 'earned', earned, 'pct', pct,
    'due_this_cutoff', due, 'owed', owed, 'limit', lim, 'no_rate', coalesce(rate, 0) = 0);
end $$;
revoke all on function ca_limit(uuid) from public, anon, authenticated;

create or replace function my_ca() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := my_employee();
begin
  if me is null then return jsonb_build_object('linked', false); end if;
  return jsonb_build_object('linked', true, 'limit', ca_limit(me),
    'requests', (select coalesce(jsonb_agg(to_jsonb(q) - 'decided_by' order by q.filed_at desc), '[]') from ca_requests q where q.employee_id = me and q.filed_at > now() - interval '400 days'),
    'advances', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'released_on', a.released_on, 'amount', a.amount, 'per_cutoff', a.per_cutoff, 'purpose', a.purpose,
                   'start_cutoff', a.start_cutoff, 'paid', ca_paid(a.id), 'balance', greatest(0, a.amount - ca_paid(a.id))) order by a.released_on desc), '[]') from hr_cash_advances a where a.employee_id = me));
end $$;

create or replace function my_ca_request(p_amount numeric, p_purpose text, p_cutoffs int) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); rid bigint; nm text; k uuid; L jsonb;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 100000 then raise exception 'Type the amount.'; end if;
  if length(btrim(coalesce(p_purpose, ''))) < 3 then raise exception 'Write what it is for.'; end if;
  if exists (select 1 from ca_requests where employee_id = me and status = 'pending') then raise exception 'You already have a request waiting. Cancel it first to change it.'; end if;
  L := ca_limit(me);
  if (L ->> 'no_rate')::boolean then raise exception 'Your pay rate is not set yet. Ask HR.'; end if;
  if p_amount > (L ->> 'limit')::numeric then
    raise exception 'You can ask for up to PHP % right now (% percent of what you have earned so far this cut-off, less deductions already due). Talk to the owner for more.', to_char((L ->> 'limit')::numeric, 'FM999,990'), (L ->> 'pct');
  end if;
  insert into ca_requests(employee_id, amount, purpose, cutoffs) values (me, round(p_amount, 2), left(btrim(p_purpose), 200), greatest(1, least(12, coalesce(p_cutoffs, 1))))
  returning id into rid;
  select full_name into nm from employees where id = me;
  insert into pokes(from_user, body, to_label, push_pending)
  values (auth.uid(), left('Cash advance request: ' || nm || ' asks for PHP ' || to_char(p_amount, 'FM999,990.00') || ' for ' || btrim(p_purpose)
          || ', repay over ' || p_cutoffs || ' cut-off' || case when p_cutoffs > 1 then 's' else '' end || '. Open Payroll → To approve.', 500), 'Owner + HR', true) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(hr_people()) u where u <> auth.uid() on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  return rid;
end $$;

create or replace function hr_ca_requests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'For the owner and HR.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'employee_id', q.employee_id, 'name', e.full_name, 'amount', q.amount, 'purpose', q.purpose, 'cutoffs', q.cutoffs, 'filed_at', q.filed_at,
            'balance', (select coalesce(sum(greatest(0, a.amount - ca_paid(a.id))), 0) from hr_cash_advances a where a.employee_id = q.employee_id),
            'limit', ca_limit(q.employee_id)) order by q.filed_at), '[]')
            from ca_requests q join employees e on e.id = q.employee_id where q.status = 'pending');
end $$;

revoke all on function my_ca(), my_ca_request(numeric, text, int), hr_ca_requests() from public, anon;
grant execute on function my_ca(), my_ca_request(numeric, text, int), hr_ca_requests() to authenticated;
