-- SQL 55 · On-call staff can follow the drivers' Runs (view only): which events are going out, send-off times,
-- loaded / left / arrived / handed over, and the hand-over photos. Only the driver and the event team can press the steps.
-- Safe to run more than once.
create or replace function run_team() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or has_role('catering', array['event_specialist', 'coordinator', 'manager', 'driver', 'on_call']::app_role[])
$$;
