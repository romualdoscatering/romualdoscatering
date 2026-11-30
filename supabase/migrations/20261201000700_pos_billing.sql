-- SQL 43 · POS "Billing" stage shared by every POS tablet.
-- Print bill records the total that was printed; the table shows Billing on every tablet
-- until the order is paid or voided. A bill changed after printing is flagged.
alter table pos_orders add column if not exists billed_total numeric;
alter table pos_orders add column if not exists billed_at timestamptz;

create or replace function pos_mark_billed(p_order uuid) returns pos_orders
language plpgsql security definer set search_path = public as $$
declare o pos_orders;
begin
  perform require_role('restaurant', array['cashier', 'manager', 'staff']::app_role[]);
  update pos_orders set billed_total = total, billed_at = now() where id = p_order and status = 'open' returning * into o;
  if o.id is null then raise exception 'This order is no longer open.'; end if;
  return o;
end $$;
revoke execute on function pos_mark_billed(uuid) from public, anon;
grant execute on function pos_mark_billed(uuid) to authenticated;
