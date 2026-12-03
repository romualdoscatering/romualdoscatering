-- SQL 56 · My attendance + missed-punch requests from the phone.
-- Each staff member (whose app account is linked to their time-clock name) sees only their own punches, schedule,
-- late minutes and absences for a cut-off, and can file a missed punch from the app. It lands in the same
-- Payroll → Corrections queue as the time-clock ones, and HR gets a poke. No pay rates are shown. Safe to run more than once.

create or replace function my_employee() returns uuid language sql stable security definer set search_path = public as $$
  select id from employees where profile_id = auth.uid() and active order by full_name limit 1
$$;

create or replace function my_attendance(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := my_employee();
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if me is null then return jsonb_build_object('linked', false); end if;
  if p_to < p_from or p_to - p_from > 45 then raise exception 'Choose up to 45 days'; end if;
  return jsonb_build_object(
    'linked', true,
    'emp', (select jsonb_build_object('id', e.id, 'code', to_jsonb(e) ->> 'code', 'full_name', e.full_name, 'position', e.position, 'active', e.active) from employees e where e.id = me),
    'settings', coalesce((select s from hr_settings limit 1), '{}'::jsonb),
    'prof', (select jsonb_build_object('shift_start', shift_start, 'rest_days', rest_days, 'pay_basis', pay_basis) from hr_pay_profiles where employee_id = me),
    'punches', coalesce((select jsonb_agg(jsonb_build_object('employee_id', p.employee_id, 'punched_at', p.punched_at, 'kind', p.kind) order by p.punched_at)
                 from time_punches p where p.employee_id = me
                  and p.punched_at >= ((p_from - 1)::timestamp at time zone 'Asia/Manila') - interval '6 hours'
                  and p.punched_at <  ((p_to + 1)::timestamp at time zone 'Asia/Manila') + interval '12 hours'), '[]'),
    'fixes', coalesce((select jsonb_agg(jsonb_build_object('work_date', work_date, 'in_at', in_at, 'out_at', out_at, 'status', status, 'note', note, 'ot_approved_min', ot_approved_min))
                 from hr_days where employee_id = me and work_date between p_from - 12 and p_to), '[]'),
    'sched', coalesce((select jsonb_agg(jsonb_build_object('employee_id', employee_id, 'day', day, 'kind', kind, 'start_at', start_at, 'end_at', end_at, 'note', note))
                 from sched where employee_id = me and day between p_from - 12 and p_to), '[]'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'name', name, 'kind', kind)) from hr_holidays where day between p_from - 12 and p_to), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'work_date', work_date, 'kind', kind, 'at_time', at_time, 'reason', reason, 'status', status, 'decision_note', decision_note, 'filed_at', filed_at) order by filed_at desc)
                 from punch_requests where employee_id = me and filed_at > now() - interval '60 days'), '[]'));
end $$;

create or replace function my_punch_request(p_date date, p_kind text, p_time time, p_reason text, p_witness text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); rid bigint; k uuid; nm text; who text;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if p_kind not in ('in', 'out', 'break_out', 'break_in', 'lunch_out', 'lunch_in') then raise exception 'Choose which punch you missed'; end if;
  if p_date > (now() at time zone 'Asia/Manila')::date then raise exception 'You can only report a day that has already started'; end if;
  if p_date < (now() at time zone 'Asia/Manila')::date - 14 then raise exception 'That day is more than 2 weeks ago. Talk to HR directly.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write a short reason'; end if;
  if exists (select 1 from punch_requests where employee_id = me and work_date = p_date and kind = p_kind and status = 'pending') then
    raise exception 'You already reported this punch. HR will check it.'; end if;
  insert into punch_requests(employee_id, work_date, kind, at_time, reason, witness)
  values (me, p_date, p_kind, p_time, left(btrim(p_reason), 300), nullif(left(btrim(coalesce(p_witness, '')), 80), '')) returning id into rid;
  -- tell HR (owner + Finance) with a poke that reaches their phones
  if to_regclass('public.pokes') is not null then
    select full_name into nm from employees where id = me;
    who := nm || ' reported a missed ' || case p_kind when 'in' then 'time in' when 'out' then 'time out' when 'break_out' then 'break start' when 'break_in' then 'break end'
           when 'lunch_out' then 'lunch start' else 'lunch end' end || ' on ' || to_char(p_date, 'Dy, Mon FMDD') || ' at ' || to_char(p_time, 'FMHH12:MI AM')
           || '. Reason: ' || left(btrim(p_reason), 150) || '. Open Payroll → Corrections.';
    insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left(who, 500), 'HR', true) returning id into k;
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active and p.id <> auth.uid()
      and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
    on conflict do nothing;
    if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  end if;
  return rid;
end $$;

create or replace function my_punch_cancel(p_id bigint) returns void language sql security definer set search_path = public as $$
  update punch_requests set status = 'cancelled' where id = p_id and employee_id = my_employee() and status = 'pending'
$$;

revoke all on function my_employee(), my_attendance(date, date), my_punch_request(date, text, time, text, text), my_punch_cancel(bigint) from public, anon;
grant execute on function my_employee(), my_attendance(date, date), my_punch_request(date, text, time, text, text), my_punch_cancel(bigint) to authenticated;
