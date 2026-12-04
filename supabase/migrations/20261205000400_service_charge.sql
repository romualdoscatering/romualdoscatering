-- SQL 68 · Service charge in the app (replaces /ops Daily sales → Service charge and the HR Database sheet).
--  · Daily service charge = the "Service charge" on that day's Z-reading from the BIR-registered POS, typed in on
--    Sales → Registered POS Z-reading (cashier, manager, Finance), or straight on Payroll → Service charge (owner, HR).
--  · Who worked: a time-in on the app's time clock, or a time fixed by HR in Corrections. HR can tick or untick a day.
--  · Each person has a share (1 = full share, 0.5 = half, 0 = not in the service charge). Per day:
--      per full share = that day's service charge ÷ shares of everyone present;  a person gets per full share × their share.
--  · Release: less deductions (breakage, etc.) and advances already given = net to receive; printable with signatures.
--    Releasing locks the cut-off. Safe to run more than once.

create table if not exists sc_attend (       -- HR's ticks that override the time clock for a day
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  present     boolean not null,
  set_by      uuid references profiles(id) default auth.uid(),
  set_at      timestamptz not null default now(),
  primary key (employee_id, day)
);
create table if not exists sc_lines (        -- per person per cut-off: deductions, advances, remarks
  cutoff_end  date not null,
  employee_id uuid not null references employees(id) on delete cascade,
  deduction   numeric(12,2) not null default 0 check (deduction >= 0),
  advance     numeric(12,2) not null default 0 check (advance >= 0),
  remarks     text,
  primary key (cutoff_end, employee_id)
);
create table if not exists sc_runs (         -- a released cut-off is locked, with what was released
  cutoff_end   date primary key,
  cutoff_start date not null,
  release_date date,
  released_by  uuid references profiles(id),
  released_at  timestamptz,
  snapshot     jsonb
);
alter table sc_attend enable row level security; alter table sc_lines enable row level security; alter table sc_runs enable row level security;
-- read and written only through the functions below (owner + HR)

create or replace function sc_locked(p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from sc_runs r where p_day between r.cutoff_start and r.cutoff_end and r.released_at is not null) $$;

-- Everything for one cut-off
create or replace function hr_sc(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Service charge is for the owner and HR'; end if;
  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d::date, 'amount', s.service_charge, 'source', s.source, 'gross', s.gross) order by d)
                      from generate_series(p_from, p_to, interval '1 day') d left join daily_sales s on s.sale_date = d::date), '[]'),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'name', e.full_name, 'position', e.position,
        'dept', coalesce(pp.department, to_jsonb(e) ->> 'department'), 'share', coalesce(e.sc_points, 1), 'active', e.active,
        'clock', coalesce((select jsonb_agg(distinct x.d) from (
            select (t.punched_at at time zone 'Asia/Manila')::date d from time_punches t
              where t.employee_id = e.id and t.kind = 'in' and (t.punched_at at time zone 'Asia/Manila')::date between p_from and p_to
            union select h.work_date from hr_days h where h.employee_id = e.id and h.in_at is not null and h.work_date between p_from and p_to) x), '[]'),
        'set', coalesce((select jsonb_object_agg(a.day, a.present) from sc_attend a where a.employee_id = e.id and a.day between p_from and p_to), '{}'),
        'line', (select to_jsonb(l) - 'employee_id' - 'cutoff_end' from sc_lines l where l.employee_id = e.id and l.cutoff_end = p_to))
      order by coalesce(pp.department, 'zz'), e.full_name)
      from employees e left join hr_pay_profiles pp on pp.employee_id = e.id
      where e.code is not null and (e.active or exists (select 1 from time_punches t where t.employee_id = e.id
                                       and (t.punched_at at time zone 'Asia/Manila')::date between p_from and p_to))), '[]'),
    'run', (select to_jsonb(r) - 'snapshot' || jsonb_build_object('by', (select coalesce(nullif(p.nickname, ''), p.full_name) from profiles p where p.id = r.released_by))
            from sc_runs r where r.cutoff_end = p_to));
end $$;

