-- SQL 78 · Only the event team changes an event's menu: event specialists, coordinators, catering managers (and the owner).
-- Chefs and kitchen staff can still read every menu. Off-menu ingredients stay with the chefs. Safe to run more than once.
drop policy if exists "write" on event_menu;
create policy "write" on event_menu for all
  using (has_role('catering', array['event_specialist', 'coordinator', 'manager']::app_role[]) and exists (select 1 from events e where e.id = event_id and e.status not in ('done', 'closed', 'cancelled')))
  with check (has_role('catering', array['event_specialist', 'coordinator', 'manager']::app_role[]) and exists (select 1 from events e where e.id = event_id and e.status not in ('done', 'closed', 'cancelled')));
select count(*) as menu_rules from pg_policies where tablename = 'event_menu' and policyname = 'write';
