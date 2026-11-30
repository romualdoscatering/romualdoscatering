-- Kitchen screen: every Send from the POS shows up as a ticket on the kitchen tablet; the kitchen taps Ready,
-- the cashier is alerted and marks it Served. Cancelled or voided dishes that were already sent show up as
-- notices the kitchen acknowledges. Ready / served are kept here (not on pos_lines), so the kitchen tablet
-- does not need to be a registered POS tablet. Safe to run more than once.

-- One row per ticket = the lines of one order sent together (same sent_at)
create table if not exists kitchen_tickets (
  order_id   uuid not null references pos_orders(id) on delete cascade,
  sent_at    timestamptz not null,
  ready_at   timestamptz, ready_by  uuid references profiles(id),
  served_at  timestamptz, served_by uuid references profiles(id),
  primary key (order_id, sent_at)
);
alter table kitchen_tickets enable row level security;
drop policy if exists "read" on kitchen_tickets;
create policy "read" on kitchen_tickets for select using (member_of('restaurant'));
revoke insert, update, delete on kitchen_tickets from anon, authenticated;

-- Dishes taken back after they were sent (manager reduced or removed a line, or voided an open order)
create table if not exists kitchen_cancels (
  id        uuid primary key default gen_random_uuid(),
  order_id  uuid not null references pos_orders(id) on delete cascade,
  name      text not null,
  qty       numeric(8,2) not null,
  whole     boolean not null default false,       -- the whole order was voided
  reason    text,
  at        timestamptz not null default now(),
  ack_at    timestamptz, ack_by uuid references profiles(id)
);
create index if not exists kitchen_cancels_open on kitchen_cancels(at) where ack_at is null;
alter table kitchen_cancels enable row level security;
drop policy if exists "read" on kitchen_cancels;
create policy "read" on kitchen_cancels for select using (member_of('restaurant'));
revoke insert, update, delete on kitchen_cancels from anon, authenticated;

create or replace function kitchen_cancel_lines() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.sent_at is null or exists (select 1 from kitchen_tickets t where t.order_id = old.order_id and t.sent_at = old.sent_at and t.served_at is not null) then
    return null;
  end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from pos_orders o where o.id = old.order_id and o.status = 'open') then
      insert into kitchen_cancels(order_id, name, qty) values (old.order_id, old.name, old.qty);
    end if;
  elsif new.qty < old.qty then
    insert into kitchen_cancels(order_id, name, qty) values (old.order_id, old.name, old.qty - new.qty);
  end if;
  return null;
end $$;
drop trigger if exists kitchen_cancel_lines on pos_lines;
create trigger kitchen_cancel_lines after update of qty or delete on pos_lines
  for each row execute function kitchen_cancel_lines();

create or replace function kitchen_cancel_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'open' and new.status = 'void' then
    insert into kitchen_cancels(order_id, name, qty, whole, reason)
    select l.order_id, l.name, l.qty, true, new.void_reason from pos_lines l
    where l.order_id = new.id and l.sent_at is not null
      and not exists (select 1 from kitchen_tickets t where t.order_id = l.order_id and t.sent_at = l.sent_at and t.served_at is not null);
  end if;
  return null;
end $$;
drop trigger if exists kitchen_cancel_order on pos_orders;
create trigger kitchen_cancel_order after update of status on pos_orders
  for each row execute function kitchen_cancel_order();

-- Who works the kitchen screen and who serves
create or replace function kitchen_can_view() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or member_of('restaurant') $$;
create or replace function kitchen_can_cook() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or has_role('restaurant', array['manager', 'head_chef', 'chef', 'rnd_chef']::app_role[]) $$;
create or replace function kitchen_can_serve() returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() or has_role('restaurant', array['manager', 'cashier', 'staff', 'waiter']::app_role[]) $$;

