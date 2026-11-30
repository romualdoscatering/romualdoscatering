-- SQL 48 · POS: Pick-up as an order type (ordered ahead, collected later), next to Dine-in, Take-out and Delivery.
-- Like take-out and delivery, pick-up orders have no service charge.
alter table pos_orders drop constraint if exists pos_orders_kind_check;
alter table pos_orders add constraint pos_orders_kind_check check (kind in ('dine_in', 'take_out', 'pick_up', 'delivery'));
