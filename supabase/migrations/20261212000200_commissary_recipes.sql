-- SQL 87 (Dec 12, 2026): recipes that feed the commissary.
--  * Ingredients learn how much a piece weighs, how much a cup weighs, and how much meat is left after cooking
--    (cooked yield; the starting figures are estimates the kitchen replaces after weighing once).
--  * A recipe can say how many restaurant orders one batch makes (Adobo: 3 chickens = 11 orders).
--  * Recipe lines can be written as cooked weight (Kare-Kare: 50 g cooked oxtail) and keep what was typed ("2 1/2 cups").
--  * Prep recipes: a dish such as Kare-Kare Sauce can be an ingredient of other dishes; its own recipe is used
--    to work out what to buy.
--  * commissary_order(): the Restock list (86 and running low) -> portions to cook -> ingredients -> what the
--    commissary store doesn't have -> one purchase request. Draft recipes count, marked as estimates.
--  * Event purchase lists use the same calculation, so cooked weights and prep recipes work there too.
-- Safe to run more than once.

alter table items add column if not exists unit_g numeric(10,2) check (unit_g is null or unit_g > 0);            -- weight of one piece / pack, in grams
alter table items add column if not exists g_per_ml numeric(6,3) check (g_per_ml is null or g_per_ml > 0);        -- grams per ml, for cups and spoons
alter table items add column if not exists cooked_yield numeric(4,3) check (cooked_yield is null or (cooked_yield > 0.05 and cooked_yield <= 1));
alter table items add column if not exists yield_estimate boolean not null default true;                          -- false once the kitchen weighed it
alter table items add column if not exists prep_dish uuid references dishes(id) on delete set null;               -- made in-house from this dish's recipe

alter table recipes add column if not exists orders_per_batch numeric(8,2) check (orders_per_batch is null or orders_per_batch > 0);

alter table recipe_lines add column if not exists cooked boolean not null default false;
alter table recipe_lines add column if not exists as_written text;

-- Starting cooked yields (cooked meat weight ÷ raw weight bought). Estimates until the kitchen weighs them.
update items set cooked_yield = case
    when name ~* 'oxtail' then 0.45            -- bone-in, long braise
    when name ~* 'tripe|tuwalya' then 0.60
    when name ~* 'pata|knuckle' then 0.50
    when name ~* 'beef|brisket|kenchi|shank' then 0.60
    when name ~* 'pork|liempo|belly' then 0.65
    when name ~* 'chicken' then 0.70
    when name ~* 'squid|pusit' then 0.65
    when name ~* 'shrimp|prawn|hipon' then 0.75
    when name ~* 'fish|bangus|tuna|salmon|pampano|tilapia|lapu|malasugue' then 0.80
  end
 where cooked_yield is null and category in ('Meat', 'Poultry', 'Beef', 'Pork', 'Seafood')
   and name ~* 'oxtail|tripe|tuwalya|pata|knuckle|beef|brisket|kenchi|shank|pork|liempo|belly|chicken|squid|pusit|shrimp|prawn|hipon|fish|bangus|tuna|salmon|pampano|tilapia|lapu|malasugue';
-- Whole chickens are bought at 1.1 to 1.2 kg
update items set unit_g = 1200 where unit_g is null and name ~* 'whole chicken';

