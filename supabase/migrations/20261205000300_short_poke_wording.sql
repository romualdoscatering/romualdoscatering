-- SQL 67 · Shorter, same-shape poke messages, easy to read at a glance during service:
--   "WHAT: when · who · key detail (ref)"   e.g.  Missed punch: Clyde · time out · Fri, Dec 4, 5:00 PM · "Tablet offline"
-- The "Open ... in the app" instructions are gone from the text: the app shows a button on the poke instead.
-- Only the wording changes; who gets each poke and when stays the same. Run AFTER SQL 66. Safe to run more than once.

create or replace function booking_confirmed_poke() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender uuid; k uuid; who text; msg text; t text;
  fmt_t constant text := 'FMHH12:MI AM';
begin
  if new.status <> 'confirmed' or new.confirmed_poked_at is not null or new.event_date < current_date then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'confirmed' then return new; end if;
  sender := coalesce(auth.uid(), new.updated_by, new.coordinator, new.created_by,
                     (select id from profiles where is_admin and active order by created_at limit 1));
  if sender is null then return new; end if;

  select coalesce(nullif(btrim(c.name), ''), new.title) into who from clients c where c.id = new.client_id;
  who := coalesce(who, new.title, 'Client');
  t := nullif(new.sheet->>'call', '');
  if new.kind in ('trays', 'packs') then
    msg := 'Confirmed ' || case when new.kind = 'trays' then 'trays' else 'packs' end || ': ' || to_char(new.event_date, 'Dy, Mon FMDD') || ' · ' || who
        || ' · ' || lower(coalesce(nullif(new.sheet->>'fulfil', ''), 'Pick-up')) || coalesce(' ready ' || to_char(new.serve_time, fmt_t), '')
        || coalesce(' · ' || nullif(btrim(new.venue), ''), '') || ' (' || new.ref || ')';
  else
    msg := 'Confirmed event: ' || to_char(new.event_date, 'Dy, Mon FMDD') || ' · ' || who
        || coalesce(' · ' || new.pax || ' pax', '') || coalesce(' · ' || nullif(btrim(new.event_type), ''), '')
        || coalesce(' · ' || nullif(btrim(new.venue), ''), '')
        || case when t ~ '^\d{1,2}:\d{2}' then ' · call ' || to_char(t::time, fmt_t) else '' end
        || coalesce(' · serve ' || to_char(new.serve_time, fmt_t), '')
        || ' (' || new.ref || ')';
  end if;

  insert into pokes(from_user, body, to_label, push_pending, event_id)
  values (sender, left(msg, 500), 'Whole team', true, new.id) returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> sender
  on conflict do nothing;
  update events set confirmed_poked_at = now() where id = new.id;
  return new;
end $$;

create or replace function my_punch_request(p_date date, p_kind text, p_time time, p_reason text, p_witness text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); rid bigint; k uuid; nm text; who text;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if p_kind not in ('in', 'out', 'break_out', 'break_in', 'lunch_out', 'lunch_in') then raise exception 'Choose which punch you missed'; end if;
  if p_date > (now() at time zone 'Asia/Manila')::date then raise exception 'You can only report a day that has already started'; end if;
  if p_date < (now() at time zone 'Asia/Manila')::date - 14 then raise exception 'That day is more than 2 weeks ago. Talk to HR directly.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write a short reason'; end if;
  if exists (select 1 from punch_requests where employee_id = me and work_date = p_date and kind = p_kind and status = 'pending') then
    raise exception 'You already reported this punch. HR will check it.'; end if;
  insert into punch_requests(employee_id, work_date, kind, at_time, reason, witness)
  values (me, p_date, p_kind, p_time, left(btrim(p_reason), 300), nullif(left(btrim(coalesce(p_witness, '')), 80), '')) returning id into rid;
  -- tell HR (owner + Finance) with a poke that reaches their phones
  if to_regclass('public.pokes') is not null then
    select full_name into nm from employees where id = me;
    who := 'Missed punch: ' || nm || ' · ' || case p_kind when 'in' then 'time in' when 'out' then 'time out' when 'break_out' then 'break start' when 'break_in' then 'break end'
           when 'lunch_out' then 'lunch start' else 'lunch end' end || ' · ' || to_char(p_date, 'Dy, Mon FMDD') || ', ' || to_char(p_time, 'FMHH12:MI AM') || ' · "' || left(btrim(p_reason), 120) || '"';
    insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left(who, 500), 'HR', true) returning id into k;
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active and p.id <> auth.uid()
      and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
    on conflict do nothing;
    if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  end if;
  return rid;
