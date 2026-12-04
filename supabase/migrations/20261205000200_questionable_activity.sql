-- SQL 66 · Questionable activity: a list for the owner and HR, per cut-off and per day, with
-- "Looks fine" and "Note / incident" on each item (saved with who and when), and a 9 AM poke with the count of new items.
-- Run AFTER SQL 65. Safe to run more than once.

create table if not exists hr_activity_reviews (
  key        text primary key,            -- which item, e.g. 'early:<employee>:<day>'
  status     text not null check (status in ('ok', 'note')),
  note       text,
  by_user    uuid references profiles(id) default auth.uid(),
  at         timestamptz not null default now()
);
alter table hr_activity_reviews enable row level security;
drop policy if exists "hr reads" on hr_activity_reviews;
create policy "hr reads" on hr_activity_reviews for select using (hr_can());

-- A punch's photo (a data:image/jpeg URL in punch_photos), or null. Tiny images (under ~1.5 KB) count as no photo:
-- they are almost always a blank or black frame.
create or replace function punch_photo_ref(p_punch bigint) returns text language sql stable security definer set search_path = public as $$
  select jpeg from punch_photos where punch_id = p_punch and length(jpeg) > 2000 $$;
revoke all on function punch_photo_ref(bigint) from public, anon, authenticated;

