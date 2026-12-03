-- SQL 60: staff ask to come in at a different time on a day (event moved earlier, early prep); owner/HR/managers approve.
-- Safe to run more than once.
create table if not exists sched_time_requests (
  id          bigserial primary key,
  employee_id uuid not null references employees(id) on delete cascade,
  day         date not null,
  start_at    time not null,
  end_at      time,
  reason      text not null check (length(reason) between 3 and 300),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  asked_by    uuid references profiles(id) default auth.uid(),
  decided_by  uuid references profiles(id),
  decided_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists sched_time_requests_pending on sched_time_requests (status, day);
alter table sched_time_requests enable row level security;   -- only through the functions below

-- Poke everyone who can approve schedules (owner, Finance/HR, managers, head chef)
create or replace function sched_poke_editors(p_body text) returns void language plpgsql security definer set search_path = public as $$
declare k uuid;
begin
  if to_regclass('public.pokes') is null then return; end if;
  insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left(p_body, 500), 'Schedule', true) returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> auth.uid()
    and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role in ('finance', 'manager', 'head_chef')))
  on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
end $$;

create or replace function sched_time_request(p_day date, p_start time, p_end time, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := sched_my_emp(); rid bigint; nm text; tday date := (now() at time zone 'Asia/Manila')::date;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if p_day < tday then raise exception 'That day has passed'; end if;
  if p_day > tday + 60 then raise exception 'Choose a day within the next two months'; end if;
  if p_start is null then raise exception 'Choose the new time in'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write a short reason'; end if;
  update sched_time_requests set status = 'cancelled' where employee_id = me and day = p_day and status = 'pending';
  insert into sched_time_requests(employee_id, day, start_at, end_at, reason)
  values (me, p_day, p_start, p_end, left(btrim(p_reason), 300)) returning id into rid;
  select full_name into nm from employees where id = me;
  perform sched_poke_editors(nm || ' asks to time in at ' || to_char(p_start, 'FMHH12:MI AM')
    || coalesce(' until ' || to_char(p_end, 'FMHH12:MI AM'), '') || ' on ' || to_char(p_day, 'Dy, Mon FMDD')
    || '. Reason: ' || left(btrim(p_reason), 150) || '. Open Schedule to approve.');
  return rid;
end $$;

create or replace function sched_time_cancel(p_id bigint) returns void language sql security definer set search_path = public as $$
  update sched_time_requests set status = 'cancelled' where id = p_id and employee_id = sched_my_emp() and status = 'pending' $$;

-- Mine (last 2 weeks onward), plus everyone's pending ones for approvers
create or replace function sched_time_requests_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := sched_my_emp(); ed boolean := sched_can_edit();
begin
  if not is_active_user() then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'emp', r.employee_id, 'name', e.full_name, 'day', r.day, 'start', r.start_at, 'end', r.end_at,
      'reason', r.reason, 'status', r.status, 'mine', r.employee_id = me) order by r.day, r.id)
    from sched_time_requests r join employees e on e.id = r.employee_id
    where (r.employee_id = me and r.day >= (now() at time zone 'Asia/Manila')::date - 14 and r.status <> 'cancelled')
       or (ed and r.status = 'pending')), '[]'::jsonb);
end $$;

create or replace function sched_time_decide(p_id bigint, p_ok boolean) returns void language plpgsql security definer set search_path = public as $$
declare r sched_time_requests; who uuid; k uuid;
begin
  if not sched_can_edit() then raise exception 'Only the owner, HR or a manager can approve'; end if;
  select * into r from sched_time_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'This request was already answered'; end if;
  update sched_time_requests set status = case when p_ok then 'approved' else 'declined' end, decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_ok then
    insert into sched(employee_id, day, kind, start_at, end_at, note, updated_by)
    values (r.employee_id, r.day, 'work', r.start_at, r.end_at, 'Time changed', auth.uid())
    on conflict (employee_id, day) do update set kind = 'work', start_at = excluded.start_at, end_at = excluded.end_at, note = 'Time changed',
      updated_by = auth.uid(), updated_at = now();
  end if;
  select profile_id into who from employees where id = r.employee_id;
  if who is not null and to_regclass('public.pokes') is not null then
    insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left('Your time-in change for ' || to_char(r.day, 'Dy, Mon FMDD') || ' ('
      || to_char(r.start_at, 'FMHH12:MI AM') || ') was ' || case when p_ok then 'approved. Your schedule is updated.' else 'not approved. Keep your usual time.' end, 500),
      'You', true) returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
end $$;

revoke all on function sched_poke_editors(text) from public, anon, authenticated;
revoke all on function sched_time_request(date, time, time, text), sched_time_cancel(bigint), sched_time_requests_list(), sched_time_decide(bigint, boolean) from public, anon;
grant execute on function sched_time_request(date, time, time, text), sched_time_cancel(bigint), sched_time_requests_list(), sched_time_decide(bigint, boolean) to authenticated;
