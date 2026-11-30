-- Staff schedule: HR (Finance), managers, head chefs and the owner set who works when; everyone sees it in the app.
-- Swaps: any staff member asks any other; the swap happens when the other person accepts (no one else needs to approve).
-- Payroll reads it: a scheduled day off is not an absence, working it pays the rest-day rate, lateness uses the day's start.
-- Run after SQL 35. Safe to run more than once.

create or replace function sched_can_edit() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or has_role_any(array['finance', 'manager', 'head_chef']::app_role[]) $$;
-- The time-clock person linked to the signed-in app account
create or replace function sched_my_emp() returns uuid language sql stable security definer set search_path = public as $$
  select id from employees where profile_id = auth.uid() and active order by id limit 1 $$;

create table if not exists sched (
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  kind        text not null default 'work' check (kind in ('work', 'off')),
  start_at    time,                 -- empty = flexible (9 hours from time-in)
  end_at      time,
  note        text check (note is null or length(note) <= 80),
  updated_by  uuid references profiles(id),
  updated_at  timestamptz not null default now(),
  primary key (employee_id, day)
);
create index if not exists sched_day_idx on sched (day);
alter table sched enable row level security;
drop policy if exists "read" on sched;
create policy "read" on sched for select using (is_active_user());
drop policy if exists "edit" on sched;
create policy "edit" on sched for all using (sched_can_edit()) with check (sched_can_edit());
grant select, insert, update, delete on sched to authenticated;
revoke all on sched from anon;
create or replace function sched_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin new.updated_by := auth.uid(); new.updated_at := now(); return new; end $$;
drop trigger if exists sched_stamp on sched;
create trigger sched_stamp before insert or update on sched for each row execute function sched_stamp();

create table if not exists sched_swaps (
  id          bigint generated always as identity primary key,
  from_emp    uuid not null references employees(id) on delete cascade,
  to_emp      uuid not null references employees(id) on delete cascade,
  from_day    date not null,        -- the requester's day being swapped
  to_day      date not null,        -- the other person's day (can be the same date)
  note        text check (note is null or length(note) <= 200),
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_by  uuid references profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  check (from_emp <> to_emp)
);
alter table sched_swaps enable row level security;
drop policy if exists "read" on sched_swaps;
create policy "read" on sched_swaps for select using (sched_can_edit() or from_emp = sched_my_emp() or to_emp = sched_my_emp());
grant select on sched_swaps to authenticated;
revoke all on sched_swaps from anon;

-- What a person works on a day: the schedule if set, otherwise their usual pattern (rest days and start from Payroll > Staff pay)
create or replace function sched_cell(p_emp uuid, p_day date) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('kind', s.kind, 'start', s.start_at, 'end', s.end_at, 'note', s.note, 'set', true) from sched s where s.employee_id = p_emp and s.day = p_day),
    (select jsonb_build_object('kind', case when extract(dow from p_day)::int = any(p.rest_days) then 'off' else 'work' end, 'start', p.shift_start, 'end', null, 'note', null, 'set', false)
       from hr_pay_profiles p where p.employee_id = p_emp),
    jsonb_build_object('kind', 'work', 'start', null, 'end', null, 'note', null, 'set', false)) $$;

-- Everyone's schedule for a date range (names and positions only; no pay details)
create or replace function sched_roster(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_active_user() then raise exception 'Not allowed'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'Choose up to two months'; end if;
  return jsonb_build_object(
    'me', sched_my_emp(), 'can_edit', sched_can_edit(),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'code', (to_jsonb(e) ->> 'code'), 'name', e.full_name, 'position', e.position,
                        'dept', (select department from hr_pay_profiles where employee_id = e.id), 'linked', e.profile_id is not null) order by (to_jsonb(e) ->> 'code'))
                       from employees e where e.active and (to_jsonb(e) ->> 'code') is not null), '[]'::jsonb),
    'days', coalesce((select jsonb_object_agg(e.id::text || '|' || d::date::text, sched_cell(e.id, d::date))
                      from employees e cross join generate_series(p_from, p_to, interval '1 day') d
                      where e.active and (to_jsonb(e) ->> 'code') is not null), '{}'::jsonb),
    'swaps', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'from_emp', w.from_emp, 'to_emp', w.to_emp, 'from_day', w.from_day, 'to_day', w.to_day,
                        'note', w.note, 'status', w.status, 'created_at', w.created_at, 'decided_at', w.decided_at) order by w.created_at desc)
                       from sched_swaps w where (sched_can_edit() or w.from_emp = sched_my_emp() or w.to_emp = sched_my_emp())
                         and (w.status = 'pending' or w.created_at > now() - interval '30 days')), '[]'::jsonb));
