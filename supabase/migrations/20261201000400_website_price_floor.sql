-- Website price floor: the Build Your Own Menu estimate never goes below the kitchen's recipe formula.
-- Returns, for every active dish whose recipe is complete (every line has a quantity and a price),
-- the buffet price per head for a full portion at the house formula: (tray x3 - 40% of cost) / 10.
-- Only selling prices leave the database, never ingredient costs. Dish aliases are returned too,
-- so the website's spelling of a dish still matches.
create or replace function website_dish_prices() returns table (name text, head numeric)
language sql stable security definer set search_path = public as $$
  with s as (
    select r.dish_id,
           sum(l.qty * i.last_cost) * 10 / greatest(coalesce(r.batch_serves, 10), 1) as s10,
           bool_and(coalesce(l.qty, 0) > 0 and coalesce(i.last_cost, 0) > 0) as complete
    from recipes r join dishes d on d.id = r.dish_id and d.active
    join recipe_lines l on l.dish_id = r.dish_id left join items i on i.id = l.item_id
    group by r.dish_id, r.batch_serves),
  p as (select dish_id, round((3 * s10 - 0.40 * s10) / 10, 2) as head from s where complete and s10 > 0)
  select d.name, p.head from p join dishes d on d.id = p.dish_id
  union all
  select a.alias, p.head from p join dish_aliases a on a.dish_id = p.dish_id
$$;
revoke all on function website_dish_prices() from public;
grant execute on function website_dish_prices() to anon, authenticated;
