-- 39 · Quotations from inquiries, "Mark event done", managers oversee both workspaces
-- Safe to run more than once.

-- ---------- 1. Quotations: kept on the inquiry ----------
alter table bookings add column if not exists quote jsonb;           -- {no, issued, valid_until, bill_to, lines:[{label,items,rate,qty,unit}], discount, notes, pax}
alter table bill_settings add column if not exists quote_terms text;
update bill_settings set quote_terms = coalesce(quote_terms,
  'Prices are valid until the date above.' || chr(10) ||
  'A down payment confirms the booking and the date; the balance is due on or before the event day.' || chr(10) ||
  'Final guest count is needed 3 days before the event.')
where id = 1;

create sequence if not exists quote_no_seq;
create or replace function next_quote_no() returns text
language plpgsql volatile security definer set search_path = public as $$
begin
  if not has_role('catering', array['event_specialist', 'manager']::app_role[]) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return 'Q-' || to_char(now() at time zone 'Asia/Manila', 'YYMM') || '-' || lpad(nextval('quote_no_seq')::text, 4, '0');
end $$;
revoke all on function next_quote_no() from public, anon;
grant execute on function next_quote_no() to authenticated;

-- ---------- 2. Managers oversee both catering and the restaurant ----------
-- A manager in either workspace counts as a member and a manager of both.
create or replace function member_of(w workspace) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or (is_active_user() and exists (select 1 from memberships m where m.user_id = auth.uid() and (m.ws = w or m.role = 'manager')))
$$;

create or replace function has_role(w workspace, roles app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or (is_active_user() and exists (select 1 from memberships m where m.user_id = auth.uid()
    and ((m.ws = w and m.role = any(roles)) or (m.role = 'manager' and 'manager' = any(roles)))))
$$;

-- Managers can read the activity log (not payroll, clock or pay-rate changes)
drop policy if exists "managers" on audit_log;
create policy "managers" on audit_log for select using (
  has_role_any(array['manager']::app_role[])
  and tbl not like 'hr\_%' and tbl not in ('employees', 'time_punches', 'punch_requests', 'punch_photos', 'kiosk_devices'));

-- ---------- 3. Mark an event done (event specialist, coordinator, manager, cashier, owner) ----------
create or replace function event_set_done(p_event uuid, p_done boolean) returns text
language plpgsql volatile security definer set search_path = public as $$
declare e events;
begin
  if not (has_role('catering', array['event_specialist', 'coordinator', 'manager']::app_role[])
          or has_role_any(array['manager', 'cashier']::app_role[])) then
    raise exception 'Only event specialists, coordinators, managers and cashiers can mark events done.' using errcode = '42501';
  end if;
  select * into e from events where id = p_event for update;
  if not found then raise exception 'Event not found.'; end if;
  if e.status in ('closed', 'cancelled') then raise exception 'This event is %.', e.status; end if;
  if p_done then
    if e.status = 'done' then return 'done'; end if;
    update events set status = 'done',
      sheet = coalesce(sheet, '{}'::jsonb) || jsonb_build_object('pre_done', e.status::text, 'done_at', now(), 'done_by', auth.uid()),
      updated_by = auth.uid(), updated_at = now()
    where id = p_event;
    return 'done';
  else
    if e.status <> 'done' then return e.status::text; end if;
    update events set status = coalesce(nullif(e.sheet ->> 'pre_done', ''), 'confirmed')::event_status,
      sheet = coalesce(sheet, '{}'::jsonb) - 'pre_done' - 'done_at' - 'done_by',
      updated_by = auth.uid(), updated_at = now()
    where id = p_event;
    return coalesce(nullif(e.sheet ->> 'pre_done', ''), 'confirmed');
  end if;
end $$;
revoke all on function event_set_done(uuid, boolean) from public, anon;
grant execute on function event_set_done(uuid, boolean) to authenticated;

-- Event specialists read the business address, payment details and quote terms for printed quotations
drop policy if exists "quotes read" on bill_settings;
create policy "quotes read" on bill_settings for select using (has_role('catering', array['event_specialist', 'manager']::app_role[]));
grant update (quote_terms) on bill_settings to authenticated;