-- Tickets still open in the kitchen, plus those ready or served in the last p_recent minutes; open cancel notices
create or replace function kitchen_board(p_recent int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(mins => greatest(least(coalesce(p_recent, 30), 240), 0));
begin
  if not kitchen_can_view() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'now', now(),
    'tickets', coalesce((
      select jsonb_agg(x order by x ->> 'sent_at') from (
        select jsonb_build_object(
          'order_id', o.id, 'order_no', o.order_no, 'kind', o.kind, 'table_no', o.table_no, 'customer', o.customer, 'pax', o.pax,
          'order_note', o.note, 'status', o.status, 'sent_at', b.sent_at,
          'addon', exists (select 1 from pos_lines e where e.order_id = o.id and e.sent_at < b.sent_at),
          'by', (select coalesce(nullif(p.nickname, ''), split_part(p.full_name, ' ', 1)) from profiles p where p.id = o.opened_by),
          'ready_at', t.ready_at, 'served_at', t.served_at,
          'ready_by', (select coalesce(nullif(p.nickname, ''), split_part(p.full_name, ' ', 1)) from profiles p where p.id = t.ready_by),
          'lines', (select jsonb_agg(jsonb_build_object('name', l.name, 'qty', l.qty, 'note', l.note) order by l.created_at)
                    from pos_lines l where l.order_id = o.id and l.sent_at = b.sent_at)) as x
        from (select distinct order_id, sent_at from pos_lines where sent_at > now() - interval '18 hours') b
        join pos_orders o on o.id = b.order_id
        left join kitchen_tickets t on t.order_id = b.order_id and t.sent_at = b.sent_at
        where o.status <> 'void' and (t.served_at is null or t.served_at > since) and (t.ready_at is null or t.ready_at > since or t.served_at is null)
      ) s), '[]'::jsonb),
    'cancels', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'order_no', o.order_no, 'kind', o.kind, 'table_no', o.table_no, 'customer', o.customer,
                                          'name', c.name, 'qty', c.qty, 'whole', c.whole, 'reason', c.reason, 'at', c.at) order by c.at)
      from kitchen_cancels c join pos_orders o on o.id = c.order_id
      where c.ack_at is null and c.at > now() - interval '18 hours'), '[]'::jsonb));
end $$;

-- Kitchen: Ready (or back to cooking)
create or replace function kitchen_ready(p_order uuid, p_sent_at timestamptz, p_ready boolean default true) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not kitchen_can_cook() then raise exception 'Only the kitchen team or a manager can mark food ready'; end if;
  if not exists (select 1 from pos_lines where order_id = p_order and sent_at = p_sent_at) then raise exception 'Ticket not found'; end if;
  insert into kitchen_tickets(order_id, sent_at, ready_at, ready_by)
  values (p_order, p_sent_at, case when p_ready then now() end, case when p_ready then auth.uid() end)
  on conflict (order_id, sent_at) do update
    set ready_at = case when p_ready then coalesce(kitchen_tickets.ready_at, now()) end,
        ready_by = case when p_ready then coalesce(kitchen_tickets.ready_by, auth.uid()) end,
        served_at = case when p_ready then kitchen_tickets.served_at end,
        served_by = case when p_ready then kitchen_tickets.served_by end;
end $$;

-- Cashier / server: Served (the food left the pass)
create or replace function kitchen_served(p_order uuid, p_sent_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (kitchen_can_serve() or kitchen_can_cook()) then raise exception 'Not allowed'; end if;
  insert into kitchen_tickets(order_id, sent_at, ready_at, ready_by, served_at, served_by)
  values (p_order, p_sent_at, now(), auth.uid(), now(), auth.uid())
  on conflict (order_id, sent_at) do update set served_at = now(), served_by = auth.uid(),
    ready_at = coalesce(kitchen_tickets.ready_at, now()), ready_by = coalesce(kitchen_tickets.ready_by, auth.uid());
end $$;

-- Kitchen: "Got it" on a cancel notice
create or replace function kitchen_cancel_ack(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not kitchen_can_cook() then raise exception 'Only the kitchen team or a manager can clear this'; end if;
  update kitchen_cancels set ack_at = now(), ack_by = auth.uid() where id = p_id and ack_at is null;
end $$;

revoke all on function kitchen_cancel_lines(), kitchen_cancel_order() from public, anon, authenticated;
revoke all on function kitchen_can_view(), kitchen_can_cook(), kitchen_can_serve(), kitchen_board(int), kitchen_ready(uuid, timestamptz, boolean),
  kitchen_served(uuid, timestamptz), kitchen_cancel_ack(uuid) from public, anon;
grant execute on function kitchen_can_view(), kitchen_can_cook(), kitchen_can_serve(), kitchen_board(int), kitchen_ready(uuid, timestamptz, boolean),
  kitchen_served(uuid, timestamptz), kitchen_cancel_ack(uuid) to authenticated;

