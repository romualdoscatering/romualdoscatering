-- SQL 79 · New order type: Food tasting (a client tasting dishes before booking or before the event).
-- Like trays and packs, it has no 30-minute set-up time; menu quantities count tasting portions. Safe to run more than once.
alter type event_kind add value if not exists 'tasting';
select enum_range(null::event_kind) as order_types;
