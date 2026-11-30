-- SQL 45 · POS hold & fire, and split check.
-- Hold: a dish stays on the order but Send skips it; Fire sends the held dishes when the table is ready.
-- Split check: move dishes (whole lines or part of a quantity) and guests to a new bill on the same table.
alter table pos_lines add column if not exists held boolean not null default false;

-- pos_save now keeps the Hold mark of each dish not yet sent
create or replace function pos_save(p jsonb) returns pos_orders
language plpgsql security definer set search_path = public as $$
declare o pos_orders; l jsonb; m record; d date := (now() at time zone 'Asia/Manila')::date; mgr boolean;
begin
  perform require_role('restaurant', array['cashier', 'manager', 'staff']::app_role[]);
  mgr := has_role('restaurant', array['manager']::app_role[]);
  if p ? 'id' and nullif(p ->> 'id', '') is not null then
    select * into o from pos_orders where id = (p ->> 'id')::uuid for update;
    if o.status <> 'open' then raise exception 'This order is already %', o.status; end if;
  else
    perform pg_advisory_xact_lock(hashtext('pos_no' || d));
    insert into pos_orders(order_no, biz_date, shift_id)
    values (coalesce((select max(order_no) from pos_orders where biz_date = d), 0) + 1, d, (select id from pos_shifts where closed_at is null limit 1))
    returning * into o;
  end if;
  update pos_orders set kind = coalesce(nullif(p ->> 'kind', ''), kind), table_no = nullif(p ->> 'table_no', ''),
         pax = greatest(coalesce(nullif(p ->> 'pax', '')::int, pax), 1), seniors = greatest(coalesce(nullif(p ->> 'seniors', '')::int, 0), 0),
         customer = nullif(p ->> 'customer', ''), note = nullif(p ->> 'note', '')
  where id = o.id;
  if not mgr and exists (select 1 from pos_lines x where x.order_id = o.id and x.sent_at is not null
                         and not exists (select 1 from jsonb_array_elements(coalesce(p -> 'lines', '[]')) j where (j ->> 'id') = x.id::text and (j ->> 'qty')::numeric >= x.qty)) then
    raise exception 'Dishes already sent to the kitchen can only be removed or reduced by a manager';
  end if;
  delete from pos_lines x where x.order_id = o.id and not exists (select 1 from jsonb_array_elements(coalesce(p -> 'lines', '[]')) j where (j ->> 'id') = x.id::text);
  for l in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]')) loop
    if (l ->> 'qty')::numeric <= 0 then continue; end if;
    if nullif(l ->> 'id', '') is not null and exists (select 1 from pos_lines where id = (l ->> 'id')::uuid and order_id = o.id) then
      update pos_lines set qty = (l ->> 'qty')::numeric, note = nullif(l ->> 'note', ''),
        held = case when sent_at is null then coalesce((l ->> 'held')::boolean, false) else false end where id = (l ->> 'id')::uuid;
    else
      select d2.name, rm.price into m from restaurant_menu rm join dishes d2 on d2.id = rm.dish_id where rm.dish_id = (l ->> 'dish_id')::uuid and rm.on_pos;
      if m.price is null then raise exception 'No price set for this dish yet'; end if;
      insert into pos_lines(order_id, dish_id, name, qty, price, note, held) values (o.id, (l ->> 'dish_id')::uuid, m.name, (l ->> 'qty')::numeric, m.price, nullif(l ->> 'note', ''), coalesce((l ->> 'held')::boolean, false));
    end if;
  end loop;
  return pos_recalc(o.id);
end $$;

-- Send: only dishes not yet sent and not held
create or replace function pos_send(p_order uuid) returns setof pos_lines
language plpgsql security definer set search_path = public as $$
begin
  perform require_role('restaurant', array['cashier', 'manager', 'staff']::app_role[]);
  return query update pos_lines set sent_at = now() where order_id = p_order and sent_at is null and not held returning *;
end $$;

-- Fire: send the held dishes now
create or replace function pos_fire(p_order uuid) returns setof pos_lines
language plpgsql security definer set search_path = public as $$
begin
  perform require_role('restaurant', array['cashier', 'manager', 'staff']::app_role[]);
  return query update pos_lines set held = false, sent_at = now() where order_id = p_order and sent_at is null and held returning *;
end $$;

-- Split check. p_moves: [{id: line id, qty: how many to move}]. Dishes already sent stay sent (the kitchen is not asked twice).
create or replace function pos_split(p_order uuid, p_moves jsonb, p_pax int default 1) returns pos_orders
language plpgsql security definer set search_path = public as $$
declare o pos_orders; n pos_orders; d date := (now() at time zone 'Asia/Manila')::date; mv jsonb; x pos_lines; q numeric; moved numeric := 0; total numeric;
begin
  perform require_role('restaurant', array['cashier', 'manager', 'staff']::app_role[]);
  select * into o from pos_orders where id = p_order for update;
  if o.status <> 'open' then raise exception 'This order is already %', o.status; end if;
  select coalesce(sum(qty), 0) into total from pos_lines where order_id = p_order;
  perform pg_advisory_xact_lock(hashtext('pos_no' || d));
  insert into pos_orders(order_no, biz_date, shift_id, kind, table_no, pax, customer)
  values (coalesce((select max(order_no) from pos_orders where biz_date = d), 0) + 1, d, (select id from pos_shifts where closed_at is null limit 1),
          o.kind, o.table_no, greatest(coalesce(p_pax, 1), 1), o.customer)
  returning * into n;
  for mv in select * from jsonb_array_elements(coalesce(p_moves, '[]')) loop
    select * into x from pos_lines where id = (mv ->> 'id')::uuid and order_id = p_order for update;
    q := least(coalesce((mv ->> 'qty')::numeric, 0), coalesce(x.qty, 0));
    if x.id is null or q <= 0 then continue; end if;
    if q >= x.qty then update pos_lines set order_id = n.id where id = x.id;
    else
      update pos_lines set qty = qty - q where id = x.id;
      insert into pos_lines(order_id, dish_id, name, qty, price, note, sent_at, held, created_at)
      values (n.id, x.dish_id, x.name, q, x.price, x.note, x.sent_at, x.held, x.created_at);
    end if;
    moved := moved + q;
  end loop;
  if moved = 0 then raise exception 'Choose the dishes to move'; end if;
  if moved >= total then raise exception 'Leave at least one dish on this bill'; end if;
  update pos_orders set pax = greatest(pax - greatest(coalesce(p_pax, 1), 1), 1), seniors = least(seniors, greatest(pax - greatest(coalesce(p_pax, 1), 1), 1)),
         billed_total = null, billed_at = null where id = p_order;
  perform pos_recalc(p_order);
  return pos_recalc(n.id);
end $$;

revoke execute on function pos_fire(uuid), pos_split(uuid, jsonb, int) from public, anon;
grant execute on function pos_fire(uuid), pos_split(uuid, jsonb, int) to authenticated;
