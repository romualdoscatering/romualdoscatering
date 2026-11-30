-- SQL 44 · Missed-punch corrections, approved in Payroll → Corrections.
-- Staff file them on the time clock ("Forgot a punch? Request a correction").
-- Approving a time-in or time-out writes it into that day's payroll fix (hr_days);
-- break and lunch corrections are added to the clock record. Rejecting keeps the record.

-- accept both spellings of a refusal, whatever the time-clock update used
alter table punch_requests drop constraint if exists punch_requests_status_check;
alter table punch_requests add constraint punch_requests_status_check
  check (status in ('pending', 'approved', 'rejected', 'declined', 'cancelled'));

-- Pending and recent requests with the person's name (Payroll and owner only)
create or replace function hr_punch_requests(p_days int default 45)
returns table (id bigint, employee_id uuid, code text, full_name text, work_date date, kind text, at_time time,
               reason text, witness text, filed_at timestamptz, status text, decided_at timestamptz, decision_note text)
language sql stable security definer set search_path = public as $$
  select r.id, r.employee_id, (to_jsonb(e) ->> 'code'), e.full_name, r.work_date, r.kind, r.at_time,
         r.reason, r.witness, r.filed_at, r.status, r.decided_at, r.decision_note
  from punch_requests r join employees e on e.id = r.employee_id
  where hr_can() and (r.status = 'pending' or r.filed_at > now() - make_interval(days => p_days))
  order by (r.status = 'pending') desc, r.work_date desc, r.filed_at desc $$;

create or replace function hr_punch_decide(p_id bigint, p_approve boolean, p_note text default null)
returns punch_requests language plpgsql security definer set search_path = public as $$
declare r punch_requests; t timestamptz; fin timestamptz; added boolean := false;
begin
  if not hr_can() then raise exception 'Only the owner or Finance can approve corrections'; end if;
  select * into r from punch_requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request was already decided'; end if;

  if p_approve then
    t := (r.work_date + r.at_time) at time zone 'Asia/Manila';
    if r.kind = 'in' then
      insert into hr_days(employee_id, work_date, in_at, note)
      values (r.employee_id, r.work_date, t, 'Correction approved: ' || r.reason)
      on conflict (employee_id, work_date) do update set in_at = excluded.in_at,
        note = trim(both ' ·' from coalesce(hr_days.note, '') || ' · ' || excluded.note);
    elsif r.kind = 'out' then
      -- night shift: an out earlier than that day's time in is the next morning
      select coalesce(d.in_at, (select min(p.punched_at) from time_punches p where p.employee_id = r.employee_id and p.kind = 'in'
               and (p.punched_at at time zone 'Asia/Manila')::date = r.work_date))
        into fin from (select 1) x left join hr_days d on d.employee_id = r.employee_id and d.work_date = r.work_date;
      if fin is not null and t <= fin then t := t + interval '1 day'; end if;
      insert into hr_days(employee_id, work_date, out_at, note)
      values (r.employee_id, r.work_date, t, 'Correction approved: ' || r.reason)
      on conflict (employee_id, work_date) do update set out_at = excluded.out_at,
        note = trim(both ' ·' from coalesce(hr_days.note, '') || ' · ' || excluded.note);
    else
      begin   -- break / lunch: add the missing punch to the clock record
        insert into time_punches(employee_id, punched_at, kind) values (r.employee_id, t, r.kind); added := true;
      exception when others then added := false;
      end;
    end if;
    update punch_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(),
      decision_note = nullif(trim(coalesce(p_note, '') || case when r.kind not in ('in', 'out') and not added then ' (break time noted only)' else '' end), '')
      where id = p_id returning * into r;
  else
    update punch_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '')
      where id = p_id returning * into r;
  end if;
  return r;
end $$;

revoke execute on function hr_punch_requests(int), hr_punch_decide(bigint, boolean, text) from public, anon;
grant execute on function hr_punch_requests(int), hr_punch_decide(bigint, boolean, text) to authenticated;
