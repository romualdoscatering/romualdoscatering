-- SQL 100: Order guards (after the Dec 24 rush)
-- 1. Dish names match whatever the spacing, capitals or punctuation: "3 Cheese Caldereta" = "3-Cheese Caldereta".
--    Typed names that still match nothing stay as typed (off-menu), as before.
-- 2. Late change notice: when a confirmed order for the next 24 hours gets a menu change, or is confirmed that late,
--    the kitchen and the owner get a poke on their phones. At most one poke per order every 15 minutes.

create or replace function public.dish_norm(p text)
 returns text language sql immutable
as $function$ select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9ñ]+', '', 'g') $function$;

create or replace function public.find_dish(p text)
 returns uuid language sql stable
as $function$
  select coalesce(
    (select id from dishes where lower(name) = lower(trim(p)) limit 1),
    (select dish_id from dish_aliases where alias = lower(trim(p)) limit 1),
    (select id from dishes where active and dish_norm(name) = dish_norm(p) and dish_norm(p) <> '' order by name limit 1),
    (select dish_id from dish_aliases where dish_norm(alias) = dish_norm(p) and dish_norm(p) <> '' limit 1))
$function$;

alter table public.events add column if not exists late_poked_at timestamptz;

create or replace function public.notice_late_change()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare eid uuid; e record; serve timestamptz; nowm timestamptz := now(); k uuid; who uuid; nm text; what text;
begin
  if tg_table_name = 'events' then
    eid := new.id;
    -- only a change to confirmed (or a new date) counts here; menu edits come through event_menu
    if not (new.status is distinct from old.status and new.status in ('confirmed', 'in_prep'))
       and not (new.event_date is distinct from old.event_date) then return null; end if;
    what := case when new.status is distinct from old.status then 'Order confirmed late' else 'Order moved' end;
  else
    eid := coalesce(new.event_id, old.event_id);
    what := 'Order changed';
  end if;

  select ev.*, coalesce(c.name, ev.title, 'Order') as client_name into e
    from events ev left join clients c on c.id = ev.client_id where ev.id = eid;
  if e.id is null or e.status not in ('confirmed', 'in_prep') then return null; end if;

  serve := (e.event_date + coalesce(e.serve_time, time '09:00')) at time zone 'Asia/Manila';
  if nowm < serve - interval '24 hours' or nowm > serve + interval '2 hours' then return null; end if;
  if e.late_poked_at is not null and e.late_poked_at > nowm - interval '15 minutes' then return null; end if;

  who := coalesce(auth.uid(), (select id from profiles where is_admin and active order by created_at limit 1));
  if who is null then return null; end if;
  select full_name into nm from profiles where id = auth.uid();

  insert into pokes(from_user, body, to_label, push_pending, event_id, urgent)
  values (who, left(what || ': ' || e.client_name || ' (' || coalesce(e.ref, '') || ') · '
      || case when e.event_date = (nowm at time zone 'Asia/Manila')::date then 'today' else to_char(e.event_date, 'Dy Mon FMDD') end
      || coalesce(' ' || to_char(e.serve_time, 'FMHH12:MI AM'), '')
      || coalesce(' · by ' || nm, '') || ' · check the menu in the app', 300), 'Kitchen', true, e.id, true)
  returning id into k;
  insert into poke_to(poke_id, user_id)
  select k, p.id from profiles p where p.active and p.id is distinct from auth.uid()
    and (p.is_admin or exists (select 1 from memberships m where m.user_id = p.id and m.ws = 'catering' and m.role in ('chef', 'head_chef', 'rnd_chef', 'utility')))
  on conflict do nothing;
  if not exists (select 1 from poke_to where poke_id = k) then delete from pokes where id = k; return null; end if;
  update events set late_poked_at = nowm where id = e.id;
  return null;
exception when others then
  return null;   -- a notice must never block saving an order
end $function$;

drop trigger if exists trg_late_change_menu on public.event_menu;
create trigger trg_late_change_menu after insert or update or delete on public.event_menu
  for each row execute function public.notice_late_change();
drop trigger if exists trg_late_change_event on public.events;
create trigger trg_late_change_event after update of status, event_date on public.events
  for each row execute function public.notice_late_change();
