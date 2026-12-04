-- SQL 64 · Add and edit staff from the app (Payroll → Staff pay). Owner and HR (Finance) only.
-- A new person gets the next free 4-digit staff code unless one is given, appears on the time clock's PIN list,
-- and gets a pay record with their department and hire date. Safe to run more than once.

create or replace function hr_staff_save(p_id uuid, p_name text, p_position text, p_department text, p_code text, p_hired date, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; v_code text := nullif(btrim(coalesce(p_code, '')), ''); v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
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
    update employees set full_name = v_name, position = nullif(btrim(p_position), ''), code = coalesce(v_code, code),
      hired_on = coalesce(p_hired, hired_on), active = coalesce(p_active, active)
    where id = v_id;
    if not found then raise exception 'Staff not found'; end if;
  end if;
  insert into hr_pay_profiles(employee_id, department, hired_on, updated_at)
  values (v_id, nullif(btrim(p_department), ''), p_hired, now())
  on conflict (employee_id) do update set department = coalesce(nullif(btrim(p_department), ''), hr_pay_profiles.department),
    hired_on = coalesce(p_hired, hr_pay_profiles.hired_on), updated_at = now();
  return jsonb_build_object('id', v_id, 'code', (select code from employees where id = v_id), 'name', v_name);
end $$;
revoke all on function hr_staff_save(uuid, text, text, text, text, date, boolean) from public, anon;
grant execute on function hr_staff_save(uuid, text, text, text, text, date, boolean) to authenticated;