-- One recipe, opened up into ingredients for a number of portions -----------------------------------------
-- p_mode 'orders': restaurant orders (uses orders_per_batch; without it, the house rule 1 order = 1/3 of a 10-guest tray)
-- p_mode 'guests': buffet guests (batch_serves). A prep recipe's batch_serves is how much one batch makes, in its ingredient's unit.
create or replace function recipe_explode(p_dish uuid, p_portions numeric, p_mode text default 'guests', p_depth int default 0)
returns table (item_id uuid, qty numeric, estimate boolean, why text)
language plpgsql stable security definer set search_path = public as $$
declare r recipes; f numeric; l record; est boolean;
begin
  if p_depth > 4 or coalesce(p_portions, 0) <= 0 then return; end if;
  select * into r from recipes where dish_id = p_dish;
  if r.dish_id is null then return; end if;
  if p_mode = 'orders' then
    f := p_portions / coalesce(r.orders_per_batch, r.batch_serves * 3 / 10.0);
  else
    f := p_portions / r.batch_serves;
  end if;
  for l in select rl.item_id, rl.qty, rl.cooked, i.cooked_yield, i.yield_estimate, i.prep_dish
             from recipe_lines rl join items i on i.id = rl.item_id where rl.dish_id = p_dish and rl.qty > 0 loop
    est := r.status <> 'verified' or (p_mode = 'orders' and r.orders_per_batch is null) or (l.cooked and (l.cooked_yield is null or l.yield_estimate));
    if l.prep_dish is not null and exists (select 1 from recipes x where x.dish_id = l.prep_dish) then
      return query select x.item_id, x.qty, x.estimate or est, x.why
        from recipe_explode(l.prep_dish, l.qty * f / case when l.cooked then coalesce(l.cooked_yield, 1) else 1 end, 'guests', p_depth + 1) x;
    else
      return query select l.item_id, l.qty * f / case when l.cooked then coalesce(l.cooked_yield, 1) else 1 end, est,
        case when r.status <> 'verified' then 'draft recipe' when p_mode = 'orders' and r.orders_per_batch is null then 'orders per batch not set'
             when l.cooked then 'cooked yield estimated' end;
    end if;
  end loop;
end $$;
revoke all on function recipe_explode(uuid, numeric, text, int) from public, anon;
grant execute on function recipe_explode(uuid, numeric, text, int) to authenticated;

-- Event purchase lists: same calculation (verified recipes only, as before) ----------------------------------
create or replace function public.event_requirements(p_event uuid)
 returns table(item_id uuid, item text, unit text, needed numeric, reserved_here numeric, free_stock numeric, to_buy numeric, est_cost numeric, from_dishes text)
 language plpgsql stable security definer set search_path to 'public'
as $function$
declare e events;
begin
  select * into e from events where id = p_event;
  if e.id is null then raise exception 'Event not found'; end if;
  if not member_of('catering') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  with portions as (       -- dish → guest-portions (packs expand into their component dishes)
    select m.dish_id, menu_line_servings(m, e) as serv from event_menu m where m.event_id = p_event and m.dish_id is not null
    union all
    select pc.dish_id, menu_line_servings(m, e) * pc.servings from event_menu m join pack_components pc on pc.pack_id = m.pack_id where m.event_id = p_event
  ), need as (
    select x.item_id, sum(x.qty) as q, string_agg(distinct d.name, ', ') as dishes
    from portions p join recipes r on r.dish_id = p.dish_id and r.status = 'verified'
    join dishes d on d.id = p.dish_id
    cross join lateral recipe_explode(p.dish_id, p.serv, 'guests') x
    group by x.item_id
    union all
    select x.item_id, x.qty, 'extra / off-menu' from event_extra_needs x where x.event_id = p_event
  ), tot as (
    select n.item_id, sum(n.q) as q, string_agg(n.dishes, ', ') as dishes from need n group by n.item_id
  )
  , calc as (
    select i.id, i.name, i.stock_unit, i.category, i.last_cost,
           round(t.q * (1 + i.waste_pct / 100), 3) as needed,
           coalesce(sr.qty, 0) as reserved_here,
           greatest(on_hand('catering', i.id) - coalesce((select sum(o.qty) from stock_reservations o join events oe on oe.id = o.event_id
                     where o.item_id = i.id and o.event_id <> p_event and oe.status not in ('closed', 'cancelled')), 0), 0) as free_stock,
           t.dishes
    from tot t join items i on i.id = t.item_id
    left join stock_reservations sr on sr.event_id = p_event and sr.item_id = i.id
  )
  select c.id, c.name, c.stock_unit, c.needed, c.reserved_here, c.free_stock,
         greatest(c.needed - c.free_stock, 0),
         round(greatest(c.needed - c.free_stock, 0) * c.last_cost, 2),
         c.dishes
  from calc c
  order by c.category, c.name;
end $function$;

