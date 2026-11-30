-- HR desk: payroll from the new time clock (/app/clock). Owner and the Finance role only.
-- Rules come from the old HR sheet (Settings tab) and stay editable in the app.
-- Staff pay rates are NOT in this file (the code repository is public); they are loaded with a separate seed file.
-- Safe to run more than once.

create or replace function hr_can() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or has_role_any(array['finance']::app_role[]) $$;

-- One row of settings (the old sheet's Settings tab)
create table if not exists hr_settings (
  id int primary key default 1 check (id = 1),
  s jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id)
);
insert into hr_settings(id, s) values (1, jsonb_build_object(
  'wage_order', 'Davao City, WO RB XI-24',
  'min_wage', 540,
  'days_factor', 313,
  'shift_hours', 9, 'paid_hours', 8, 'lunch_min', 60,
  'break_min', 15, 'breaks_per_shift', 2,
  'grace_min', 5, 'ot_block_min', 30, 'ot_needs_approval', true,
  'night_rate', 0.10, 'night_start', '22:00', 'night_end', '06:00',
  'sss_rate', 0.05, 'sss_min_msc', 5000, 'sss_max_msc', 35000,
  'ph_rate', 0.025, 'ph_floor', 10000, 'ph_ceiling', 100000,
  'pagibig_rate', 0.02, 'pagibig_cap', 10000,
  'contrib_split', 'half',
  'missing_punch', 'schedule_flag',
  'day_types', jsonb_build_object(
    'ordinary',           jsonb_build_array(1, 1.25),
    'rest',               jsonb_build_array(1.3, 1.3),
    'special',            jsonb_build_array(1.3, 1.3),
    'special_rest',       jsonb_build_array(1.5, 1.3),
    'regular',            jsonb_build_array(2, 1.3),
    'regular_rest',       jsonb_build_array(2.6, 1.3),
    'special_working',    jsonb_build_array(1, 1.25)),
  'tax_table', jsonb_build_array(
    jsonb_build_array(0, 10417, 0, 0),
    jsonb_build_array(10417, 16667, 0, 0.15),
    jsonb_build_array(16667, 33333, 937.5, 0.20),
    jsonb_build_array(33333, 83333, 4270.7, 0.25),
    jsonb_build_array(83333, 333333, 16770.7, 0.30),
    jsonb_build_array(333333, null, 91770.7, 0.35)),
  'company', 'ROMUALDO''S SPECIALTIES & CATERING SERVICES',
  'address', 'Door 1, LPS Bldg, Nacilla Village, Ma-a, Talomo, Davao City, 8000 Davao del Sur',
  'branch', 'ROMUALDO''S LISPHER INN',
  'prepared_by', '', 'noted_by', '', 'approved_by', ''))
on conflict (id) do nothing;

create table if not exists hr_holidays (
  day  date primary key,
  name text not null,
  kind text not null check (kind in ('regular', 'special', 'special_working'))
);
insert into hr_holidays(day, name, kind) values
  ('2026-11-01', 'All Saints'' Day', 'special'), ('2026-11-02', 'All Souls'' Day', 'special'),
  ('2026-11-30', 'Bonifacio Day', 'regular'), ('2026-12-08', 'Immaculate Conception', 'special'),
  ('2026-12-24', 'Christmas Eve', 'special'), ('2026-12-25', 'Christmas Day', 'regular'),
  ('2026-12-30', 'Rizal Day', 'regular'), ('2026-12-31', 'Last day of the year', 'special')
on conflict (day) do nothing;

-- Pay details per person on the time clock
create table if not exists hr_pay_profiles (
  employee_id  uuid primary key references employees(id) on delete cascade,
  pay_basis    text not null default 'daily' check (pay_basis in ('daily', 'monthly')),
  daily_rate   numeric(10,2),
  monthly_rate numeric(12,2),
  shift_start  time,                       -- empty = flexible (9 hours from time-in)
  rest_days    int[] not null default '{}', -- 0 = Sunday … 6 = Saturday
  category     text not null default 'rank_and_file' check (category in ('rank_and_file', 'managerial')),
  department   text,
  hired_on     date,
  sss          boolean not null default true,
  philhealth   boolean not null default true,
  pagibig      boolean not null default true,
  tax          boolean not null default true,
  updated_at   timestamptz not null default now()
);

-- HR fixes for one person on one day: corrected time-in/out, approved OT, paid leave, excused, day off
create table if not exists hr_days (
  employee_id     uuid not null references employees(id) on delete cascade,
  work_date       date not null,
  in_at           timestamptz,
  out_at          timestamptz,
  ot_approved_min int check (ot_approved_min between 0 and 960),
  status          text check (status in ('paid_leave', 'unpaid_leave', 'day_off', 'excused')),
  note            text,
  updated_by      uuid references profiles(id),
  updated_at      timestamptz not null default now(),
  primary key (employee_id, work_date)
);