end $$;

create or replace function my_leave_request(p_from date, p_to date, p_kind text, p_reason text, p_half boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := my_employee(); rid bigint; k uuid; nm text; n numeric;
begin
  if me is null then raise exception 'Your app account is not linked to your name on the time clock. Ask HR to link it.'; end if;
  if p_to < p_from then raise exception 'The last day is before the first day'; end if;
  if p_from < (now() at time zone 'Asia/Manila')::date - 14 then raise exception 'That is more than 2 weeks ago. Talk to HR directly.'; end if;
  if p_to - p_from > 30 then raise exception 'For more than a month of leave, talk to HR directly.'; end if;
  if exists (select 1 from leave_requests where employee_id = me and status in ('pending', 'approved') and from_day <= p_to and to_day >= p_from) then
    raise exception 'You already have leave filed for some of those days.'; end if;
  n := case when coalesce(p_half, false) and p_from = p_to then 0.5 else (p_to - p_from + 1) end;
  insert into leave_requests(employee_id, kind, from_day, to_day, days, reason)
  values (me, p_kind, p_from, p_to, n, left(btrim(p_reason), 300)) returning id into rid;
  select full_name into nm from employees where id = me;
  insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left('Leave request: ' || nm || ' · ' || case p_kind when 'unpaid' then 'unpaid' else p_kind end || ' · ' || to_char(p_from, 'Dy, Mon FMDD') || case when p_to > p_from then ' to ' || to_char(p_to, 'Dy, Mon FMDD') else '' end
      || ' (' || trim(to_char(n, 'FM990.0')) || ' day' || case when n = 1 then '' else 's' end || ') · "' || left(btrim(p_reason), 120) || '"', 500), 'HR', true)
  returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id <> auth.uid()
    and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
  on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; end if;
  return rid;
end $$;