create or replace function hr_activity(p_from date, p_to date) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare S jsonb; grace int; brk int; nbrk int; lun int; out jsonb := '[]'; hrs numeric;
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  select coalesce(x.s, '{}') into S from hr_settings x limit 1;
  grace := coalesce(nullif(S ->> 'grace_min', '')::int, 5); brk := coalesce(nullif(S ->> 'break_min', '')::int, 15);
  nbrk := coalesce(nullif(S ->> 'breaks_per_shift', '')::int, 1); lun := coalesce(nullif(S ->> 'lunch_min', '')::int, 60);
  hrs := coalesce(nullif(S ->> 'shift_hours', '')::numeric, 9);

  create temp table if not exists _qa (key text, day date, emp uuid, kind text, level text, txt text, punch bigint, extra jsonb) on commit drop;
  truncate _qa;

  -- every punch in range with the person's day plan
  drop table if exists _p;
  create temp table _p on commit drop as
  select t.id, t.employee_id emp, t.kind, t.punched_at at_, (t.punched_at at time zone 'Asia/Manila') loc, (t.punched_at at time zone 'Asia/Manila')::date d,
         to_jsonb(t) ->> 'device_id' dev, to_jsonb(t) ->> 'no_photo_reason' npr, e.active, e.full_name,
         x.kind sk, coalesce(x.start_at, case when x.kind is null then pp.shift_start end) st, pp.rest_days
  from time_punches t join employees e on e.id = t.employee_id
  left join sched x on x.employee_id = t.employee_id and x.day = (t.punched_at at time zone 'Asia/Manila')::date
  left join hr_pay_profiles pp on pp.employee_id = t.employee_id
  where (t.punched_at at time zone 'Asia/Manila')::date between p_from and p_to;

  -- 1. no photo (punches from devices that never take photos, like a PC without a camera, are left out)
  insert into _qa select 'nophoto:' || p.emp || ':' || p.d, p.d, p.emp, 'photo', 'warn',
    case when count(*) = 1 then 'Punch with no photo: ' else count(*) || ' punches with no photo: ' end
      || string_agg(case p.kind when 'in' then 'time-in' when 'out' then 'time-out' when 'break_out' then 'break out' when 'break_in' then 'back from break'
                    when 'lunch_out' then 'lunch out' when 'lunch_in' then 'back from lunch' else p.kind end || ' ' || to_char(p.loc, 'FMHH12:MI AM'), ', ' order by p.at_)
      || coalesce(' (device said: ' || string_agg(distinct nullif(p.npr, 'no photo'), '; ') || ')', ''),
    min(p.id), null
  from _p p where punch_photo_ref(p.id) is null
    and (p.dev is null or exists (select 1 from _p q where q.dev = p.dev and punch_photo_ref(q.id) is not null))
  group by p.emp, p.d;

  -- 2. two different people on the same device within 60 seconds
  insert into _qa select 'buddy:' || a.id || ':' || b.id, a.d, b.emp, 'buddy', 'bad',
    'Punched on the same device ' || abs(round(extract(epoch from b.at_ - a.at_)))::int || ' seconds after ' || a.full_name || '. Possible buddy punching.', b.id,
    jsonb_build_object('other', a.full_name, 'other_punch', a.id)
  from _p a join _p b on a.dev is not null and a.dev = b.dev and a.emp <> b.emp and b.at_ > a.at_ and b.at_ <= a.at_ + interval '60 seconds';

  -- 3. wrong PINs / locked PIN (live counters on the staff record)
  insert into _qa select 'pin:' || e.id || ':' || coalesce(to_jsonb(e) ->> 'locked_until', to_jsonb(e) ->> 'pin_fails'), current_date, e.id, 'pin',
    case when (to_jsonb(e) ->> 'locked_until')::timestamptz > now() then 'bad' else 'warn' end,
    case when (to_jsonb(e) ->> 'locked_until')::timestamptz > now() then 'PIN locked until ' || to_char((to_jsonb(e) ->> 'locked_until')::timestamptz at time zone 'Asia/Manila', 'FMHH12:MI AM')
         else (to_jsonb(e) ->> 'pin_fails') || ' wrong PIN tries' end, null, null
  from employees e where coalesce(nullif(to_jsonb(e) ->> 'pin_fails', '')::int, 0) >= 3 or (to_jsonb(e) ->> 'locked_until')::timestamptz > now() - interval '1 day';

  -- 4. time-in on a day off, on approved leave, or while inactive
  insert into _qa select 'dayoff:' || p.id, p.d, p.emp, 'dayoff', 'warn', 'Timed in on a day off', p.id, null from _p p
  where p.kind = 'in' and (p.sk = 'off' or (p.sk is null and extract(dow from p.d)::int = any(coalesce(p.rest_days, '{}'::int[]))));
  insert into _qa select 'leave:' || p.id, p.d, p.emp, 'leave', 'warn', 'Timed in while on approved leave', p.id, null from _p p
  where p.kind = 'in' and (exists (select 1 from leave_requests l where l.employee_id = p.emp and l.status = 'approved' and p.d between l.from_day and l.to_day)
                        or exists (select 1 from hr_days h where h.employee_id = p.emp and h.work_date = p.d and h.status in ('paid_leave', 'unpaid_leave')));
  insert into _qa select 'inactive:' || p.id, p.d, p.emp, 'inactive', 'bad', 'Punched while marked inactive', p.id, null from _p p where not p.active;

  -- 5. time-in more than 60 minutes before the scheduled start; punches between midnight and 5 AM with no night shift
  insert into _qa select 'early:' || p.id, p.d, p.emp, 'early', 'warn',
    'Timed in ' || round(extract(epoch from ((p.d + p.st) - p.loc)) / 60)::int || ' minutes before the ' || to_char(p.st, 'FMHH12:MI AM') || ' start', p.id, null
  from _p p where p.kind = 'in' and p.st is not null and p.loc < (p.d + p.st) - interval '60 minutes';
  insert into _qa select 'night:' || p.id, p.d, p.emp, 'night', 'warn', 'Punch at ' || to_char(p.loc, 'FMHH12:MI AM') || ' with no night shift', p.id, null
  from _p p where p.loc::time < time '05:00' and not (p.st is not null and (p.st >= time '18:00' or p.st < time '05:00'))
    and not exists (select 1 from sched y where y.employee_id = p.emp and y.day = p.d - 1 and (y.start_at >= time '15:00'));

  -- 6. clocked in with no time-out by the next morning (9 AM)
  insert into _qa select 'noout:' || p.id, p.d, p.emp, 'noout', 'bad', 'Timed in at ' || to_char(p.loc, 'FMHH12:MI AM') || ' and never timed out', p.id, null
  from _p p where p.kind = 'in' and now() > ((p.d + 1) + time '09:00') at time zone 'Asia/Manila'
    and not exists (select 1 from time_punches o where o.employee_id = p.emp and o.kind = 'out' and o.punched_at > p.at_ and o.punched_at < p.at_ + interval '20 hours');

  -- 7. late 3 or more times in the range
  insert into _qa select 'late3:' || emp || ':' || p_from || ':' || p_to, max(d), emp, 'late', 'warn', count(*) || ' late time-ins in this period', null, null
  from (select distinct on (p.emp, p.d) p.emp, p.d, p.loc, p.st from _p p where p.kind = 'in' and p.st is not null order by p.emp, p.d, p.at_) f
  where f.loc > (f.d + f.st) + make_interval(mins => grace) group by emp having count(*) >= 3;

  -- 8. breaks / lunch longer than allowed, or never closed
  insert into _qa select 'brk:' || emp || ':' || d || ':' || k, d, emp, 'break', 'warn',
    case when open_ then (case k when 'break' then 'Break' else 'Lunch' end) || ' never closed'
         else (case k when 'break' then 'Breaks' else 'Lunch' end) || ' took ' || mins || ' minutes (allowed ' || allowed || ')' end, null, null
  from (
    select p.emp, p.d, k.k,
      sum(case when nx.at_ is not null then extract(epoch from nx.at_ - p.at_) / 60 else 0 end)::int mins,
      bool_or(nx.at_ is null) open_,
      case k.k when 'break' then brk * nbrk else lun end allowed
    from _p p
    cross join lateral (select case when p.kind = 'break_out' then 'break' when p.kind = 'lunch_out' then 'lunch' end k) k
    left join lateral (select q.at_ from _p q where q.emp = p.emp and q.at_ > p.at_ and q.at_ < p.at_ + interval '6 hours'
                         and q.kind = case k.k when 'break' then 'break_in' else 'lunch_in' end order by q.at_ limit 1) nx on true
    where k.k is not null group by p.emp, p.d, k.k) b
  where open_ or mins > allowed + 5;

  -- 9. missed-punch requests more than twice in the range
  insert into _qa select 'req:' || employee_id || ':' || p_from || ':' || p_to, max(work_date), employee_id, 'requests', 'warn',
    count(*) || ' missed-punch requests in this period', null, null
  from punch_requests where work_date between p_from and p_to group by employee_id having count(*) > 2;

  -- 10. overtime claimed with no reason
  insert into _qa select 'otnoreason:' || o.id, o.work_date, o.employee_id, 'ot', 'warn', 'Stayed past the shift with no overtime reason', null, null
  from ot_requests o where o.work_date between p_from and p_to and o.reason is null and o.status = 'pending';

  select coalesce(jsonb_agg(jsonb_build_object('key', q.key, 'day', q.day, 'emp', q.emp, 'name', e.full_name, 'code', e.code, 'kind', q.kind, 'level', q.level,
      'text', q.txt, 'punch', q.punch, 'has_photo', q.punch is not null and punch_photo_ref(q.punch) is not null, 'extra', q.extra,
      'review', (select jsonb_build_object('status', r.status, 'note', r.note, 'at', r.at,
                   'by', (select coalesce(nullif(pr.nickname, ''), pr.full_name) from profiles pr where pr.id = r.by_user))
                 from hr_activity_reviews r where r.key = q.key))
    order by q.day desc, e.full_name, q.kind), '[]'::jsonb) into out
  from _qa q join employees e on e.id = q.emp;
  return out;
