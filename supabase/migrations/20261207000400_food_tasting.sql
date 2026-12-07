-- SQL 79 · New order type: Food tasting (a client tasting dishes before booking or before the event).
-- Like trays and packs, it has no 30-minute set-up time; menu quantities count tasting portions. Safe to run more than once.
-- Run this line on its own. To check afterwards, run:  select enum_range(null::event_kind);
alter type event_kind add value if not exists 'tasting';
