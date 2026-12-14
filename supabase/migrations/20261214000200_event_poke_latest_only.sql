-- SQL 90 · One event update per person: the newest stays, older ones for the same event go away.
-- When the app sends a person an automatic notice about an event (changed, updated, reminder, overdue check...),
-- any older automatic notice about the SAME event that the person hasn't marked done is removed from their
-- pokes and bell count. Messages people write are never touched. Phones replace the older notification too.
-- Safe to run more than once.

create or replace function poke_keep_latest_event() returns trigger language plpgsql security definer set search_path = public as $$
declare k pokes%rowtype;
begin
  select * into k from pokes where id = new.poke_id;
  if k.event_id is null or not coalesce(k.auto, false) then return new; end if;
  delete from poke_to t using pokes o
   where t.poke_id = o.id and t.user_id = new.user_id and t.done_at is null
     and o.id <> k.id and o.event_id = k.event_id and coalesce(o.auto, false) and o.created_at <= k.created_at
     and (not o.urgent or k.urgent);   -- an urgent notice (e.g. overdue after-event check) is only replaced by a newer urgent one
  -- an old notice that nobody has left is closed
  update pokes o set cancelled_at = now()
   where o.event_id = k.event_id and o.id <> k.id and coalesce(o.auto, false) and o.cancelled_at is null
     and not exists (select 1 from poke_to t where t.poke_id = o.id);
  return new;
end $$;
drop trigger if exists poke_keep_latest_event on poke_to;
create trigger poke_keep_latest_event after insert on poke_to for each row execute function poke_keep_latest_event();

-- Clean up now: for each person and event, keep only the newest open automatic notice
with ranked as (
  select t.poke_id, t.user_id, row_number() over (partition by t.user_id, k.event_id, k.urgent order by k.created_at desc, k.id desc) rn
  from poke_to t join pokes k on k.id = t.poke_id
  where k.event_id is not null and coalesce(k.auto, false) and t.done_at is null and k.cancelled_at is null)
delete from poke_to t using ranked r where t.poke_id = r.poke_id and t.user_id = r.user_id and r.rn > 1;

update pokes o set cancelled_at = now()
 where o.event_id is not null and coalesce(o.auto, false) and o.cancelled_at is null
   and not exists (select 1 from poke_to t where t.poke_id = o.id);

select count(*) as open_event_notices_left
from poke_to t join pokes k on k.id = t.poke_id
where k.event_id is not null and coalesce(k.auto, false) and t.done_at is null and k.cancelled_at is null;
