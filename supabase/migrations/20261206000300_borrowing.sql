-- SQL 74: borrowing cooked dishes between the restaurant and catering (both ways), plus two daily reminders.
--  * A kitchen asks to borrow a dish. The other kitchen sets it aside (or says no), then marks it handed over.
--    Handing over records the move on the restaurant's kitchen count, so its numbers stay right.
--  * 2 PM: the restaurant storekeeper and manager are poked if today's kitchen count isn't saved.
--  * 3 PM: borrow check 3 days and 1 day before each confirmed catering event (both kitchens' leads),
--    and the other way: a restaurant dish that is out or low while catering cooks it today or tomorrow.
-- Safe to run again.

-- Handing over from catering to the restaurant needs no event
create or replace function kitchen_moves_before() returns trigger language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'INSERT' then
    select * into c from dish_portion_cost(new.dish_id); new.unit_cost := c.cost; new.cost_est := coalesce(c.est, true);
    new.logged_by := coalesce(new.logged_by, auth.uid()); new.logged_at := now();
  end if;
  if new.kind = 'to_catering' and new.event_id is null then raise exception 'Choose the catering event'; end if;
  return new;
end $$;

create table if not exists dish_borrows (
  id          bigint generated always as identity primary key,
  lender      workspace not null check (lender in ('restaurant', 'catering')),
  dish_id     uuid not null references dishes(id),
  qty         numeric(8,2) not null check (qty > 0),
  needed_on   date not null,
  event_id    uuid references events(id) on delete set null,
  note        text,
  status      text not null default 'asked' check (status in ('asked', 'set_aside', 'declined', 'handed_over', 'cancelled')),
  answer_note text,
  handed_qty  numeric(8,2),
  asked_by    uuid references profiles(id) default auth.uid(),
  asked_at    timestamptz not null default now(),
  answered_by uuid references profiles(id),
  answered_at timestamptz,
  handed_by   uuid references profiles(id),
  handed_at   timestamptz,
  move_id     bigint references kitchen_moves(id) on delete set null
);
create index if not exists dish_borrows_open on dish_borrows(status, needed_on);

alter table dish_borrows enable row level security;
drop policy if exists "read" on dish_borrows;
create policy "read" on dish_borrows for select using (is_admin() or member_of('restaurant') or member_of('catering'));
grant select on dish_borrows to authenticated;
revoke all on dish_borrows from anon;

-- Who runs each kitchen (they get the borrow pokes); the owner only if nobody else is set up
create or replace function kitchen_leads(w workspace) returns setof uuid language sql stable security definer set search_path = public as $$
  with l as (
    select distinct m.user_id from memberships m join profiles p on p.id = m.user_id
    where p.active and m.ws = w
      and m.role in ('manager', 'head_chef', 'chef', 'storekeeper'))
  select user_id from l
  union all
  select id from profiles where is_admin and active and not exists (select 1 from l)
$$;
revoke all on function kitchen_leads(workspace) from public, anon, authenticated;

create or replace function borrow_poke(p_to uuid[], p_body text, p_label text, p_event uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k uuid; frm uuid := coalesce(auth.uid(), (select id from profiles where is_admin and active order by created_at limit 1));
begin
  if frm is null or coalesce(array_length(p_to, 1), 0) = 0 then return; end if;
  insert into pokes(from_user, body, to_label, push_pending, event_id) values (frm, p_body, p_label, true, p_event) returning id into k;
  insert into poke_to(poke_id, user_id) select k, u from unnest(p_to) u where u is distinct from auth.uid() on conflict do nothing;
end $$;
revoke all on function borrow_poke(uuid[], text, text, uuid) from public, anon, authenticated;

create or replace function borrow_label(w workspace) returns text language sql immutable as $$
  select case when w = 'restaurant' then 'Restaurant' else 'Catering' end $$;

-- Ask to borrow from the other kitchen
create or replace function borrow_ask(p_lender workspace, p_dish uuid, p_qty numeric, p_needed date, p_event uuid, p_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare me workspace := case when p_lender = 'restaurant' then 'catering' else 'restaurant' end; v bigint; dn text; ev record;
begin
  if not (is_admin() or member_of(me)) then raise exception 'Only the % team can ask for this.', lower(borrow_label(me)); end if;
  if p_lender = 'restaurant' and p_event is null then raise exception 'Choose the catering event this is for.'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'How many portions?'; end if;
  insert into dish_borrows(lender, dish_id, qty, needed_on, event_id, note)
  values (p_lender, p_dish, p_qty, p_needed, p_event, nullif(btrim(coalesce(p_note, '')), '')) returning id into v;
  select name into dn from dishes where id = p_dish;
  select ref into ev from events where id = p_event;
  perform borrow_poke(array(select kitchen_leads(p_lender)),
    'Borrow request: ' || dn || ' × ' || trim(to_char(p_qty, 'FM999990.##')) || ' for ' || to_char(p_needed, 'Dy Mon DD')
      || ' · ' || borrow_label(me) || ' asks' || coalesce(' · ' || nullif(btrim(coalesce(p_note, '')), ''), '') || coalesce(' (' || ev.ref || ')', ''),
    borrow_label(p_lender) || ' kitchen', p_event);
  return v;
end $$;

-- The lending kitchen answers: set it aside, or say no
create or replace function borrow_answer(p_id bigint, p_yes boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare b dish_borrows; dn text;
begin
  select * into b from dish_borrows where id = p_id for update;
  if b.id is null then raise exception 'Request not found'; end if;
  if not (is_admin() or member_of(b.lender)) then raise exception 'Only the % team can answer this.', lower(borrow_label(b.lender)); end if;
  if b.status not in ('asked', 'set_aside') then raise exception 'This request is already %.', replace(b.status, '_', ' '); end if;
  update dish_borrows set status = case when p_yes then 'set_aside' else 'declined' end, answer_note = nullif(btrim(coalesce(p_note, '')), ''),
    answered_by = auth.uid(), answered_at = now() where id = p_id;
  select name into dn from dishes where id = b.dish_id;
  perform borrow_poke(array[b.asked_by],
    case when p_yes then 'Set aside: ' else 'Cannot lend: ' end || dn || ' × ' || trim(to_char(b.qty, 'FM999990.##')) || ' for ' || to_char(b.needed_on, 'Dy Mon DD')
      || ' · ' || borrow_label(b.lender) || coalesce(' · ' || nullif(btrim(coalesce(p_note, '')), ''), ''),
    'You', b.event_id);
end $$;

-- The lending kitchen hands it over: recorded on the restaurant's count for today
create or replace function borrow_handover(p_id bigint, p_qty numeric) returns void
language plpgsql security definer set search_path = public as $$
declare b dish_borrows; q numeric; m bigint; dn text;
begin
  select * into b from dish_borrows where id = p_id for update;
  if b.id is null then raise exception 'Request not found'; end if;
  if not (is_admin() or member_of(b.lender)) then raise exception 'Only the % team can hand this over.', lower(borrow_label(b.lender)); end if;
  if b.status not in ('asked', 'set_aside') then raise exception 'This request is already %.', replace(b.status, '_', ' '); end if;
  q := coalesce(nullif(p_qty, 0), b.qty);
  insert into kitchen_moves(count_date, dish_id, qty, kind, event_id, note)
  values ((now() at time zone 'Asia/Manila')::date, b.dish_id, q, case when b.lender = 'restaurant' then 'to_catering' else 'from_catering' end,
          b.event_id, 'Borrowed (request #' || b.id || ')')
  returning id into m;
  update dish_borrows set status = 'handed_over', handed_qty = q, handed_by = auth.uid(), handed_at = now(), move_id = m,
    answered_by = coalesce(answered_by, auth.uid()), answered_at = coalesce(answered_at, now()) where id = p_id;
  select name into dn from dishes where id = b.dish_id;
  perform borrow_poke(array[b.asked_by], 'Handed over: ' || dn || ' × ' || trim(to_char(q, 'FM999990.##')) || ' · from ' || borrow_label(b.lender), 'You', b.event_id);
end $$;

-- The asker withdraws a request that isn't handed over yet
create or replace function borrow_cancel(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b dish_borrows;
begin
  select * into b from dish_borrows where id = p_id for update;
  if b.id is null then raise exception 'Request not found'; end if;
  if not (is_admin() or b.asked_by = auth.uid() or member_of(case when b.lender = 'restaurant' then 'catering'::workspace else 'restaurant'::workspace end)) then
    raise exception 'Only the kitchen that asked can cancel this.'; end if;
  if b.status in ('handed_over', 'cancelled') then raise exception 'This request is already %.', replace(b.status, '_', ' '); end if;
  update dish_borrows set status = 'cancelled' where id = p_id;
end $$;

revoke all on function borrow_ask(workspace, uuid, numeric, date, uuid, text), borrow_answer(bigint, boolean, text),
  borrow_handover(bigint, numeric), borrow_cancel(bigint) from public, anon;
grant execute on function borrow_ask(workspace, uuid, numeric, date, uuid, text), borrow_answer(bigint, boolean, text),
  borrow_handover(bigint, numeric), borrow_cancel(bigint) to authenticated;

-- Restaurant dishes on a catering event (picked from the list, or typed with the same name), with the latest count
create or replace function borrow_dishes(p_event uuid)
returns table (dish_id uuid, name text, typed_as text, qty numeric, has numeric, counted_on date, min_level numeric)
language sql stable security definer set search_path = public as $$
  with l as (
    select m.dish_id, null::text as typed_as, m.qty from event_menu m
    join restaurant_menu rm on rm.dish_id = m.dish_id and rm.active where m.event_id = p_event
    union
    select rm.dish_id, m.custom_name, m.qty from event_menu m join restaurant_menu rm on rm.active join dishes d on d.id = rm.dish_id
    where m.event_id = p_event and m.dish_id is null and m.custom_name is not null
      and (' ' || lower(regexp_replace(m.custom_name, '[^[:alnum:] ]', ' ', 'g')) || ' ') like ('% ' || lower(regexp_replace(d.name, '[^[:alnum:] ]', ' ', 'g')) || ' %'))
  select l.dish_id, d.name, l.typed_as, l.qty, lc.ending, lc.count_date, rm.min_level
  from l join dishes d on d.id = l.dish_id join restaurant_menu rm on rm.dish_id = l.dish_id
  left join lateral (select c.ending, c.count_date from dish_day_counts c where c.dish_id = l.dish_id order by c.count_date desc limit 1) lc on true
  order by d.name
$$;
revoke all on function borrow_dishes(uuid) from public, anon;
grant execute on function borrow_dishes(uuid) to authenticated;

-- 2 PM: today's kitchen count not saved yet
create or replace function kitchen_count_reminder() returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date; who uuid[];
begin
  if exists (select 1 from kitchen_days where count_date = d and saved_by is not null) then return 0; end if;
  who := array(select distinct m.user_id from memberships m join profiles p on p.id = m.user_id
               where p.active and m.ws = 'restaurant' and m.role in ('storekeeper', 'manager'));
  if coalesce(array_length(who, 1), 0) = 0 then who := array(select kitchen_leads('restaurant')); end if;
  perform borrow_poke(who, 'Kitchen count not saved: ' || to_char(d, 'Dy Mon DD') || ' · save it in Kitchen stocks so catering can see what can be borrowed.', 'Restaurant kitchen', null);
  return 1;
end $$;

-- 3 PM: borrow check before catering events, and the other way round
create or replace function borrow_check() returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date; e record; r record; lines text; n int := 0; who uuid[]; age int;
begin
  who := array(select kitchen_leads('catering') union select kitchen_leads('restaurant'));
  -- catering events 3 days and 1 day away
  for e in select ev.* from events ev where ev.event_date in (d + 1, d + 3) and ev.status in ('confirmed', 'in_prep') order by ev.event_date, ev.serve_time loop
    lines := null;
    for r in select * from borrow_dishes(e.id) loop
      age := d - r.counted_on;
      lines := coalesce(lines || ' · ', '') || r.name || ': ' ||
        case when r.counted_on is null then 'never counted'
             when r.has <= 0 then 'restaurant has none'
             else 'restaurant has ' || trim(to_char(r.has, 'FM999990.##')) || case when r.has < coalesce(r.min_level, 0) then ' (low)' else '' end end ||
        case when age > 1 then ' (count is ' || age || ' days old)' else '' end;
    end loop;
    if lines is null then continue; end if;
    perform borrow_poke(who, 'Borrow check ' || to_char(e.event_date, 'Dy Mon DD') || ': ' || lines
      || ' · cook, buy, or ask to borrow in the app (' || e.ref || ')', 'Kitchens', e.id);
    n := n + 1;
  end loop;
  -- the other way: restaurant is out or low on a dish catering cooks today or tomorrow
  for r in
    with lc as (select distinct on (c.dish_id) c.dish_id, c.ending, c.count_date from dish_day_counts c order by c.dish_id, c.count_date desc)
    select d2.name, lc.ending, string_agg(distinct ev.ref, ', ') refs
    from lc join restaurant_menu rm on rm.dish_id = lc.dish_id and rm.active join dishes d2 on d2.id = lc.dish_id
    join event_menu m on m.dish_id = lc.dish_id join events ev on ev.id = m.event_id
    where lc.count_date >= d - 1 and lc.ending < greatest(coalesce(rm.min_level, 0), 0.01)
      and ev.event_date in (d, d + 1) and ev.status in ('confirmed', 'in_prep')
    group by d2.name, lc.ending
  loop
    perform borrow_poke(who, 'Restaurant low on ' || r.name || ': ' || case when r.ending <= 0 then 'none left' else trim(to_char(r.ending, 'FM999990.##')) || ' left' end
      || ' · catering cooks it for ' || r.refs || '. Ask catering to cook extra (Borrowing in the app).', 'Kitchens', null);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function kitchen_count_reminder(), borrow_check() from public, anon, authenticated;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'kitchen-count-reminder') then perform cron.unschedule('kitchen-count-reminder'); end if;
  if exists (select 1 from cron.job where jobname = 'borrow-check') then perform cron.unschedule('borrow-check'); end if;
end $$;
select cron.schedule('kitchen-count-reminder', '0 6 * * *', $job$ select public.kitchen_count_reminder() $job$);   -- 6:00 UTC = 2 PM Manila
select cron.schedule('borrow-check', '0 7 * * *', $job$ select public.borrow_check() $job$);                         -- 7:00 UTC = 3 PM Manila
select jobname, schedule, active from cron.job where jobname in ('kitchen-count-reminder', 'borrow-check');
