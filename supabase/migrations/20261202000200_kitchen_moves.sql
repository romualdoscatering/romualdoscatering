-- SQL 50 · Kitchen stocks: every pull-out has a reason (wastage, staff meal, complimentary, sent to a catering event)
-- and food can come back from catering. Each entry is valued at the dish's cost per portion
-- (recipe cost when the recipe is costed, otherwise an estimate of one third of the menu price).
-- The Pull-out number in the daily count becomes the total of these entries (food from catering counts as minus).

create table if not exists kitchen_moves (
  id           bigint generated always as identity primary key,
  count_date   date not null,
  dish_id      uuid not null references dishes(id),
  qty          numeric(8,2) not null check (qty > 0),
  kind         text not null check (kind in ('waste', 'staff_meal', 'comp', 'to_catering', 'from_catering', 'other')),
  reason       text,                                   -- for wastage: spoiled, burnt, returned, dropped, other
  event_id     uuid references events(id) on delete set null,
  note         text,
  unit_cost    numeric(10,2),
  cost_est     boolean not null default false,         -- true when the cost is the price estimate, not the recipe
  logged_by    uuid references profiles(id) default auth.uid(),
  logged_at    timestamptz not null default now(),
  checked_by   uuid references profiles(id),           -- manager check of the day's wastage
  checked_at   timestamptz
);
create index if not exists kitchen_moves_day on kitchen_moves(count_date, dish_id);
create index if not exists kitchen_moves_event on kitchen_moves(event_id) where event_id is not null;

-- Cost per portion: costed recipe ÷ servings, else a third of the restaurant price
create or replace function dish_portion_cost(p_dish uuid, out cost numeric, out est boolean)
language sql stable security definer set search_path = public as $$
  with rc as (select sum(l.qty * coalesce(i.last_cost, 0)) / nullif(max(r.batch_serves), 0) c
              from recipes r join recipe_lines l on l.dish_id = r.dish_id join items i on i.id = l.item_id where r.dish_id = p_dish)
  select coalesce(round((select c from rc), 2), round((select price from restaurant_menu where dish_id = p_dish) / 3, 2)),
         (select c from rc) is null
$$;

create or replace function kitchen_moves_before() returns trigger language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'INSERT' then
    select * into c from dish_portion_cost(new.dish_id); new.unit_cost := c.cost; new.cost_est := coalesce(c.est, true);
    new.logged_by := coalesce(new.logged_by, auth.uid()); new.logged_at := now();
  end if;
  if new.kind in ('to_catering', 'from_catering') and new.event_id is null then raise exception 'Choose the catering event'; end if;
  return new;
end $$;
drop trigger if exists before_move on kitchen_moves;
create trigger before_move before insert or update on kitchen_moves for each row execute function kitchen_moves_before();

-- Keep the day's Pull-out equal to the entries (out minus what came back from catering)
create or replace function kitchen_moves_sync() returns trigger language plpgsql security definer set search_path = public as $$
declare d date := coalesce(new.count_date, old.count_date); di uuid := coalesce(new.dish_id, old.dish_id); tot numeric;
begin
  select coalesce(sum(case when kind = 'from_catering' then -qty else qty end), 0) into tot from kitchen_moves where count_date = d and dish_id = di;
  update dish_day_counts set pulled_out = tot, updated_at = now() where count_date = d and dish_id = di;
  if not found then
    insert into dish_day_counts(count_date, dish_id, beginning, pulled_out)
    values (d, di, coalesce((select x.ending from dish_day_counts x where x.dish_id = di and x.count_date < d order by x.count_date desc limit 1), 0), tot);
    insert into kitchen_days(count_date) values (d) on conflict do nothing;
  end if;
  return null;
end $$;
drop trigger if exists sync_move on kitchen_moves;
create trigger sync_move after insert or update or delete on kitchen_moves for each row execute function kitchen_moves_sync();

-- Pull-outs typed before this update keep their number, as "Other (before reasons)"
insert into kitchen_moves(count_date, dish_id, qty, kind, reason, note)
select c.count_date, c.dish_id, c.pulled_out, 'other', null, coalesce(c.note, 'Pull-out before reasons were added')
from dish_day_counts c
where c.pulled_out > 0 and not exists (select 1 from kitchen_moves m where m.count_date = c.count_date and m.dish_id = c.dish_id);

-- Manager check of a day's wastage
create or replace function kitchen_waste_check(p_date date) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (is_admin() or has_role('restaurant', array['manager']::app_role[])) then raise exception 'Only a manager can check the wastage'; end if;
  update kitchen_moves set checked_by = auth.uid(), checked_at = now() where count_date = p_date and kind = 'waste' and checked_by is null;
  get diagnostics n = row_count; return n;
end $$;

alter table kitchen_moves enable row level security;
drop policy if exists "read" on kitchen_moves;   create policy "read" on kitchen_moves for select using (member_of('restaurant') or member_of('catering'));
drop policy if exists "add" on kitchen_moves;    create policy "add" on kitchen_moves for insert with check (member_of('restaurant') or has_role('catering', array['manager', 'event_specialist', 'coordinator', 'head_chef', 'chef']::app_role[]));
drop policy if exists "remove" on kitchen_moves; create policy "remove" on kitchen_moves for delete
  using (is_admin() or has_role('restaurant', array['manager']::app_role[]) or (logged_by = auth.uid() and count_date >= (now() at time zone 'Asia/Manila')::date - 1));
grant select, insert, delete on kitchen_moves to authenticated;
grant execute on function dish_portion_cost(uuid), kitchen_waste_check(date) to authenticated;
revoke execute on function dish_portion_cost(uuid), kitchen_waste_check(date) from anon;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = 'kitchen_moves'::regclass) then
    create trigger audit after insert or update or delete on kitchen_moves for each row execute function audit_trigger();
  end if;
end $$;
