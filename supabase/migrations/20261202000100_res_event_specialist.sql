-- SQL 49 · Event specialists (Catering or Restaurant) can take restaurant reservations,
-- like the cashier, managers and Finance.
create or replace function res_editor() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin()
      or has_role('restaurant', array['manager', 'cashier', 'finance', 'event_specialist']::app_role[])
      or has_role('catering', array['event_specialist']::app_role[])
$$;