-- Commissary order ---------------------------------------------------------------------------------------
-- p_lines: [{"dish_id": "...", "orders": 12}, ...] from the Restock list (what the screen shows, after any edits)
-- p_loc: the kitchen whose store is counted (the commissary). p_make: also create / update the purchase request.
create or replace function commissary_order(p_lines jsonb, p_loc text default null, p_make boolean default false, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Manila')::date); loc text := coalesce(nullif(p_loc, ''), main_kitchen());
        items_j jsonb; missing jsonb; pr purchase_requests; r record; q numeric; n int := 0; ndish int;
begin
  if not has_role_any(array['manager', 'head_chef', 'chef', 'storekeeper', 'purchaser']::app_role[]) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  create temp table if not exists co_need (item_id uuid, qty numeric, estimate boolean, why text, dish text) on commit drop;
  truncate co_need;
  insert into co_need
  select x.item_id, x.qty, x.estimate, x.why, dd.name
  from jsonb_to_recordset(coalesce(p_lines, '[]')) as l(dish_id uuid, orders numeric)
  join dishes dd on dd.id = l.dish_id
  cross join lateral recipe_explode(l.dish_id, l.orders, 'orders') x
  where l.orders > 0;
  select count(*) into ndish from jsonb_to_recordset(coalesce(p_lines, '[]')) as l(dish_id uuid, orders numeric) where l.orders > 0;

  select coalesce(jsonb_agg(dd.name order by dd.name), '[]') into missing
  from jsonb_to_recordset(coalesce(p_lines, '[]')) as l(dish_id uuid, orders numeric)
  join dishes dd on dd.id = l.dish_id
  where l.orders > 0 and not exists (select 1 from recipe_lines rl where rl.dish_id = l.dish_id and rl.qty > 0);

  select coalesce(jsonb_agg(row_to_json(t) order by t.category, t.name), '[]') into items_j from (
    select i.id as item_id, i.name, i.stock_unit as unit, i.category,
           round(sum(c.qty) * (1 + i.waste_pct / 100), 3) as needed,
           greatest(on_hand_at(i.id, loc), 0) as in_store,
           greatest(round(sum(c.qty) * (1 + i.waste_pct / 100), 3) - greatest(on_hand_at(i.id, loc), 0), 0) as to_buy,
           i.last_cost, bool_or(c.estimate) as estimate,
           string_agg(distinct c.why, ', ') filter (where c.estimate) as why,
           string_agg(distinct c.dish, ', ') as dishes
    from co_need c join items i on i.id = c.item_id group by i.id) t;

  if p_make then
    -- one open draft per day: pressing again updates it instead of making a second request
    select * into pr from purchase_requests where ws = 'catering' and source = 'production' and status = 'draft' and needed_by = d + 1
      and purpose like 'Commissary restock%' order by created_at desc limit 1;
    if pr.id is null then
      insert into purchase_requests(ws, source, needed_by, purpose)
      values ('catering', 'production', d + 1, 'Commissary restock for the restaurant · ' || to_char(d, 'Dy Mon FMDD') || ' · ' || ndish || ' dish' || case when ndish = 1 then '' else 'es' end)
      returning * into pr;
    else
      update purchase_requests set purpose = 'Commissary restock for the restaurant · ' || to_char(d, 'Dy Mon FMDD') || ' · ' || ndish || ' dish' || case when ndish = 1 then '' else 'es' end where id = pr.id;
      delete from pr_lines where pr_id = pr.id;
    end if;
    for r in select * from jsonb_to_recordset(items_j) as x(item_id uuid, unit text, to_buy numeric, in_store numeric, last_cost numeric, estimate boolean, dishes text) loop
      q := r.to_buy;
      if q > 0 and r.unit in ('pc', 'pack', 'can', 'bundle', 'bottle', 'tray', 'box', 'case') then q := ceil(q - 0.0001); end if;
      q := round(q, 3);
      if q > 0 then
        insert into pr_lines(pr_id, item_id, qty, est_unit_cost, on_hand_then, note)
        values (pr.id, r.item_id, q, coalesce(r.last_cost, 0), r.in_store, left('for: ' || r.dishes || case when r.estimate then ' (estimate)' else '' end, 300));
        n := n + 1;
      end if;
    end loop;
    if n = 0 then delete from purchase_requests where id = pr.id; pr := null; end if;
  end if;
  return jsonb_build_object('items', items_j, 'missing', missing, 'pr', pr.pr_no, 'pr_id', pr.id, 'lines', n, 'loc', loc);
end $$;
revoke all on function commissary_order(jsonb, text, boolean, date) from public, anon;
grant execute on function commissary_order(jsonb, text, boolean, date) to authenticated;