end $$;

-- Ask a colleague to swap: my day ↔ their day
create or replace function sched_swap_request(p_to_emp uuid, p_from_day date, p_to_day date, p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := sched_my_emp(); them uuid; rid bigint; nm text; tn text;
begin
  if me is null then raise exception 'Your app account is not linked to your time-clock name yet. Ask HR to link it.'; end if;
  if p_to_emp = me then raise exception 'Choose someone else to swap with'; end if;
  if p_from_day < current_date or p_to_day < current_date then raise exception 'You can only swap days from today onwards'; end if;
  if p_to_day - p_from_day > 31 or p_from_day - p_to_day > 31 then raise exception 'The two days must be within a month of each other'; end if;
  if not exists (select 1 from employees where id = p_to_emp and active) then raise exception 'That person is not on the schedule'; end if;
  if exists (select 1 from sched_swaps where status = 'pending' and from_emp = me and to_emp = p_to_emp and from_day = p_from_day and to_day = p_to_day) then raise exception 'You already asked for this swap'; end if;
  if (sched_cell(me, p_from_day) - 'set' - 'note' = sched_cell(p_to_emp, p_from_day) - 'set' - 'note') and (sched_cell(me, p_to_day) - 'set' - 'note' = sched_cell(p_to_emp, p_to_day) - 'set' - 'note') then
    raise exception 'You both have the same schedule on those days, so there is nothing to swap';
  end if;
  insert into sched_swaps(from_emp, to_emp, from_day, to_day, note) values (me, p_to_emp, p_from_day, p_to_day, nullif(btrim(coalesce(p_note, '')), '')) returning id into rid;
  -- tell them with a poke, if their app account is linked
  select profile_id into them from employees where id = p_to_emp;
  select full_name into nm from employees where id = me;
  if them is not null and to_regclass('public.pokes') is not null then
    tn := 'Schedule swap request from ' || nm || ': ' || to_char(p_from_day, 'Dy Mon DD') ||
          case when p_to_day <> p_from_day then ' for your ' || to_char(p_to_day, 'Dy Mon DD') else '' end ||
          '. Open My schedule to accept or decline.' || coalesce(' Note: ' || nullif(btrim(coalesce(p_note, '')), ''), '');
    execute 'with p as (insert into pokes(from_user, body, to_label) values ($1, left($2, 500), $3) returning id) insert into poke_to(poke_id, user_id) select id, $4 from p'
      using auth.uid(), tn, (select full_name from employees where id = p_to_emp), them;
  end if;
  return rid;
end $$;

-- The other person accepts (the swap is applied at once) or declines; the requester can cancel
create or replace function sched_swap_answer(p_id bigint, p_answer text) returns text
language plpgsql security definer set search_path = public as $$
declare w sched_swaps; me uuid := sched_my_emp(); d date; a jsonb; b jsonb; who uuid;
begin
  select * into w from sched_swaps where id = p_id for update;
  if w.id is null then raise exception 'Swap request not found'; end if;
  if w.status <> 'pending' then raise exception 'This request was already %', w.status; end if;
  if p_answer = 'cancel' then
    if w.from_emp is distinct from me and not sched_can_edit() then raise exception 'Only the person who asked can cancel'; end if;
    update sched_swaps set status = 'cancelled', decided_at = now() where id = p_id; return 'cancelled';
  end if;
  if w.to_emp is distinct from me then raise exception 'Only the person asked can accept or decline'; end if;
  if p_answer = 'decline' then update sched_swaps set status = 'declined', decided_at = now() where id = p_id; return 'declined'; end if;
  if p_answer <> 'accept' then raise exception 'Unknown answer'; end if;
  if least(w.from_day, w.to_day) < current_date then raise exception 'One of the days has passed'; end if;
  -- exchange the two people's schedule on each day involved
  foreach d in array (select array_agg(distinct x) from unnest(array[w.from_day, w.to_day]) x) loop
    a := sched_cell(w.from_emp, d); b := sched_cell(w.to_emp, d);
    foreach who in array array[w.from_emp, w.to_emp] loop
      insert into sched(employee_id, day, kind, start_at, end_at, note)
      select who, d, x ->> 'kind', (x ->> 'start')::time, (x ->> 'end')::time, 'Swapped'
      from (select case when who = w.from_emp then b else a end as x) z
      on conflict (employee_id, day) do update set kind = excluded.kind, start_at = excluded.start_at, end_at = excluded.end_at, note = 'Swapped';
    end loop;
  end loop;
  update sched_swaps set status = 'accepted', decided_at = now() where id = p_id;
  -- tell the requester
  if to_regclass('public.pokes') is not null and (select profile_id from employees where id = w.from_emp) is not null then
    execute 'with p as (insert into pokes(from_user, body, to_label) values ($1, $2, $3) returning id) insert into poke_to(poke_id, user_id) select id, $4 from p'
      using auth.uid(), 'Your schedule swap was accepted by ' || (select full_name from employees where id = w.to_emp) || '. Your schedule is updated.',
            (select full_name from employees where id = w.from_emp), (select profile_id from employees where id = w.from_emp);
  end if;
  return 'accepted';
end $$;

-- HR links a time-clock person to their app account, so they see their own schedule and can swap
create or replace function sched_link(p_emp uuid, p_profile uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not (is_admin() or has_role_any(array['finance']::app_role[])) then raise exception 'Only the owner or Finance can link accounts'; end if;
  if p_profile is not null and exists (select 1 from employees where profile_id = p_profile and id <> p_emp) then raise exception 'That app account is already linked to someone else'; end if;
  update employees set profile_id = p_profile where id = p_emp;
end $$;
create or replace function sched_accounts() returns table (id uuid, full_name text, username text) language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, split_part((select email from auth.users u where u.id = p.id), '@', 1)
  from profiles p where (is_admin() or has_role_any(array['finance']::app_role[])) and coalesce(p.active, true) order by p.full_name $$;

revoke all on function sched_can_edit(), sched_my_emp(), sched_cell(uuid, date), sched_roster(date, date), sched_swap_request(uuid, date, date, text), sched_swap_answer(bigint, text), sched_link(uuid, uuid), sched_accounts() from public, anon;
grant execute on function sched_can_edit(), sched_my_emp(), sched_cell(uuid, date), sched_roster(date, date), sched_swap_request(uuid, date, date, text), sched_swap_answer(bigint, text), sched_link(uuid, uuid), sched_accounts() to authenticated;
revoke all on function sched_stamp() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_proc where proname = 'audit_trigger') then
    execute 'drop trigger if exists audit on sched'; execute 'create trigger audit after insert or update or delete on sched for each row execute function audit_trigger()';
    execute 'drop trigger if exists audit on sched_swaps'; execute 'create trigger audit after insert or update or delete on sched_swaps for each row execute function audit_trigger()';
  end if;
end $$;

-- Payroll's staff list also says which app account each person is linked to
drop function if exists hr_staff();
create or replace function hr_staff() returns table (id uuid, code text, full_name text, "position" text, active boolean, pin_set boolean, profile_id uuid, account text)
language sql stable security definer set search_path = public as $$
  select e.id, (to_jsonb(e) ->> 'code'), e.full_name, e.position, e.active, (to_jsonb(e) ->> 'pin_set_at') is not null, e.profile_id,
         (select p.full_name from profiles p where p.id = e.profile_id)
  from employees e where hr_can() and (to_jsonb(e) ->> 'code') is not null order by (to_jsonb(e) ->> 'code') $$;
revoke all on function hr_staff() from public, anon;
grant execute on function hr_staff() to authenticated;
