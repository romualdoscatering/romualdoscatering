-- SQL 85: team activity counts real work only (opening the bell no longer counts) and says who isn't on the time clock.
-- Team activity summary for the owner and managers: per person, what they did in the app over the last N days.
-- Counts only what people did themselves (system jobs and imports are left out). Safe to run more than once.
drop function if exists team_activity(int);
create or replace function team_activity(p_days int default 7)
returns table (id uuid, full_name text, roles jsonb, last_seen timestamptz, last_action timestamptz,
               actions int, days_active int, clock_days int, areas jsonb, last_day date, on_clock boolean)
language sql stable security definer set search_path = public as $$
  with me as (select is_admin() or exists (select 1 from memberships m where m.user_id = auth.uid() and m.role = 'manager') ok),
  win as (select (now() at time zone 'Asia/Manila')::date - greatest(1, least(coalesce(p_days, 7), 90)) + 1 as d0),
  acts as (
    select a.actor, a.at,
      case
        when a.tbl in ('events','event_menu','event_extra_needs','event_finance','event_equipment','event_bills','event_payments','event_checks',
                       'stock_reservations','clients','bookings','event_runs','event_costing','event_pick_list') then 'Catering events'
        when a.tbl = 'reservations' then 'Reservations'
        when a.tbl in ('dish_day_counts','kitchen_days','kitchen_moves','dish_borrows','kitchen_tickets','kitchen_cancels') then 'Kitchen stocks'
        when a.tbl in ('pos_orders','pos_lines','pos_shifts','pos_daily','daily_sales','pos_tables','pos_settings','pos_devices') then 'POS & sales'
        when a.tbl in ('purchase_requests','pr_lines','purchase_orders','po_lines','receipts','receipt_lines','suppliers','cash_advances',
                       'expenses','purchase_reports','purchase_report_lines') then 'Purchasing'
        when a.tbl in ('items','item_par','stock_moves','stock_counts','stock_count_lines','equipment','equipment_counts','equipment_count_lines','equipment_breakage') then 'Stock & equipment'
        when a.tbl in ('dishes','dish_aliases','recipes','recipe_lines','restaurant_menu','course_rules','pack_sets','pack_components') then 'Menu & recipes'
        when a.tbl in ('bill_lines','bill_settings') then 'Billing'
        when a.tbl in ('pokes','poke_to') then 'Pokes'
        when a.tbl in ('profiles','memberships','employees','avatars','time_punches','auth.users') or a.tbl like 'hr\_%' then 'People & HR'
        when a.tbl in ('clean_tasks','clean_ticks','sched','sched_swaps','sched_time_requests','leave_requests','ot_requests','punch_requests') then 'Schedules & requests'
        else 'Other'
      end as area
    from audit_log a, win
    where a.actor is not null and a.at >= (win.d0::timestamp at time zone 'Asia/Manila')
      and not (a.tbl = 'pokes' and coalesce((a.new_row->>'auto')::boolean, false))
      -- opening the bell marks pokes "seen": not work. Sending a poke or marking one done still counts.
      and not (a.tbl = 'poke_to' and a.action <> 'DELETE' and (a.new_row->>'done_at') is not distinct from (a.old_row->>'done_at') and a.action = 'UPDATE')
      and not (a.tbl = 'poke_to' and a.action = 'INSERT')),
  per as (select actor, count(*)::int n, count(distinct (at at time zone 'Asia/Manila')::date)::int days, max(at) last_at from acts group by actor),
  per_area as (select actor, jsonb_object_agg(area, n order by n desc) areas from (select actor, area, count(*)::int n from acts group by 1, 2) x group by actor),
  clock as (select e.profile_id, count(distinct (t.punched_at at time zone 'Asia/Manila')::date)::int days
            from time_punches t join employees e on e.id = t.employee_id, win
            where e.profile_id is not null and t.punched_at >= (win.d0::timestamp at time zone 'Asia/Manila') group by 1)
  select p.id, p.full_name,
         coalesce((select jsonb_agg(jsonb_build_object('ws', m.ws, 'role', m.role)) from memberships m where m.user_id = p.id), '[]'),
         (select r.last_seen from presence r where r.user_id = p.id),
         (select max(x.at) from audit_log x where x.actor = p.id),
         coalesce(per.n, 0), coalesce(per.days, 0), coalesce(clock.days, 0), coalesce(per_area.areas, '{}'),
         ((select max(x.at) from audit_log x where x.actor = p.id
            and not (x.tbl = 'poke_to' and x.action = 'UPDATE' and (x.new_row->>'done_at') is not distinct from (x.old_row->>'done_at'))) at time zone 'Asia/Manila')::date,
         exists (select 1 from employees e where e.profile_id = p.id and e.active)
  from profiles p
  left join per on per.actor = p.id left join per_area on per_area.actor = p.id left join clock on clock.profile_id = p.id
  where p.active and (select ok from me)
  order by coalesce(per.n, 0) desc, p.full_name
$$;
revoke all on function team_activity(int) from public, anon;
grant execute on function team_activity(int) to authenticated;
