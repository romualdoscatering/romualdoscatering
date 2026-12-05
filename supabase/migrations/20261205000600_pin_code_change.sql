-- SQL 70: changing a staff code no longer leaves a PIN that can never work, and HR can unlock a locked-out PIN.
-- The time-clock PIN is stored scrambled together with the staff code. Before this, changing someone's code in
-- Payroll > Staff pay kept the old scrambled PIN, so the clock said "Wrong PIN" every time and locked them out.
-- Now a code change clears the PIN (the clock says "No PIN yet, ask HR"). Safe to run again.

create or replace function hr_staff_save(p_id uuid, p_name text, p_position text, p_department text, p_code text, p_hired date, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; v_code text := nullif(btrim(coalesce(p_code, '')), ''); v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_cleared boolean := false;
begin
  if not hr_can() then raise exception 'Only the owner or HR can add or edit staff'; end if;
  if length(v_name) < 3 then raise exception 'Enter the full name (surname, first name)'; end if;
  if v_code is not null and v_code !~ '^\d{3,6}$' then raise exception 'The staff code must be 3 to 6 digits'; end if;
  if v_code is not null and exists (select 1 from employees where code = v_code and id is distinct from v_id) then
    raise exception 'Code % is already used by %', v_code, (select full_name from employees where code = v_code);
  end if;
  if v_id is null then
    if exists (select 1 from employees where lower(full_name) = lower(v_name) and active) then
      raise exception '% is already on the staff list', v_name;
    end if;
    if v_code is null then
      select coalesce(max(code::int), 1000) + 1 into v_code from employees where code ~ '^\d{4}$' and code::int < 9000;
    end if;
    insert into employees(full_name, position, code, hired_on, active) values (v_name, nullif(btrim(p_position), ''), v_code, p_hired, true)
    returning id into v_id;
  else
    -- The time-clock PIN is scrambled together with the staff code, so a new code makes the old PIN unusable.
    -- Clear it so the clock says "No PIN yet, ask HR" instead of "Wrong PIN".
    select (v_code is not null and v_code is distinct from code and pin_hash is not null) into v_cleared from employees where id = v_id;
    if not found then raise exception 'Staff not found'; end if;
    update employees set full_name = v_name, position = nullif(btrim(p_position), ''), code = coalesce(v_code, code),
      hired_on = coalesce(p_hired, hired_on), active = coalesce(p_active, active),
      pin_hash     = case when v_cleared then null else pin_hash end,
      pin_set_at   = case when v_cleared then null else pin_set_at end,
      pin_fails    = case when v_cleared then 0 else pin_fails end,
      locked_until = case when v_cleared then null else locked_until end
    where id = v_id;
  end if;
  insert into hr_pay_profiles(employee_id, department, hired_on, updated_at)
  values (v_id, nullif(btrim(p_department), ''), p_hired, now())
  on conflict (employee_id) do update set department = coalesce(nullif(btrim(p_department), ''), hr_pay_profiles.department),
    hired_on = coalesce(p_hired, hr_pay_profiles.hired_on), updated_at = now();
  return jsonb_build_object('id', v_id, 'code', (select code from employees where id = v_id), 'name', v_name, 'pin_cleared', coalesce(v_cleared, false));
end $$;
revoke all on function hr_staff_save(uuid, text, text, text, text, date, boolean) from public, anon;
grant execute on function hr_staff_save(uuid, text, text, text, text, date, boolean) to authenticated;

-- Unlock without changing the PIN (for someone who mistyped 5 times and is locked for 15 minutes)
create or replace function hr_unlock_pin(p_code text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or has_role_any(array['finance']::app_role[])) then raise exception 'Only the owner or HR can unlock a PIN.'; end if;
  update employees set pin_fails = 0, locked_until = null where code = trim(p_code);
  if not found then raise exception 'No staff with that number.'; end if;
end $$;
revoke all on function hr_unlock_pin(text) from public, anon;
grant execute on function hr_unlock_pin(text) to authenticated;