create or replace function hr_leave_decide(p_id bigint, p_approve boolean, p_paid boolean default true, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leave_requests; d date; who uuid; k uuid; owner uuid := auth.uid();
begin
  if not hr_can() then raise exception 'Only the owner and Finance can decide leave'; end if;
  select * into l from leave_requests where id = p_id for update;
  if l.id is null then raise exception 'Leave request not found'; end if;
  if l.status <> 'pending' then raise exception 'This request was already %', l.status; end if;
  update leave_requests set status = case when p_approve then 'approved' else 'declined' end,
         paid = case when p_approve then coalesce(p_paid, true) and l.kind <> 'unpaid' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(left(btrim(coalesce(p_note, '')), 200), '')
  where id = p_id;
  if p_approve then
    for d in select generate_series(l.from_day, l.to_day, interval '1 day')::date loop
      insert into hr_days(employee_id, work_date, status, note)
      values (l.employee_id, d, case when coalesce(p_paid, true) and l.kind <> 'unpaid' then 'paid_leave' else 'unpaid_leave' end,
              left(initcap(l.kind) || ' leave (request #' || l.id || ')', 200))
      on conflict (employee_id, work_date) do update set status = excluded.status, note = excluded.note;
      insert into sched(employee_id, day, kind, note) values (l.employee_id, d, 'off', 'Leave')
      on conflict (employee_id, day) do update set kind = 'off', start_at = null, end_at = null, note = 'Leave';
    end loop;
  end if;
  -- tell the person, if they use the app
  select profile_id into who from employees where id = l.employee_id;
  if who is not null and who <> owner then
    insert into pokes(from_user, body, to_label, push_pending) values (owner, left(case when p_approve then 'Leave approved: ' else 'Leave not approved: ' end || to_char(l.from_day, 'Dy, Mon FMDD')
        || case when l.to_day > l.from_day then ' to ' || to_char(l.to_day, 'Dy, Mon FMDD') else '' end
        || case when p_approve then case when coalesce(p_paid, true) and l.kind <> 'unpaid' then ' · paid' else ' · unpaid' end else '' end
        || coalesce(' · "' || nullif(btrim(coalesce(p_note, '')), '') || '"', ''), 500), 'Leave', true) returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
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
  perform sched_poke_editors('Time-in change: ' || nm || ' · ' || to_char(p_day, 'Dy, Mon FMDD') || ' · in ' || to_char(p_start, 'FMHH12:MI AM')
    || coalesce(' to ' || to_char(p_end, 'FMHH12:MI AM'), '') || ' · "' || left(btrim(p_reason), 120) || '"');
  return rid;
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
    insert into pokes(from_user, body, to_label, push_pending) values (auth.uid(), left(case when p_ok then 'Time-in change approved: ' else 'Time-in change not approved: ' end || to_char(r.day, 'Dy, Mon FMDD')
      || ' · in ' || to_char(r.start_at, 'FMHH12:MI AM') || case when p_ok then ' · schedule updated' else ' · keep your usual time' end, 500),
      'You', true) returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
end $$;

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
    tn := 'Swap request: ' || nm || ' · their ' || to_char(p_from_day, 'Dy, Mon FMDD') ||
          case when p_to_day <> p_from_day then ' for your ' || to_char(p_to_day, 'Dy, Mon FMDD') else '' end ||
          coalesce(' · "' || nullif(btrim(coalesce(p_note, '')), '') || '"', '');
    execute 'with p as (insert into pokes(from_user, body, to_label) values ($1, left($2, 500), $3) returning id) insert into poke_to(poke_id, user_id) select id, $4 from p'
      using auth.uid(), tn, (select full_name from employees where id = p_to_emp), them;
  end if;
  return rid;
end $$;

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
      using auth.uid(), 'Swap accepted: ' || (select full_name from employees where id = w.to_emp) || ' · schedule updated',
            (select full_name from employees where id = w.from_emp), (select profile_id from employees where id = w.from_emp);
  end if;
  return 'accepted';
end $$;

create or replace function after_check_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; k uuid; owner uuid; n int := 0; who text; ends timestamptz; nowm timestamptz := now();
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  for e in
    select ev.*, coalesce(c.name, ev.title) as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.kind = 'buffet' and ev.status in ('confirmed', 'in_prep', 'done')
      and ev.event_date between current_date - 3 and current_date
      and not exists (select 1 from event_checks x where x.event_id = ev.id)
      and (ev.check_poked_at is null or ev.check_poked2_at is null)
  loop
    ends := case
      when nullif(e.sheet->>'pull', '') ~ '^\d{1,2}:\d{2}' then (e.event_date + (e.sheet->>'pull')::time) at time zone 'Asia/Manila'
      when e.serve_time is not null then ((e.event_date + e.serve_time) at time zone 'Asia/Manila') + interval '4 hours'
      else ((e.event_date + time '18:00') at time zone 'Asia/Manila') end;
    if ends < ((e.event_date + coalesce(e.serve_time, time '00:00')) at time zone 'Asia/Manila') then ends := ends + interval '1 day'; end if;   -- pull-out after midnight
    who := e.client_name || coalesce(' · ' || nullif(btrim(e.event_type), ''), '') || ' (' || to_char(e.event_date, 'Dy, Mon FMDD') || ', ' || e.ref || ')';
    -- first reminder: 2 hours after the event ends
    if e.check_poked_at is null and nowm >= ends + interval '2 hours' then
      insert into pokes(from_user, body, to_label, push_pending, event_id)
      values (owner, left('After-event check due: ' || who || ' · guests served, leftovers, equipment, client mood', 500), 'On-call', true, e.id)
      returning id into k;
      insert into poke_to(poke_id, user_id)
      select k, p.id from profiles p where p.active and p.id <> owner and (p.id = e.coordinator
        or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'on_call'))
      on conflict do nothing;
      if not exists (select 1 from poke_to where poke_id = k) then
        insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;   -- nobody on call: the owner gets it
      end if;
      update events set check_poked_at = nowm where id = e.id; n := n + 1;
    -- second reminder: still missing at 9 AM the next day → also the managers
    elsif e.check_poked_at is not null and e.check_poked2_at is null
      and nowm >= ((e.event_date + 1 + time '09:00') at time zone 'Asia/Manila') and nowm >= ends + interval '6 hours'
      and nowm >= e.check_poked_at + interval '3 hours' then
      insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
      values (owner, left('After-event check overdue: ' || who || ' · please file it today', 500), 'On-call + managers', true, e.id, true)
      returning id into k;
      insert into poke_to(poke_id, user_id)
      select k, p.id from profiles p where p.active and p.id <> owner and (p.id = e.coordinator
        or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role in ('on_call', 'manager')))
      on conflict do nothing;
      insert into poke_to(poke_id, user_id) values (k, owner) on conflict do nothing;
      update events set check_poked2_at = nowm where id = e.id; n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function ot_alerts() returns int language plpgsql security definer set search_path = public as $$
