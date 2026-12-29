-- SQL 101: Cash advance limit also counts the previous cut-off (15 days) until it is paid out
-- Before: 30% of what was earned in the current cut-off only (on Dec 29 that was 4 days).
-- Now: 30% of what was earned in the previous cut-off (e.g. Dec 11-25) plus the current one so far.
-- The previous cut-off stops counting once its payroll run is approved and its pay date has come.
-- Existing requests and advances (ca_requests, hr_cash_advances) are not touched.

create or replace function public.ca_limit(p_emp uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare t date := (now() at time zone 'Asia/Manila')::date; c0 date := cutoff_start_of(t); c1 date := cutoff_end_of(t);
        p1 date := c0 - 1; p0 date := cutoff_start_of(c0 - 1); prev_paid boolean;
        cfg jsonb; P hr_pay_profiles; rate numeric; pct numeric; due numeric; owed numeric; lim numeric;
        cur_days int; prev_days int; earned numeric;
begin
  select h.s into cfg from hr_settings h limit 1;
  select * into P from hr_pay_profiles where employee_id = p_emp;
  rate := case when P.pay_basis = 'monthly' then coalesce(P.monthly_rate, 0) * 12 / nullif((cfg ->> 'days_factor')::numeric, 0) else coalesce(P.daily_rate, 0) end;
  prev_paid := exists (select 1 from hr_payroll_runs r where r.cutoff_end = p1 and r.status = 'approved' and coalesce(r.pay_date, r.cutoff_end) <= t);

  -- days worked (a time-in that day) plus paid leave days without a punch, for a date range
  with d(a, b) as (values (c0, t), (p0, p1))
  select max(n) filter (where a = c0), max(n) filter (where a = p0) into cur_days, prev_days
  from (select d.a,
          (select count(distinct (x.punched_at at time zone 'Asia/Manila')::date) from time_punches x
            where x.employee_id = p_emp and x.kind = 'in' and (x.punched_at at time zone 'Asia/Manila')::date between d.a and d.b)
        + (select count(*) from hr_days h where h.employee_id = p_emp and h.status = 'paid_leave' and h.work_date between d.a and d.b
            and not exists (select 1 from time_punches y where y.employee_id = p_emp and y.kind = 'in' and (y.punched_at at time zone 'Asia/Manila')::date = h.work_date)) n
        from d) z;
  if prev_paid then prev_days := 0; end if;

  pct := coalesce((cfg ->> 'ca_limit_pct')::numeric, 30);
  earned := round((cur_days + prev_days) * coalesce(rate, 0), 2);
  -- deductions this cut-off from advances still open, and everything still owed
  select coalesce(sum(least(a.per_cutoff, greatest(0, a.amount - ca_paid(a.id)))) filter (where a.start_cutoff <= c1), 0),
         coalesce(sum(greatest(0, a.amount - ca_paid(a.id))), 0)
    into due, owed from hr_cash_advances a where a.employee_id = p_emp;
  lim := greatest(0, floor((earned * pct / 100 - due) / 50) * 50);   -- rounded down to the nearest 50
  return jsonb_build_object('cutoff_start', c0, 'cutoff_end', c1, 'days', cur_days + prev_days, 'rate', round(coalesce(rate, 0), 2), 'earned', earned, 'pct', pct,
    'cur_days', cur_days, 'prev_start', p0, 'prev_end', p1, 'prev_days', prev_days, 'prev_paid', prev_paid,
    'due_this_cutoff', due, 'owed', owed, 'limit', lim, 'no_rate', coalesce(rate, 0) = 0);
end $function$;

-- Same request check, with the message updated to match the new limit (no other change)
create or replace function public.my_ca_request(p_amount numeric, p_purpose text, p_cutoffs integer)
 returns bigint language plpgsql security definer set search_path to 'public'
as $function$
declare me uuid := my_employee(); rid bigint; nm text; k uuid; L jsonb;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 100000 then raise exception 'Type the amount.'; end if;
  if length(btrim(coalesce(p_purpose, ''))) < 3 then raise exception 'Write what it is for.'; end if;
  if exists (select 1 from ca_requests where employee_id = me and status = 'pending') then raise exception 'You already have a request waiting. Cancel it first to change it.'; end if;
  L := ca_limit(me);
  if (L ->> 'no_rate')::boolean then raise exception 'Your pay rate is not set yet. Ask HR.'; end if;
  if p_amount > (L ->> 'limit')::numeric then
    raise exception 'You can ask for up to PHP % right now (% percent of what you have earned last cut-off, until it is paid out, and this cut-off so far, less deductions already due). Talk to the owner for more.', to_char((L ->> 'limit')::numeric, 'FM999,990'), (L ->> 'pct');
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
end $function$;
