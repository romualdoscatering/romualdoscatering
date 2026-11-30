-- Kitchen stations: drinks and desserts go to their own station, apart from the hot kitchen.
-- Each POS order sent becomes one ticket per station; each station marks its own ticket Ready.
-- Run after SQL 30 and 31. Safe to run more than once.

alter table restaurant_menu add column if not exists station text not null default 'kitchen' check (station in ('kitchen', 'bar'));
-- First run only: drinks and desserts sections go to the drinks & desserts station
do $$ begin
  if not exists (select 1 from restaurant_menu where station = 'bar') then
    update restaurant_menu set station = 'bar' where section ~* '(drink|beverage|juice|coffee|tea|shake|dessert|sweet|halo)';
  end if;
end $$;

-- Ready / served is now kept per station
alter table kitchen_tickets add column if not exists station text not null default 'kitchen' check (station in ('kitchen', 'bar'));
do $$ begin
  if exists (select 1 from pg_constraint where conname = 'kitchen_tickets_pkey'
             and pg_get_constraintdef(oid) not like '%station%') then
    alter table kitchen_tickets drop constraint kitchen_tickets_pkey;
    alter table kitchen_tickets add primary key (order_id, sent_at, station);
  end if;
end $$;

create or replace function kitchen_station(p_dish uuid) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select station from restaurant_menu where dish_id = p_dish), 'kitchen') $$;

-- Board: one ticket per order, send and station
create or replace function kitchen_board(p_recent int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(mins => greatest(least(coalesce(p_recent, 30), 240), 0));
begin
  if not kitchen_can_view() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'now', now(),
    'tickets', coalesce((
      select jsonb_agg(x order by x ->> 'sent_at', x ->> 'station') from (
        select jsonb_build_object(
          'order_id', o.id, 'order_no', o.order_no, 'kind', o.kind, 'table_no', o.table_no, 'customer', o.customer, 'pax', o.pax,
          'order_note', o.note, 'status', o.status, 'sent_at', b.sent_at, 'station', b.station,
          'addon', exists (select 1 from pos_lines e where e.order_id = o.id and e.sent_at < b.sent_at and kitchen_station(e.dish_id) = b.station),
          'by', (select coalesce(nullif(p.nickname, ''), split_part(p.full_name, ' ', 1)) from profiles p where p.id = o.opened_by),
          'ready_at', t.ready_at, 'served_at', t.served_at,
          'ready_by', (select coalesce(nullif(p.nickname, ''), split_part(p.full_name, ' ', 1)) from profiles p where p.id = t.ready_by),
          'lines', (select jsonb_agg(jsonb_build_object('name', l.name, 'qty', l.qty, 'note', l.note) order by l.created_at)
                    from pos_lines l where l.order_id = o.id and l.sent_at = b.sent_at and kitchen_station(l.dish_id) = b.station)) as x
        from (select distinct order_id, sent_at, kitchen_station(dish_id) as station from pos_lines where sent_at > now() - interval '18 hours') b
        join pos_orders o on o.id = b.order_id
        left join kitchen_tickets t on t.order_id = b.order_id and t.sent_at = b.sent_at and t.station = b.station
        where o.status <> 'void' and (t.served_at is null or t.served_at > since) and (t.ready_at is null or t.ready_at > since or t.served_at is null)
      ) s), '[]'::jsonb),
    'cancels', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'order_no', o.order_no, 'kind', o.kind, 'table_no', o.table_no, 'customer', o.customer,
                                          'name', c.name, 'qty', c.qty, 'whole', c.whole, 'reason', c.reason, 'at', c.at, 'station', c.station) order by c.at)
      from kitchen_cancels c join pos_orders o on o.id = c.order_id
      where c.ack_at is null and c.at > now() - interval '18 hours'), '[]'::jsonb));
end $$;

