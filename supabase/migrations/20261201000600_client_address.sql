-- 42 · Client-facing address: 13 Juna Avenue (the restaurant, where we meet guests and clients).
-- Printed on statements of account and quotations. The commissary at Door 1, LPS Bldg stays on
-- internal paperwork only (payroll), never on documents for clients. Safe to run more than once.
alter table bill_settings alter column bill_address set default '13 Juna Avenue, Juna Subdivision, Davao City';
update bill_settings set bill_address = '13 Juna Avenue, Juna Subdivision, Davao City'
where id = 1 and bill_address ilike '%LPS%';
