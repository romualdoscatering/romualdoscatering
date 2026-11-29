-- Costing upgrade: price per head for every dish with a recipe, and a Regular / Premium override per dish.
-- Regular or Premium is worked out in the app from cost (the costliest third per head in each course = Premium);
-- price_tier, when set by the head chef or R&D chef, overrides it.

alter table dishes add column if not exists price_tier text check (price_tier in ('regular', 'premium'));
comment on column dishes.price_tier is 'Manual Regular/Premium override. Empty = decided automatically from the price per head within its course.';

-- Per dish, at the house formula: buffet price per head (full portion) = (tray x3 - deduction x cost) / 10.
-- The ingredient cost itself is only returned to people who may see costs (owner, head chef, R&D chef, finance).
create or replace function dish_pricing(p_less numeric default 0.35) returns table (dish_id uuid, course text, cost_10 numeric, head numeric, lines int, missing int)
language sql stable security definer set search_path = public as $$
  with s as (
    select r.dish_id, d.course, count(l.*)::int as lines,
           count(*) filter (where coalesce(i.last_cost, 0) = 0 or coalesce(l.qty, 0) = 0)::int as missing,
           sum(coalesce(l.qty, 0) * coalesce(i.last_cost, 0)) * 10 / greatest(coalesce(r.batch_serves, 10), 1) as s10
    from recipes r join dishes d on d.id = r.dish_id and d.active
    join recipe_lines l on l.dish_id = r.dish_id left join items i on i.id = l.item_id
    group by r.dish_id, d.course, r.batch_serves)
  select s.dish_id, s.course,
         case when is_admin() or has_role_any(array['head_chef', 'rnd_chef', 'finance']::app_role[]) then round(s.s10, 2) end,
         round((3 * s.s10 - least(greatest(p_less, 0.35), 0.5) * s.s10) / 10, 2), s.lines, s.missing
  from s
  where is_admin() or has_role_any(array['head_chef', 'rnd_chef', 'finance', 'manager', 'event_specialist', 'coordinator']::app_role[])
$$;
grant execute on function dish_pricing(numeric) to authenticated;