end $$;

-- One punch's photo, for HR to check the face (as a data: URL or a link)
create or replace function hr_punch_photo(p_punch bigint) returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  return punch_photo_ref(p_punch);
end $$;
revoke all on function hr_punch_photo(bigint) from public, anon;
grant execute on function hr_punch_photo(bigint) to authenticated;

create or replace function hr_activity_review(p_key text, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hr_can() then raise exception 'Not allowed'; end if;
  if p_status = 'clear' then delete from hr_activity_reviews where key = p_key; return; end if;
  if p_status not in ('ok', 'note') then raise exception 'Bad status'; end if;
  if p_status = 'note' and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write the note'; end if;
  insert into hr_activity_reviews(key, status, note, by_user, at) values (p_key, p_status, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), now())
  on conflict (key) do update set status = excluded.status, note = excluded.note, by_user = auth.uid(), at = now();
end $$;

-- 9 AM: tell the owner and HR how many new (not yet reviewed) items there are from yesterday and today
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
  values (owner, 'Time clock check: ' || n || ' new item' || case when n = 1 then '' else 's' end || ' to look at (Payroll → Activity).', 'HR', true)
  returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.role = 'finance'))
  on conflict do nothing;
  return n;
end $$;

revoke all on function hr_activity(date, date), hr_activity_review(text, text, text) from public, anon;
grant execute on function hr_activity(date, date), hr_activity_review(text, text, text) to authenticated;
revoke all on function hr_activity_daily() from public, anon, authenticated;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'hr-activity-daily') then perform cron.unschedule('hr-activity-daily'); end if;
end $$;
select cron.schedule('hr-activity-daily', '0 1 * * *', $job$ select public.hr_activity_daily() $job$);   -- 1:00 UTC = 9 AM Manila
select jobname, schedule, active from cron.job where jobname = 'hr-activity-daily';
