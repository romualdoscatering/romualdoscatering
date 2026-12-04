-- SQL 69: 15-minute grace period on time-ins, and a heads-up to the staff member when they come in late
-- Within the grace: no late minutes on payroll, but they get a poke (and the clock says so).
-- Past the grace: the minutes count as late from the start time, as before, and they get a poke too.
-- Safe to run again.

update hr_settings set s = s || jsonb_build_object('grace_min', 15) where id = 1;

-- How late a time-in is against that day's start (schedule first, else the usual shift start).
-- Only the first time-in of the day counts. Returns null when there is no start time or it isn't late.
create or replace function punch_late(p_emp uuid, p_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare dd date := (p_at at time zone 'Asia/Manila')::date; st time; g int; m int;
begin
  if exists (select 1 from time_punches where employee_id = p_emp and kind = 'in'
             and (punched_at at time zone 'Asia/Manila')::date = dd and punched_at < p_at) then return null; end if;
  select case when x.kind = 'off' then null else x.start_at end into st from sched x where x.employee_id = p_emp and x.day = dd;
  if st is null and not exists (select 1 from sched x where x.employee_id = p_emp and x.day = dd) then
    select shift_start into st from hr_pay_profiles where employee_id = p_emp;
  end if;
  if st is null then return null; end if;
  m := floor(extract(epoch from (p_at - ((dd + st) at time zone 'Asia/Manila'))) / 60)::int;
  if m < 1 or m > 600 then return null; end if;
  select coalesce(nullif(s ->> 'grace_min', '')::int, 0) into g from hr_settings limit 1;
  return jsonb_build_object('late_min', m, 'grace_min', coalesce(g, 0), 'start', to_char(st, 'FMHH12:MI AM'),
                            'in_grace', m <= coalesce(g, 0));
end $$;
revoke all on function punch_late(uuid, timestamptz) from public, anon, authenticated;

-- The poke, sent when a time-in is saved (clock, offline sync or an approved fix). Never blocks the punch.
create or replace function punch_late_poke() returns trigger
language plpgsql security definer set search_path = public as $$
declare L jsonb; who uuid; owner uuid; k uuid; msg text; tin text;
begin
  if new.kind <> 'in' or new.punched_at < now() - interval '36 hours' then return new; end if;
  begin
    L := punch_late(new.employee_id, new.punched_at);
    if L is null then return new; end if;
    select profile_id into who from employees where id = new.employee_id;
    select id into owner from profiles where is_admin and active order by created_at limit 1;
    if who is null or owner is null then return new; end if;
    tin := to_char(new.punched_at at time zone 'Asia/Manila', 'FMHH12:MI AM');
    msg := case when (L ->> 'in_grace')::boolean
      then 'Late ' || (L ->> 'late_min') || ' min, within grace: in ' || tin || ', start ' || (L ->> 'start')
           || ' · no deduction this time. Past ' || (L ->> 'grace_min') || ' min counts as late.'
      else 'Late ' || (L ->> 'late_min') || ' min: in ' || tin || ', start ' || (L ->> 'start')
           || ' · counted as late on payroll. Wrong start time? Tell HR.' end;
    insert into pokes(from_user, body, to_label, push_pending) values (owner, msg, 'You', true) returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  exception when others then
    raise warning 'late poke skipped: %', sqlerrm;
  end;
  return new;
end $$;

drop trigger if exists punch_late_poke on time_punches;
create trigger punch_late_poke after insert on time_punches for each row execute function punch_late_poke();

-- The clock: same punch as before, plus how late a time-in was so the screen can say it
CREATE OR REPLACE FUNCTION public.kiosk_punch(p_code text, p_pin_hash text, p_kind text, p_client_id uuid, p_client_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_offline boolean DEFAULT false, p_photo text DEFAULT NULL::text, p_no_photo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d uuid; c jsonb; emp uuid; st jsonb; at timestamptz; pid bigint; existing bigint;
begin
  d := kiosk_require_device();
  if p_client_id is null then raise exception 'A punch needs its id from the device.'; end if;
  select id into existing from time_punches where client_id = p_client_id;
  if existing is not null then return jsonb_build_object('ok', true, 'duplicate', true, 'id', existing); end if;
  c := kiosk_check_pin(p_code, p_pin_hash);
  if c ? 'error' then return c; end if;
  emp := (c ->> 'id')::uuid;
  if p_kind not in ('in', 'break_out', 'break_in', 'lunch_out', 'lunch_in', 'out') then raise exception 'Unknown punch.'; end if;
  if coalesce(p_offline, false) then
    -- trust the device clock only within reason
    if p_client_at is null or p_client_at > now() + interval '5 minutes' or p_client_at < now() - interval '72 hours' then
      return jsonb_build_object('error', 'OFFLINE_TIME');
    end if;
    at := least(p_client_at, now());
  else
    st := kiosk_state(emp);
    if not (st -> 'actions') ? p_kind then return jsonb_build_object('error', 'NOT_ALLOWED'); end if;
    at := now();
  end if;
  insert into time_punches(employee_id, punched_at, kind, source, device_id, client_id, client_at, offline, no_photo_reason)
  values (emp, at, p_kind, 'kiosk', d, p_client_id, p_client_at, coalesce(p_offline, false),
          case when p_photo is null then coalesce(nullif(trim(p_no_photo), ''), 'no photo') end)
  returning id into pid;
  if p_photo is not null and p_photo like 'data:image/jpeg;base64,%' and length(p_photo) < 200000 then
    insert into punch_photos(punch_id, jpeg) values (pid, p_photo);
  end if;
  return kiosk_state(emp) || jsonb_build_object('ok', true, 'punch_id', pid, 'name', c ->> 'name', 'kind', p_kind, 'at', at)
    || case when p_kind = 'in' then coalesce(punch_late(emp, at), '{}') else '{}' end;
end $function$
;

select s ->> 'grace_min' as grace_minutes from hr_settings where id = 1;