create or replace function hr_sc_day_set(p_day date, p_amount numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  if sc_locked(p_day) then raise exception 'This cut-off''s service charge is already released'; end if;
  if p_amount is not null and p_amount < 0 then raise exception 'The amount cannot be negative'; end if;
  insert into daily_sales(sale_date, gross, discounts, service_charge, source, created_by)
  values (p_day, 0, 0, coalesce(p_amount, 0), 'service_charge_only', auth.uid())
  on conflict (sale_date) do update set service_charge = coalesce(p_amount, 0);
end $$;

create or replace function hr_sc_attend_set(p_emp uuid, p_day date, p_present boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  if sc_locked(p_day) then raise exception 'This cut-off''s service charge is already released'; end if;
  if p_present is null then delete from sc_attend where employee_id = p_emp and day = p_day;
  else insert into sc_attend(employee_id, day, present) values (p_emp, p_day, p_present)
       on conflict (employee_id, day) do update set present = excluded.present, set_by = auth.uid(), set_at = now();
  end if;
end $$;

create or replace function hr_sc_share_set(p_emp uuid, p_share numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  if p_share is null or p_share < 0 or p_share > 3 then raise exception 'A share is between 0 and 3 (1 = full share)'; end if;
  update employees set sc_points = p_share where id = p_emp;
end $$;

create or replace function hr_sc_line_set(p_cutoff_end date, p_emp uuid, p_deduction numeric, p_advance numeric, p_remarks text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  if exists (select 1 from sc_runs where cutoff_end = p_cutoff_end and released_at is not null) then raise exception 'This cut-off''s service charge is already released'; end if;
  insert into sc_lines(cutoff_end, employee_id, deduction, advance, remarks)
  values (p_cutoff_end, p_emp, coalesce(p_deduction, 0), coalesce(p_advance, 0), nullif(btrim(coalesce(p_remarks, '')), ''))
  on conflict (cutoff_end, employee_id) do update set deduction = excluded.deduction, advance = excluded.advance, remarks = excluded.remarks;
end $$;

-- Release (locks the cut-off and keeps a copy of what was released) or reopen (owner only)
create or replace function hr_sc_release(p_from date, p_to date, p_release date, p_snapshot jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  insert into sc_runs(cutoff_end, cutoff_start, release_date, released_by, released_at, snapshot)
  values (p_to, p_from, coalesce(p_release, (now() at time zone 'Asia/Manila')::date), auth.uid(), now(), p_snapshot)
  on conflict (cutoff_end) do update set release_date = excluded.release_date, released_by = auth.uid(), released_at = now(), snapshot = excluded.snapshot;
end $$;
create or replace function hr_sc_reopen(p_to date) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can reopen a released service charge'; end if;
  update sc_runs set released_at = null, released_by = null where cutoff_end = p_to;
end $$;

revoke all on function sc_locked(date) from public, anon, authenticated;
revoke all on function hr_sc(date, date), hr_sc_day_set(date, numeric), hr_sc_attend_set(uuid, date, boolean), hr_sc_share_set(uuid, numeric),
  hr_sc_line_set(date, uuid, numeric, numeric, text), hr_sc_release(date, date, date, jsonb), hr_sc_reopen(date) from public, anon;
grant execute on function hr_sc(date, date), hr_sc_day_set(date, numeric), hr_sc_attend_set(uuid, date, boolean), hr_sc_share_set(uuid, numeric),
  hr_sc_line_set(date, uuid, numeric, numeric, text), hr_sc_release(date, date, date, jsonb), hr_sc_reopen(date) to authenticated;

-- A Z-reading can't change a day whose service charge was already released
create or replace function daily_sales_sc_lock() returns trigger language plpgsql as $$
begin
  if new.service_charge is distinct from old.service_charge and sc_locked(new.sale_date) then
    raise exception 'The service charge for this day was already released to staff. Ask the owner to reopen that cut-off first.';
  end if;
  return new;
end $$;
drop trigger if exists daily_sales_sc_lock on daily_sales;
create trigger daily_sales_sc_lock before update of service_charge on daily_sales for each row execute function daily_sales_sc_lock();
