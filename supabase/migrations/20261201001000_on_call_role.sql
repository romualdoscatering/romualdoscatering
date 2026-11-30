-- SQL 46 · Run this one alone first: adds the On-call role (in-house on-call staff:
-- reads the events and fills the after-event check).
alter type app_role add value if not exists 'on_call';