-- Cancel notices go to the station that cooks the dish
alter table kitchen_cancels add column if not exists station text not null default 'kitchen';
create or replace function kitchen_cancel_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.sent_at is null or exists (select 1 from kitchen_tickets t where t.order_id = old.order_id and t.sent_at = old.sent_at
                                    and t.station = kitchen_station(old.dish_id) and t.served_at is not null) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from pos_orders o where o.id = old.order_id and o.status = 'open') then
      insert into kitchen_cancels(order_id, name, qty, station) values (old.order_id, old.name, old.qty, kitchen_station(old.dish_id));
    end if;
  elsif new.qty < old.qty then
    insert into kitchen_cancels(order_id, name, qty, station) values (old.order_id, old.name, old.qty - new.qty, kitchen_station(old.dish_id));
  end if;
  return null;
end $$;

create or replace function kitchen_cancel_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'open' and new.status = 'void' then
    insert into kitchen_cancels(order_id, name, qty, whole, reason, station)
    select l.order_id, l.name, l.qty, true, new.void_reason, kitchen_station(l.dish_id) from pos_lines l
    where l.order_id = new.id and l.sent_at is not null
      and not exists (select 1 from kitchen_tickets t where t.order_id = l.order_id and t.sent_at = l.sent_at and t.station = kitchen_station(l.dish_id) and t.served_at is not null);
  end if;
  return null;
end $$;

-- Ready / back to cooking / served, per station
drop function if exists kitchen_ready(uuid, timestamptz, boolean);
create or replace function kitchen_ready(p_order uuid, p_sent_at timestamptz, p_ready boolean default true, p_station text default 'kitchen') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not kitchen_can_cook() then raise exception 'Only the kitchen team or a manager can mark food ready'; end if;
  if p_station not in ('kitchen', 'bar') then raise exception 'Unknown station'; end if;
  if not exists (select 1 from pos_lines where order_id = p_order and sent_at = p_sent_at) then raise exception 'Ticket not found'; end if;
  insert into kitchen_tickets(order_id, sent_at, station, ready_at, ready_by)
  values (p_order, p_sent_at, p_station, case when p_ready then now() end, case when p_ready then auth.uid() end)
  on conflict (order_id, sent_at, station) do update
    set ready_at = case when p_ready then coalesce(kitchen_tickets.ready_at, now()) end,
        ready_by = case when p_ready then coalesce(kitchen_tickets.ready_by, auth.uid()) end,
        served_at = case when p_ready then kitchen_tickets.served_at end,
        served_by = case when p_ready then kitchen_tickets.served_by end;
end $$;

drop function if exists kitchen_served(uuid, timestamptz);
create or replace function kitchen_served(p_order uuid, p_sent_at timestamptz, p_station text default 'kitchen') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (kitchen_can_serve() or kitchen_can_cook()) then raise exception 'Not allowed'; end if;
  if p_station not in ('kitchen', 'bar') then raise exception 'Unknown station'; end if;
  insert into kitchen_tickets(order_id, sent_at, station, ready_at, ready_by, served_at, served_by)
  values (p_order, p_sent_at, p_station, now(), auth.uid(), now(), auth.uid())
  on conflict (order_id, sent_at, station) do update set served_at = now(), served_by = auth.uid(),
    ready_at = coalesce(kitchen_tickets.ready_at, now()), ready_by = coalesce(kitchen_tickets.ready_by, auth.uid());
end $$;

-- Which station makes each menu section (owner, restaurant manager, head chef)
create or replace function kitchen_set_station(p_section text, p_station text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (is_admin() or has_role('restaurant', array['manager', 'head_chef']::app_role[])) then raise exception 'Only the owner, a restaurant manager or the head chef can change this'; end if;
  if p_station not in ('kitchen', 'bar') then raise exception 'Unknown station'; end if;
  update restaurant_menu set station = p_station where section = p_section; get diagnostics n = row_count;
  return n;
end $$;

revoke all on function kitchen_station(uuid) from public, anon;
grant execute on function kitchen_station(uuid) to authenticated;
revoke all on function kitchen_board(int), kitchen_ready(uuid, timestamptz, boolean, text), kitchen_served(uuid, timestamptz, text), kitchen_set_station(text, text) from public, anon;
grant execute on function kitchen_board(int), kitchen_ready(uuid, timestamptz, boolean, text), kitchen_served(uuid, timestamptz, text), kitchen_set_station(text, text) to authenticated;
