-- SQL 96 · Fix: the clock said "You did not time out on Dec 15" to staff who did, on a long shift past midnight
-- (time-in 8:49 AM, time-out 12:57 AM the next day). A day now counts as missing a time-out only when the punch
-- that follows the day's last punch is not a time-out (or there is none yet). Safe to run more than once.

create or replace function kiosk_missed(p_emp uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (
    select (punched_at at time zone 'Asia/Manila')::date as day, max(punched_at) as lastp
      from time_punches where employee_id = p_emp and punched_at > now() - interval '8 days'
     group by 1)
  select coalesce(jsonb_agg(d.day order by d.day), '[]'::jsonb) from d
   where d.day < (now() at time zone 'Asia/Manila')::date
     and (select kind from time_punches where employee_id = p_emp and punched_at = d.lastp limit 1) <> 'out'
     -- the next punch after that day's last one is a time-out (a shift that ended after midnight): not missed
     and coalesce((select n.kind from time_punches n where n.employee_id = p_emp and n.punched_at > d.lastp order by n.punched_at limit 1), 'none') <> 'out'
     and not exists (select 1 from punch_requests q where q.employee_id = p_emp and q.work_date in (d.day, d.day + 1) and q.kind = 'out' and q.status in ('pending', 'approved'))
     and not exists (select 1 from hr_days h where h.employee_id = p_emp and h.work_date = d.day and (h.out_at is not null or h.status is not null))
$$;
revoke all on function kiosk_missed(uuid) from public, anon, authenticated;

-- Day review (Payroll → Today → Day review): one day's punches with their ids, so the page can show each photo.
-- Includes the next morning until 8 AM, for shifts that end after midnight.
create or replace function hr_day_punches(p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'emp', t.employee_id, 'at', t.punched_at, 'kind', t.kind,
            'photo', exists (select 1 from punch_photos f where f.punch_id = t.id and length(f.jpeg) > 2000),
            'npr', to_jsonb(t) ->> 'no_photo_reason', 'source', to_jsonb(t) ->> 'source') order by t.punched_at), '[]'::jsonb)
            from time_punches t
           where t.punched_at >= (p_day::timestamp at time zone 'Asia/Manila')
             and t.punched_at < ((p_day + 1)::timestamp at time zone 'Asia/Manila') + interval '8 hours');
end $$;
revoke all on function hr_day_punches(date) from public, anon;
grant execute on function hr_day_punches(date) to authenticated;