create table if not exists hr_cash_advances (
  id          bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  released_on date not null default current_date,
  amount      numeric(12,2) not null check (amount > 0),
  per_cutoff  numeric(12,2) not null check (per_cutoff > 0),
  start_cutoff date not null,               -- last day of the first cut-off to deduct from
  purpose     text,
  created_by  uuid references profiles(id),
  created_at  timestamptz not null default now()
);

create table if not exists hr_other_deductions (
  id          bigint generated always as identity primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  cutoff_end  date not null,
  amount      numeric(12,2) not null check (amount > 0),
  label       text not null,
  created_by  uuid references profiles(id),
  created_at  timestamptz not null default now()
);

-- A cut-off's payroll. Approving it saves every line as it was and locks the cut-off.
create table if not exists hr_payroll_runs (
  cutoff_end   date primary key,           -- the 10th or the 25th
  cutoff_start date not null,
  pay_date     date not null,
  status       text not null default 'draft' check (status in ('draft', 'approved')),
  lines        jsonb,                       -- saved at approval: one object per person
  totals       jsonb,
  approved_by  uuid references profiles(id),
  approved_at  timestamptz,
  note         text
);

-- Owner and Finance only, for everything above
do $$ declare t text; begin
  foreach t in array array['hr_settings', 'hr_holidays', 'hr_pay_profiles', 'hr_days', 'hr_cash_advances', 'hr_other_deductions', 'hr_payroll_runs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "hr" on %I', t);
    execute format('create policy "hr" on %I for all using (hr_can()) with check (hr_can())', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
    execute format('revoke all on %I from anon', t);
  end loop;
end $$;
grant usage on all sequences in schema public to authenticated;

-- An approved cut-off cannot change: no edits to its days, deductions or the run itself
create or replace function hr_locked(p_day date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from hr_payroll_runs r where r.status = 'approved' and p_day between r.cutoff_start and r.cutoff_end) $$;
create or replace function hr_days_lock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if hr_locked(coalesce(new.work_date, old.work_date)) then raise exception 'That cut-off is approved and locked'; end if;
  if tg_op = 'DELETE' then return old; end if;
  new.updated_by := auth.uid(); new.updated_at := now(); return new;
end $$;
drop trigger if exists hr_days_lock on hr_days;
create trigger hr_days_lock before insert or update or delete on hr_days for each row execute function hr_days_lock();
create or replace function hr_ded_lock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if hr_locked(coalesce(new.cutoff_end, old.cutoff_end)) then raise exception 'That cut-off is approved and locked'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists hr_ded_lock on hr_other_deductions;
create trigger hr_ded_lock before insert or update or delete on hr_other_deductions for each row execute function hr_ded_lock();
create or replace function hr_run_lock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'approved' and not is_admin() then raise exception 'Only the owner can reopen an approved cut-off'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' and not is_admin() then raise exception 'Only the owner can change an approved cut-off'; end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then new.approved_by := auth.uid(); new.approved_at := now(); end if;
  return new;
end $$;
drop trigger if exists hr_run_lock on hr_payroll_runs;
create trigger hr_run_lock before insert or update or delete on hr_payroll_runs for each row execute function hr_run_lock();

-- Staff and punches for the HR desk (the clock's own tables stay closed to the app)
create or replace function hr_staff() returns table (id uuid, code text, full_name text, "position" text, active boolean, pin_set boolean)
language sql stable security definer set search_path = public as $$
  select e.id, e.code::text, e.full_name, e.position, e.active, (to_jsonb(e) ->> 'pin_set_at') is not null
  from employees e where hr_can() and (to_jsonb(e) ->> 'code') is not null order by e.code::text $$;

create or replace function hr_punches(p_from date, p_to date) returns table (employee_id uuid, punched_at timestamptz, kind text)
language sql stable security definer set search_path = public as $$
  select p.employee_id, p.punched_at, p.kind from time_punches p
  where hr_can() and p.punched_at >= (p_from::timestamp at time zone 'Asia/Manila') - interval '6 hours'
                 and p.punched_at <  ((p_to + 1)::timestamp at time zone 'Asia/Manila') + interval '12 hours'
  order by p.employee_id, p.punched_at $$;

revoke all on function hr_can(), hr_locked(date), hr_staff(), hr_punches(date, date) from public, anon;
grant execute on function hr_can(), hr_locked(date), hr_staff(), hr_punches(date, date) to authenticated;
revoke all on function hr_days_lock(), hr_ded_lock(), hr_run_lock() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_proc where proname = 'audit_trigger') then
    execute 'drop trigger if exists audit on hr_pay_profiles'; execute 'create trigger audit after insert or update or delete on hr_pay_profiles for each row execute function audit_trigger()';
    execute 'drop trigger if exists audit on hr_settings';     execute 'create trigger audit after insert or update or delete on hr_settings for each row execute function audit_trigger()';
    execute 'drop trigger if exists audit on hr_cash_advances'; execute 'create trigger audit after insert or update or delete on hr_cash_advances for each row execute function audit_trigger()';
  end if;
end $$;
