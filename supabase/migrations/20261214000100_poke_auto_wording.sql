-- SQL 89 · Keep app updates apart from messages people write.
-- Some automatic pokes (e.g. "Restaurant low on …", "Time clock: … to check") were sent while the owner was signed in,
-- so they were filed as if the owner wrote them. They are now recognised by their wording, now and from here on.
-- Safe to run more than once.

create or replace function poke_mark_auto() returns trigger language plpgsql as $$
begin
  if auth.uid() is null or new.from_user is distinct from auth.uid() or pg_trigger_depth() > 1
     or new.to_label in ('Kitchen', 'Restaurant team', 'Restaurant cashier', 'Catering team', 'Event team', 'Schedule', 'HR', 'On-call + managers', 'You')
     or new.body ~* '^(Restaurant low on|Time clock:|Kitchen count|After-event|Still no after-event|Today, |Tomorrow, |Food ready|Reservation|New booking|New inquiry|Updated:|Changed:|Confirmed|Cancelled:|Added (today|tomorrow)|Event |Z-reading|Borrow|Past your shift|Overtime|Missed punch|Late |You are past|Day-before)'
  then new.auto := true; end if;
  return new;
end $$;

update pokes set auto = true
where not auto and created_at > now() - interval '30 days'
  and body ~* '^(Restaurant low on|Time clock:|Kitchen count|After-event|Still no after-event|Today, |Tomorrow, |Food ready|Reservation|New booking|New inquiry|Updated:|Changed:|Confirmed|Cancelled:|Added (today|tomorrow)|Event |Z-reading|Borrow|Past your shift|Overtime|Missed punch|Late |You are past|Day-before)';

select count(*) filter (where auto) as app_updates, count(*) filter (where not auto) as from_people
from pokes where created_at > now() - interval '30 days';
