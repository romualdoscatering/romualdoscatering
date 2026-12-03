-- SQL 59 · Ingredient transfers between the restaurant store and the catering store.
-- One transfer takes stock out of one store and puts the same amount into the other (at cost), so each store's
-- stock and food cost stay right. Into catering you pick which kitchen receives it. Storekeepers, purchasers, chefs,
-- head chefs and managers of either store (and the owner) can send. Safe to run more than once.

create or replace function store_transfer(p_from text, p_to_loc text, p_lines jsonb, p_from_loc text default null,
                                          p_received_by text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l jsonb; q numeric; it items; n int := 0; ref uuid := gen_random_uuid(); src workspace; dst workspace;
        have numeric; short text := ''; kits jsonb; kname text; fname text;
begin
  if p_from not in ('restaurant', 'catering') then raise exception 'Pick which store it comes from'; end if;
  src := p_from::workspace; dst := case when p_from = 'restaurant' then 'catering' else 'restaurant' end::workspace;
  if not (is_admin() or has_role(src, array['storekeeper', 'purchaser', 'chef', 'head_chef', 'manager']::app_role[])
                     or has_role(dst, array['storekeeper', 'purchaser', 'chef', 'head_chef', 'manager']::app_role[])) then
    raise exception 'Only storekeepers, purchasers, chefs and managers can move stock between stores'; end if;
  select value::jsonb into kits from app_config where key = 'kitchens';
  if dst = 'catering' and nullif(p_to_loc, '') is not null then
    select k->>'name' into kname from jsonb_array_elements(coalesce(kits, '[]')) k where k->>'id' = p_to_loc;
    if kname is null then raise exception 'Pick which catering kitchen receives it'; end if;
  end if;
  if src = 'catering' and nullif(p_from_loc, '') is not null then
    select k->>'name' into fname from jsonb_array_elements(coalesce(kits, '[]')) k where k->>'id' = p_from_loc;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    q := (l->>'qty')::numeric; if q is null or q <= 0 then continue; end if;
    select * into it from items where id = (l->>'item_id')::uuid;
    if it.id is null then raise exception 'Unknown item'; end if;
    have := case when src = 'catering' and nullif(p_from_loc, '') is not null then on_hand_at(it.id, p_from_loc) else on_hand(src, it.id) end;
    if have < q then short := short || case when short = '' then '' else ', ' end || it.name; end if;
    insert into stock_moves(ws, item_id, kind, qty, unit_cost, ref_type, ref_id, loc, note)
    values (src, it.id, 'transfer_out', -q, it.last_cost, 'store_transfer', ref::text, case when src = 'catering' then nullif(p_from_loc, '') end,
            concat_ws(' · ', 'to ' || case when dst = 'catering' then 'catering' || coalesce(' (' || kname || ')', '') else 'restaurant' end,
                      'received by ' || nullif(btrim(coalesce(p_received_by, '')), ''), nullif(btrim(coalesce(p_note, '')), '')));
    insert into stock_moves(ws, item_id, kind, qty, unit_cost, ref_type, ref_id, loc, note)
    values (dst, it.id, 'transfer_in', q, it.last_cost, 'store_transfer', ref::text, case when dst = 'catering' then nullif(p_to_loc, '') end,
            concat_ws(' · ', 'from ' || case when src = 'catering' then 'catering' || coalesce(' (' || fname || ')', '') else 'restaurant' end,
                      'received by ' || nullif(btrim(coalesce(p_received_by, '')), ''), nullif(btrim(coalesce(p_note, '')), '')));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Enter a quantity for at least one item'; end if;
  return jsonb_build_object('items', n, 'ref', ref, 'short', nullif(short, ''));
end $$;

-- Recent store transfers (either direction), one row per transfer
create or replace function store_transfers(p_limit int default 20) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(t order by t.at desc), '[]') from (
    select m.ref_id as ref, max(m.moved_at) as at,
           max(m.ws::text) filter (where m.kind = 'transfer_out') as from_ws, max(m.ws::text) filter (where m.kind = 'transfer_in') as to_ws,
           max(m.note) filter (where m.kind = 'transfer_in') as note, max(p.full_name) as who,
           count(*) filter (where m.kind = 'transfer_in') as items, round(sum(m.qty * m.unit_cost) filter (where m.kind = 'transfer_in'), 2) as value,
           jsonb_agg(jsonb_build_object('name', i.name, 'qty', m.qty, 'unit', i.stock_unit) order by i.name) filter (where m.kind = 'transfer_in') as lines
    from stock_moves m join items i on i.id = m.item_id left join profiles p on p.id = m.created_by
    where m.ref_type = 'store_transfer' and (is_admin() or member_of('catering') or member_of('restaurant'))
    group by m.ref_id order by max(m.moved_at) desc limit p_limit) t
$$;
revoke all on function store_transfer(text, text, jsonb, text, text, text), store_transfers(int) from public, anon;
grant execute on function store_transfer(text, text, jsonb, text, text, text), store_transfers(int) to authenticated;
