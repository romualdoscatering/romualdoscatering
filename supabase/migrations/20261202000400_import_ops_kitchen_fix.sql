-- SQL 52 · Brings in the two /ops dishes SQL 51 could not match by exact name:
--   "Chicken Inasal Chops" -> the app's Chicken Inasal dish
--   "Lumpia Shanghai"      -> the app's Lumpia / Lumpiang Shanghai dish
-- Only imports when exactly one menu dish fits. Nothing already saved is overwritten. Safe to run twice.
create temp table ops_k2(d date, name text, b numeric, i numeric, o numeric, s numeric) on commit drop;
insert into ops_k2 values
('2026-11-29','Lumpia Shanghai',4,0,0,0),
('2026-11-29','Chicken Inasal Chops',11,0,0,0),
('2026-11-28','Chicken Inasal Chops',0,12,0,0),
('2026-11-27','Lumpia Shanghai',0,1,0,1),
('2026-11-26','Lumpia Shanghai',1,0,0,1),
('2026-11-25','Lumpia Shanghai',1,0,0,0),
('2026-11-25','Chicken Inasal Chops',2,0,2,0),
('2026-11-22','Lumpia Shanghai',14,0,0,1),
('2026-11-22','Chicken Inasal Chops',6,0,0,0),
('2026-11-20','Lumpia Shanghai',14,0,0,0),
('2026-11-20','Chicken Inasal Chops',10,0,3,1),
('2026-11-19','Lumpia Shanghai',5,10,0,1),
('2026-11-19','Chicken Inasal Chops',10,0,0,0),
('2026-11-17','Lumpia Shanghai',9,0,0,0),
('2026-11-17','Chicken Inasal Chops',2,10,0,0);

create temp table ops_map on commit drop as
select v.ops_name, (select array_agg(m.dish_id) from restaurant_menu m join dishes x on x.id = m.dish_id
                    where x.name ilike v.pat) ids,
       (select string_agg(x.name, ', ') from restaurant_menu m join dishes x on x.id = m.dish_id
                    where x.name ilike v.pat) app_names
from (values ('Chicken Inasal Chops', 'chicken inasal%'),
             ('Lumpia Shanghai', 'lumpia%shanghai%')) v(ops_name, pat);

create temp table ops_m2 on commit drop as
select k.*, case when cardinality(p.ids) = 1 then p.ids[1] end dish_id
from ops_k2 k join ops_map p on p.ops_name = k.name;

insert into dish_day_counts(count_date, dish_id, beginning, produced, pulled_out, sold, note, counted_by)
select d, dish_id, b, i, o, s, 'From /ops', null from ops_m2 where dish_id is not null
on conflict (count_date, dish_id) do nothing;

do $$ begin
  if to_regclass('public.kitchen_moves') is not null then
    insert into kitchen_moves(count_date, dish_id, qty, kind, note)
    select m.d, m.dish_id, m.o, 'other', 'Pull-out from /ops'
    from ops_m2 m where m.dish_id is not null and m.o > 0
      and not exists (select 1 from kitchen_moves x where x.count_date = m.d and x.dish_id = m.dish_id);
  end if;
end $$;

-- Result: which app dish each one went to (blank = no match or more than one, nothing imported)
select ops_name, coalesce(app_names, '(no match)') as app_dish,
       case when cardinality(ids) = 1 then 'imported' else 'skipped' end as status
from ops_map order by 1;
