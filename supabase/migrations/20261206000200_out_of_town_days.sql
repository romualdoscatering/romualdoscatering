-- SQL 73: out-of-town catering days.
-- HR flags a person's day as out-of-town catering. That day is paid double. Overtime is paid on the base rate
-- (base hourly x the overtime premium), not on the doubled rate. There is no time clock out of town, so a flagged
-- day with no punches is paid as a full day, and HR types the overtime hours if any. Safe to run again.

create table if not exists hr_oot_days (
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  event_id    uuid references events(id) on delete set null,
  ot_min      int check (ot_min is null or ot_min between 0 and 1440),   -- overtime HR confirms for that day (counts as approved)
  note        text,
  set_by      uuid references profiles(id) default auth.uid(),
  set_at      timestamptz not null default now(),
  primary key (employee_id, day)
);

alter table hr_oot_days enable row level security;
drop policy if exists "hr" on hr_oot_days;
create policy "hr" on hr_oot_days for all using (hr_can()) with check (hr_can());
-- each person sees their own out-of-town days in My attendance
drop policy if exists "own" on hr_oot_days;
create policy "own" on hr_oot_days for select using (exists (select 1 from employees e where e.id = employee_id and e.profile_id = auth.uid()));
grant select, insert, update, delete on hr_oot_days to authenticated;
revoke all on hr_oot_days from anon;

-- An approved cut-off cannot change
create or replace function hr_oot_lock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if hr_locked(coalesce(new.day, old.day)) then raise exception 'That cut-off is approved and locked'; end if;
  if tg_op = 'DELETE' then return old; end if;
  new.set_by := auth.uid(); new.set_at := now(); return new;
end $$;
drop trigger if exists hr_oot_lock on hr_oot_days;
create trigger hr_oot_lock before insert or update or delete on hr_oot_days for each row execute function hr_oot_lock();
revoke all on function hr_oot_lock() from public, anon, authenticated;

-- Audit like the other payroll tables, when the audit trigger exists
do $$ begin
  if exists (select 1 from pg_proc where proname = 'audit_trigger') then
    execute 'drop trigger if exists audit on hr_oot_days';
    execute 'create trigger audit after insert or update or delete on hr_oot_days for each row execute function audit_trigger()';
  end if;
end $$;
