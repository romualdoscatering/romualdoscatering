-- 9:30 PM: remind the cashier and manager if today's Z-reading isn't saved yet (restaurant closed Tuesdays)
create or replace function zreading_reminder() returns int language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Manila')::date; who uuid[];
begin
  if extract(isodow from d) = 2 then return 0; end if;   -- closed on Tuesday
  if exists (select 1 from daily_sales where sale_date = d and gross is not null and gross > 0) then return 0; end if;
  who := array(select distinct m.user_id from memberships m join profiles p on p.id = m.user_id
               where p.active and m.ws = 'restaurant' and m.role in ('cashier', 'manager'));
  if coalesce(array_length(who, 1), 0) = 0 then who := array(select kitchen_leads('restaurant')); end if;
  if coalesce(array_length(who, 1), 0) = 0 then return 0; end if;
  perform borrow_poke(who, 'Z-reading not saved: ' || to_char(d, 'Dy Mon DD') || ' · after closing, copy the totals from the POS Z-reading into Sales. Service charge is based on it.', 'Restaurant cashier', null);
  return 1;
end $$;
revoke all on function zreading_reminder() from public, anon, authenticated;

create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'zreading-reminder') then perform cron.unschedule('zreading-reminder'); end if;
end $$;
select cron.schedule('zreading-reminder', '30 13 * * *', $job$ select public.zreading_reminder() $job$);   -- 13:30 UTC = 9:30 PM Manila
select jobname, schedule, active from cron.job where jobname = 'zreading-reminder';