declare r record; sh record; k uuid; owner uuid; n int := 0; blk int;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  select greatest(coalesce(nullif(s ->> 'ot_block_min', '')::int, 30), 1) into blk from hr_settings limit 1;
  blk := coalesce(blk, 30);
  for r in
    -- still clocked in: the latest in/out punch in the last 20 hours is a time-in
    select distinct on (p.employee_id) p.employee_id, p.punched_at, p.kind, e.profile_id
    from time_punches p join employees e on e.id = p.employee_id and e.active
    where p.kind in ('in', 'out') and p.punched_at > now() - interval '20 hours'
    order by p.employee_id, p.punched_at desc
  loop
    continue when r.kind <> 'in';
    sh := ot_shift(r.employee_id, (r.punched_at at time zone 'Asia/Manila')::date);
    continue when sh.shift_end is null or now() < sh.shift_end + make_interval(mins => blk);
    continue when exists (select 1 from ot_requests o where o.employee_id = r.employee_id
                          and o.work_date = (r.punched_at at time zone 'Asia/Manila')::date and o.alerted_at is not null);
    insert into ot_requests(employee_id, work_date, minutes_claimed, alerted_at)
    values (r.employee_id, (r.punched_at at time zone 'Asia/Manila')::date, sh.claim_min, now())
    on conflict (employee_id, work_date) do update set alerted_at = now(), minutes_claimed = excluded.minutes_claimed;
    if r.profile_id is not null and owner is not null then
      insert into pokes(from_user, body, to_label, push_pending, urgent)
      values (owner, 'Past your shift end: working overtime? Add the reason so it can be paid.', 'You', true, true)
      returning id into k;
      insert into poke_to(poke_id, user_id) values (k, r.profile_id) on conflict do nothing;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function hr_ot_decide(p_id bigint, p_ok boolean, p_minutes int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare o ot_requests; who uuid; k uuid; mins int;
begin
  if not hr_can() then raise exception 'Only the owner or HR can decide overtime'; end if;
  select * into o from ot_requests where id = p_id for update;
  if not found then raise exception 'Not found'; end if;
  mins := case when p_ok then greatest(0, coalesce(p_minutes, (ot_shift(o.employee_id, o.work_date)).claim_min, o.minutes_claimed, 0)) else 0 end;
  update ot_requests set status = case when p_ok then 'approved' else 'declined' end, approved_min = mins,
    hr_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now() where id = p_id;
  insert into hr_days(employee_id, work_date, ot_approved_min, updated_by, updated_at)
  values (o.employee_id, o.work_date, mins, auth.uid(), now())
  on conflict (employee_id, work_date) do update set ot_approved_min = excluded.ot_approved_min, updated_by = auth.uid(), updated_at = now();
  select profile_id into who from employees where id = o.employee_id;
  if who is not null then
    insert into pokes(from_user, body, to_label, push_pending)
    values (auth.uid(), left(case when p_ok then 'Overtime approved: ' else 'Overtime not approved: ' end || to_char(o.work_date, 'Dy, Mon FMDD')
        || case when p_ok then ' · ' || trim(to_char(mins / 60.0, 'FM990.99')) || ' h paid' else '' end
        || coalesce(' · "' || nullif(btrim(p_note), '') || '"', ''), 400), 'You', true)
    returning id into k;
    insert into poke_to(poke_id, user_id) values (k, who) on conflict do nothing;
  end if;
end $$;

create or replace function hr_activity_daily() returns int language plpgsql security definer set search_path = public as $$
declare n int; k uuid; owner uuid; items jsonb;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;
  perform set_config('request.jwt.claim.sub', owner::text, true);   -- run the check as the owner
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner, 'role', 'authenticated')::text, true);
  items := hr_activity((now() at time zone 'Asia/Manila')::date - 1, (now() at time zone 'Asia/Manila')::date);
  select count(*) into n from jsonb_array_elements(items) i where i -> 'review' = 'null'::jsonb or i -> 'review' is null;
  if n = 0 then return 0; end if;
  insert into pokes(from_user, body, to_label, push_pending)
  values (owner, 'Time clock: ' || n || ' new item' || case when n = 1 then '' else 's' end || ' to check', 'HR', true)
  returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
  on conflict do nothing;
  return n;
