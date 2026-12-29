-- SQL 102: stop dishes from disappearing when duplicates are merged or deleted.
-- 1) event_merge: dishes that are only on the duplicate now move to the kept event
--    (with a note saying which copy they came from). Before, they were deleted
--    whenever the kept event already had a menu.
-- 2) event_twin_extras: lists the dishes an event has that another event for the
--    same client (or same name) on the same date does not. The app shows this
--    before a delete.
-- 3) ops_sync_event: /ops closed on Dec 11. This old sync wiped and rewrote a
--    whole menu, so it is switched off.

do $$
declare d text;
  old_txt text := 'if not exists (select 1 from event_menu where event_id = p_keep) then update event_menu set event_id = p_keep where event_id = p_drop; end if;';
  new_txt text := $n$update event_menu m set event_id = p_keep,
      note = nullif(concat_ws(' · ', nullif(m.note, ''), case when exists (select 1 from event_menu x where x.event_id = p_keep) then 'from ' || d.ref end), '')
    where m.event_id = p_drop and not exists (
      select 1 from event_menu x where x.event_id = p_keep
        and ((m.dish_id is not null and x.dish_id = m.dish_id)
          or (m.pack_id is not null and x.pack_id = m.pack_id)
          or (m.custom_name is not null and dish_norm(coalesce(x.custom_name, (select name from dishes where id = x.dish_id), '')) = dish_norm(m.custom_name))));$n$;
begin
  d := pg_get_functiondef('public.event_merge'::regproc);
  if position(old_txt in d) = 0 then
    if position('from '' || d.ref' in d) > 0 then return; end if;   -- already applied
    raise exception 'event_merge has changed; menu step not found';
  end if;
  execute replace(d, old_txt, new_txt);
end $$;

create or replace function event_twin_extras(p_event uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select * from events where id = p_event),
  twins as (select e.id, e.ref from events e, me
            where e.id <> me.id and e.event_date = me.event_date and e.status <> 'cancelled'
              and ((me.client_id is not null and e.client_id = me.client_id) or dish_norm(e.title) = dish_norm(me.title))),
  mine as (select m.*, coalesce(m.custom_name, (select name from dishes where id = m.dish_id)) nm from event_menu m where m.event_id = p_event)
  select case when auth.uid() is null or not exists (select 1 from twins) then null else jsonb_build_object(
    'twins', (select jsonb_agg(ref order by ref) from twins),
    'extras', (select coalesce(jsonb_agg(nm order by sort), '[]'::jsonb) from mine
               where not exists (select 1 from event_menu x where x.event_id in (select id from twins)
                 and ((mine.dish_id is not null and x.dish_id = mine.dish_id)
                   or (mine.pack_id is not null and x.pack_id = mine.pack_id)
                   or dish_norm(coalesce(x.custom_name, (select name from dishes where id = x.dish_id), '')) = dish_norm(coalesce(mine.nm, ''))))))
  end
$$;
grant execute on function event_twin_extras(uuid) to authenticated;

create or replace function ops_sync_event(p_key text, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  raise exception '/ops is closed. Events are edited in the staff app only.';
end $$;