end $$;

create or replace function upcoming_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare e record; r record; k uuid; owner uuid; n int := 0; pl record; nowm timestamptz := now();
        tday date := (now() at time zone 'Asia/Manila')::date; serve timestamptz; who text;
begin
  select id into owner from profiles where is_admin and active order by created_at limit 1;
  if owner is null then return 0; end if;

  for e in
    select ev.*, coalesce(c.name, ev.title, 'Event') as client_name from events ev left join clients c on c.id = ev.client_id
    where ev.status in ('confirmed', 'in_prep') and ev.serve_time is not null and ev.event_date between tday and tday + 1
      and (ev.event_poked_at is null or ev.kitchen_poked_at is null)
  loop
    serve := (e.event_date + e.serve_time) at time zone 'Asia/Manila';
    who := e.client_name || ' (' || e.ref || ')';

    -- 1) Event reminder: everyone, 3 hours before serving
    if e.event_poked_at is null and nowm >= serve - interval '3 hours' and nowm < serve then
      insert into pokes(from_user, body, to_label, push_pending, event_id)
      values (owner, left('Event ' || to_char(e.serve_time, 'FMHH12:MI AM') || ': ' || e.client_name
          || coalesce(' · ' || e.pax || ' pax', '') || ' (' || e.ref || ')', 300), 'Whole team', true, e.id)
      returning id into k;
      insert into poke_to(poke_id, user_id) select k, p.id from profiles p where p.active on conflict do nothing;
      update events set event_poked_at = nowm where id = e.id; n := n + 1;
    end if;

    -- 2) Food-ready reminder: kitchen, 1 hour before the food must be ready
    if e.kitchen_poked_at is null then
      pl := event_plan(e.id);
      if pl.ready is not null and nowm >= pl.ready - interval '1 hour' and nowm < coalesce(pl.jump, serve) then
        insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
        values (owner, left('Food ready ' || to_char(pl.ready at time zone 'Asia/Manila', 'FMHH12:MI AM') || ': ' || e.client_name
            || case when pl.goes_out then ' · leave the kitchen ' || to_char(pl.jump at time zone 'Asia/Manila', 'FMHH12:MI AM')
                    else ' · pick-up ' || to_char(e.serve_time, 'FMHH12:MI AM') end
            || ' (' || e.ref || ')', 300), 'Kitchen', true, e.id, true)
        returning id into k;
        insert into poke_to(poke_id, user_id)
        select k, p.id from profiles p where p.active
          and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering'
                                      and m.role in ('chef', 'head_chef', 'rnd_chef', 'utility')))
        on conflict do nothing;
        update events set kitchen_poked_at = nowm where id = e.id; n := n + 1;
      end if;
    end if;
  end loop;

  -- 3) Restaurant reservations: 3 hours before the time in (no time in: 9 AM that day)
  for r in
    select * from reservations
    where status in ('tentative', 'confirmed') and remind_poked_at is null and res_date between tday and tday + 1
  loop
    serve := (r.res_date + coalesce(r.time_in, time '12:00')) at time zone 'Asia/Manila';
    continue when nowm < case when r.time_in is null then (r.res_date + time '09:00') at time zone 'Asia/Manila' else serve - interval '3 hours' end
               or nowm >= serve + interval '30 minutes';
    insert into pokes(from_user, body, to_label, push_pending)
    values (owner, left('Reservation ' || coalesce(to_char(r.time_in, 'FMHH12:MI AM'), 'today') || ': ' || r.guest
        || coalesce(' · ' || r.pax || ' pax', '') || ' · ' || r.area
        || case when r.status = 'tentative' then ' · not confirmed' else '' end
        || case when nullif(btrim(r.allergy), '') is not null then ' · ALLERGY: ' || r.allergy else '' end
        || ' (' || r.ref || ')', 300), 'Restaurant team', true)
    returning id into k;
    insert into poke_to(poke_id, user_id)
    select k, p.id from profiles p where p.active
      and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'restaurant')
           or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role = 'waiter'))
    on conflict do nothing;
    update reservations set remind_poked_at = nowm where id = r.id; n := n + 1;
  end loop;
  return n;
end $$;
